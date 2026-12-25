import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { monitorCheckFailures } from '../src/config/monitor.js';
import { logger } from '../src/config/logger.js';
import { getPool } from '../src/db/index.js';
import { findOwnerMonitorCheckSnapshot, updateOwnerMonitor } from '../src/repositories/monitor.repository.js';
import { monitorUpdated } from '../src/services/monitor-live.service.js';
import { notifyIncident } from '../src/services/incident-email.service.js';
import { evaluateIncident } from '../src/services/incident.service.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';

vi.mock('../src/services/monitor-live.service.js', () => ({ monitorUpdated: vi.fn() }));
vi.mock('../src/services/incident-email.service.js', () => ({ notifyIncident: vi.fn() }));
vi.mock('../src/services/incident.service.js', () => ({ evaluateIncident: vi.fn() }));
vi.mock('../src/db/index.js', () => ({ getPool: vi.fn() }));
vi.mock('../src/config/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const query = vi.fn();
const release = vi.fn();
const connect = vi.fn();
const poolQuery = vi.fn();
const snapshot = {
  id: randomUUID(), userId: randomUUID(), targetUrl: 'https://example.com/?private=secret',
  targetRevision: 3, isActive: true,
};
const attemptId = randomUUID();
const up = {
  outcome: 'UP', statusCode: 204, responseTimeMs: 17, durationMs: 18,
  failureCode: null, checkedAt: '2026-01-01T01:02:03.123456Z',
};
const noResponse = { ...up, statusCode: null, responseTimeMs: null };
const empty = { rows: [] };
const row = { ...up, id: attemptId, monitorId: snapshot.id, targetRevision: 3, source: 'MANUAL' };
const databaseError = new Error('private database diagnostics and connection string');
const isSnapshotQuery = (sql) => sql.includes('FROM public.monitors');

function useDatabase({ current = snapshot, stored = row, incidentEmailsEnabled = true, rejectAt, failRollback = false } = {}) {
  query.mockImplementation(async (sql) => {
    if (rejectAt && sql.startsWith(rejectAt)) throw databaseError;
    if (failRollback && sql === 'ROLLBACK') throw new Error('private rollback error');
    if (sql.includes('FROM public.app_settings')) return { rows: [{ monitoringEnabled: true, incidentEmailsEnabled }] };
    if (isSnapshotQuery(sql)) return { rows: current ? [current] : [] };
    if (sql.startsWith('INSERT INTO public.monitor_checks')) return { rows: stored ? [stored] : [] };
    return empty;
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  getPool.mockReturnValue({ connect, query: poolQuery });
  connect.mockResolvedValue({ query, release });
  useDatabase();
});

it('reads an owner-scoped snapshot without a transaction and increments revisions inside the update', async () => {
  poolQuery.mockResolvedValueOnce({ rows: [snapshot] }).mockResolvedValueOnce(empty).mockResolvedValueOnce(empty);
  await expect(findOwnerMonitorCheckSnapshot(snapshot.userId, snapshot.id)).resolves.toBe(snapshot);
  expect(poolQuery.mock.calls[0][0]).not.toMatch(/FOR (?:NO KEY )?UPDATE/);
  expect(poolQuery.mock.calls[0][1]).toEqual([snapshot.id, snapshot.userId]);
  await updateOwnerMonitor(snapshot.userId, snapshot.id, { targetUrl: snapshot.targetUrl, isActive: false });
  expect(poolQuery.mock.calls[1][0]).toContain('target_revision = target_revision + CASE WHEN target_url IS DISTINCT FROM $3');
  expect(poolQuery.mock.calls[1][0].split('RETURNING')[1]).not.toContain('target_revision');
  expect(poolQuery.mock.calls[1][1]).toEqual([snapshot.id, snapshot.userId, snapshot.targetUrl, false]);
  await updateOwnerMonitor(snapshot.userId, snapshot.id, { name: 'Name', intervalSeconds: 900, isActive: true });
  expect(poolQuery.mock.calls[2][0]).not.toContain('target_revision');
  expect(connect).not.toHaveBeenCalled();
});

it('locks and inserts on one client and returns the stored row only after commit', async () => {
  const commit = Promise.withResolvers();
  const normalQuery = query.getMockImplementation();
  query.mockImplementation((sql) => sql === 'COMMIT' ? commit.promise : normalQuery(sql));
  const settled = vi.fn();
  const record = recordMonitorCheck(snapshot, up, 'MANUAL', attemptId).then(settled);
  await vi.waitFor(() => expect(query).toHaveBeenCalledWith('COMMIT'));
  expect(settled).not.toHaveBeenCalled();
  expect(query.mock.calls[1]).toEqual([
    expect.stringMatching(/WHERE id = \$1 AND user_id = \$2 FOR NO KEY UPDATE/), [snapshot.id, snapshot.userId],
  ]);
  const [insert, params] = query.mock.calls[3];
  expect(insert).toMatch(/VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, \$10::timestamptz\)/);
  expect(insert).toContain('ON CONFLICT (id) DO NOTHING');
  expect(params).toEqual([attemptId, snapshot.id, 3, 'MANUAL', 'UP', 204, 17, 18, null, up.checkedAt]);
  expect(insert).not.toContain(snapshot.targetUrl);
  commit.resolve(empty);
  await record;
  expect(settled).toHaveBeenCalledExactlyOnceWith({ status: 'stored', check: row });
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it.each([
  { ...up, statusCode: 200, durationMs: 30_000 },
  { ...up, outcome: 'DOWN', statusCode: 302, failureCode: 'REDIRECT_NOT_FOLLOWED' },
  { ...up, outcome: 'DOWN', statusCode: 304, failureCode: 'HTTP_STATUS_ERROR' },
  { ...up, outcome: 'DOWN', statusCode: 599, failureCode: 'HTTP_STATUS_ERROR' },
  ...monitorCheckFailures.target.map((failureCode) => ({ ...noResponse, outcome: 'DOWN', failureCode })),
  ...monitorCheckFailures.unknown.map((failureCode) => ({ ...noResponse, outcome: 'UNKNOWN', failureCode })),
])('accepts structured $outcome observations with $failureCode', async (result) => {
  expect(await recordMonitorCheck(snapshot, result, 'SCHEDULED', attemptId)).toMatchObject({ status: 'stored' });
  expect(query.mock.calls[3][1].slice(3)).toEqual(['SCHEDULED', result.outcome, result.statusCode,
    result.responseTimeMs, result.durationMs, result.failureCode, result.checkedAt]);
});

it.each([
  { outcome: 'FAILED' }, { statusCode: 199 }, { statusCode: 600 }, { checkedAt: undefined },
  { statusCode: null }, { responseTimeMs: null }, { durationMs: -1 }, { durationMs: 2_147_483_648 },
  { responseTimeMs: -1 }, { responseTimeMs: 19 }, { failureCode: 'secret error' },
  { checkedAt: '2026-02-30T12:00:00Z' }, { checkedAt: '2026-01-01T12:00:00.1234567Z' },
  { checkedAt: '2026-01-01T12:00:00+05:30' }, { checkedAt: '2026-01-01T12:00Z' },
  { ...noResponse, outcome: 'DOWN', failureCode: null },
  { ...noResponse, outcome: 'UNKNOWN', failureCode: 'TLS_ERROR' },
  { outcome: 'DOWN', statusCode: 302, failureCode: 'HTTP_STATUS_ERROR' },
  { outcome: 'DOWN', statusCode: 304, failureCode: 'REDIRECT_NOT_FOLLOWED' },
  { rawHeaders: { cookie: 'secret' } },
])('rejects invalid or sensitive fields before SQL %#', async (changes) => {
  expect(await recordMonitorCheck(snapshot, { ...up, ...changes }, 'MANUAL', attemptId))
    .toEqual({ status: 'discarded', reason: 'INVALID_RESULT' });
  expect(connect).not.toHaveBeenCalled();
});

it('rejects invalid source, snapshot, and attempt identity before SQL', async () => {
  const invalid = { status: 'discarded', reason: 'INVALID_RESULT' };
  expect(await recordMonitorCheck(snapshot, up, 'EXTERNAL', attemptId)).toEqual(invalid);
  expect(await recordMonitorCheck({ ...snapshot, targetRevision: 0 }, up, 'MANUAL', attemptId)).toEqual(invalid);
  expect(await recordMonitorCheck(snapshot, up, 'MANUAL', undefined)).toEqual(invalid);
  expect(connect).not.toHaveBeenCalled();
});

it.each(monitorCheckFailures.skipped)('skips %s before a connection is acquired', async (failureCode) => {
  expect(await recordMonitorCheck(snapshot, { ...noResponse, outcome: 'UNKNOWN', failureCode }, 'MANUAL', attemptId))
    .toEqual({ status: 'skipped', reason: failureCode });
  expect(connect).not.toHaveBeenCalled();
});

it.each([
  [null, 'MONITOR_NOT_FOUND'],
  [{ ...snapshot, targetRevision: 5 }, 'TARGET_CHANGED'],
  [{ ...snapshot, targetUrl: 'https://example.com/changed' }, 'TARGET_CHANGED'],
  [{ ...snapshot, isActive: false }, 'MONITOR_PAUSED'],
])('returns %s eligibility as %s without inserting', async (current, reason) => {
  useDatabase({ current });
  expect(await recordMonitorCheck(snapshot, up, 'MANUAL', attemptId)).toEqual({ status: 'discarded', reason });
  expect(query.mock.calls.map(([sql]) => sql.split(/\s/, 1)[0])).toEqual(['BEGIN', 'SELECT', 'COMMIT']);
  expect(release).toHaveBeenCalledExactlyOnceWith(false);
});

it('discards an existing attempt ID without returning or overwriting the existing observation', async () => {
  useDatabase({ stored: null });
  expect(await recordMonitorCheck(snapshot, up, 'MANUAL', attemptId))
    .toEqual({ status: 'discarded', reason: 'DUPLICATE_ATTEMPT' });
  expect(monitorUpdated).not.toHaveBeenCalled();
  expect(query).toHaveBeenLastCalledWith('COMMIT');
});

it.each([
  ['SELECT', false], ['INSERT', false], ['COMMIT', false], ['COMMIT', true],
])('rolls back %s failure, releases the connection, and returns only a safe error', async (rejectAt, failRollback) => {
  useDatabase({ rejectAt, failRollback });
  const error = await recordMonitorCheck(snapshot, up, 'MANUAL', attemptId).catch((failure) => failure);
  expect(error).toMatchObject({
    statusCode: 500, code: 'MONITOR_CHECK_PERSISTENCE_FAILED', message: 'The monitor check could not be stored.',
    details: undefined,
  });
  expect(error).not.toHaveProperty('cause');
  expect(query).toHaveBeenLastCalledWith('ROLLBACK');
  expect(release).toHaveBeenCalledExactlyOnceWith(failRollback);
});

it('sanitizes pool acquisition errors without attempting to release an unacquired connection', async () => {
  connect.mockRejectedValue(databaseError);
  await expect(recordMonitorCheck(snapshot, up, 'MANUAL', attemptId)).rejects.toMatchObject({
    statusCode: 500, code: 'MONITOR_CHECK_PERSISTENCE_FAILED',
  });
  expect(release).not.toHaveBeenCalled();
});

it('keeps target details, rejected result fields, and database diagnostics out of logs', async () => {
  const consoleLogs = ['log', 'info', 'warn', 'error'].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  try {
    await recordMonitorCheck(snapshot, up, 'MANUAL', attemptId);
    await recordMonitorCheck(snapshot, { ...up, responseBody: 'sensitive payload' }, 'MANUAL', attemptId);
    useDatabase({ rejectAt: 'INSERT' });
    await expect(recordMonitorCheck(snapshot, up, 'MANUAL', attemptId)).rejects.toMatchObject({
      code: 'MONITOR_CHECK_PERSISTENCE_FAILED',
    });
    for (const log of [...consoleLogs, logger.info, logger.warn, logger.error]) expect(log).not.toHaveBeenCalled();
  } finally {
    for (const log of consoleLogs) log.mockRestore();
  }
});

it.each(['OPEN', 'RESOLVED'])('admits %s only after commit and client release', async (status) => {
  const transition = { id: randomUUID(), status };
  evaluateIncident.mockResolvedValue(transition);
  const save = () => recordMonitorCheck(snapshot, up, 'SCHEDULED', attemptId);
  useDatabase({ rejectAt: 'COMMIT' });
  await expect(save()).rejects.toMatchObject({ code: 'MONITOR_CHECK_PERSISTENCE_FAILED' });
  expect(monitorUpdated).not.toHaveBeenCalled();
  expect(notifyIncident).not.toHaveBeenCalled();
  useDatabase({ incidentEmailsEnabled: false });
  await expect(save()).resolves.toEqual({ status: 'stored', check: row });
  expect(evaluateIncident).toHaveBeenCalled();
  expect(notifyIncident).not.toHaveBeenCalled();
  monitorUpdated.mockClear();
  useDatabase();
  await expect(save()).resolves.toEqual({ status: 'stored', check: row });
  expect(monitorUpdated).toHaveBeenCalledExactlyOnceWith(snapshot.userId, snapshot.id);
  expect(release.mock.invocationCallOrder.at(-1)).toBeLessThan(monitorUpdated.mock.invocationCallOrder[0]);
  expect(notifyIncident).toHaveBeenCalledExactlyOnceWith(transition, row);
  expect(release.mock.invocationCallOrder.at(-1)).toBeLessThan(notifyIncident.mock.invocationCallOrder[0]);
});
