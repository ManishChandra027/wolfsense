import { beforeEach, expect, it, vi } from 'vitest';
import { monitorPolicy } from '../src/config/monitor.js';
import * as repository from '../src/repositories/incident.repository.js';
import { cancelForMonitorUpdate, evaluateIncident } from '../src/services/incident.service.js';

vi.mock('../src/db/index.js', () => ({ getPool: vi.fn() }));
vi.mock('../src/repositories/incident.repository.js');
const client = {};
const down = { id: 'second', monitorId: 'monitor', targetRevision: 3, outcome: 'DOWN',
  checkedAt: '2026-12-01T00:00:00.000002Z' };
const first = { ...down, id: 'first', checkedAt: '2026-12-01T00:00:00.000001Z' };
const up = { ...down, outcome: 'UP' };
const open = { status: 'OPEN', boundary: first.checkedAt };

beforeEach(() => {
  vi.resetAllMocks();
  repository.recentScheduledChecks.mockResolvedValue([down, first]);
});

it('opens from the first failure using the transaction client and current revision', async () => {
  await evaluateIncident(client, down);
  expect(repository.recentScheduledChecks).toHaveBeenCalledWith(client, 'monitor', 3, 3);
  expect(repository.openIncident).toHaveBeenCalledExactlyOnceWith(client, 'monitor', 3, first.checkedAt);
});

it.each([[null], ['UP'], ['UNKNOWN']])('requires a full uninterrupted streak after %j', async (outcome) => {
  repository.recentScheduledChecks.mockResolvedValue(outcome ? [down, { ...first, outcome }] : [down]);
  await evaluateIncident(client, down);
  expect(repository.openIncident).not.toHaveBeenCalled();
});

it('reads the configured threshold', async () => {
  const policy = vi.spyOn(monitorPolicy, 'incidents', 'get');
  policy.mockReturnValue({ consecutiveDown: 3 });
  try {
    await evaluateIncident(client, down);
    expect(repository.recentScheduledChecks).toHaveBeenCalledWith(client, 'monitor', 3, 4);
    expect(repository.openIncident).not.toHaveBeenCalled();
  } finally {
    policy.mockRestore();
  }
});

it('does not choose between conflicting observations at the start of a streak by UUID', async () => {
  repository.recentScheduledChecks.mockResolvedValue([down, first, { ...first, id: 'tie', outcome: 'UNKNOWN' }]);
  await evaluateIncident(client, down);
  expect(repository.openIncident).not.toHaveBeenCalled();
});

it('excludes the cancellation boundary', async () => {
  repository.latestIncident.mockResolvedValue({ status: 'CANCELLED', boundary: first.checkedAt });
  await evaluateIncident(client, down);
  expect(repository.openIncident).not.toHaveBeenCalled();
});

it('leaves an open incident unchanged until a newer UP', async () => {
  repository.latestIncident.mockResolvedValue(open);
  await evaluateIncident(client, down);
  await evaluateIncident(client, { ...down, outcome: 'UNKNOWN' });
  expect(repository.openIncident).not.toHaveBeenCalled();
  expect(repository.resolveIncident).not.toHaveBeenCalled();
  repository.recentScheduledChecks.mockResolvedValue([up, first]);
  await evaluateIncident(client, up);
  expect(repository.resolveIncident).toHaveBeenCalledExactlyOnceWith(client, 'monitor', 3, up.checkedAt);
});

it('ignores a late recovery and ambiguous timestamp ties', async () => {
  repository.latestIncident.mockResolvedValue(open);
  await evaluateIncident(client, { ...first, outcome: 'UP' });
  repository.recentScheduledChecks.mockResolvedValue([up, { ...first, checkedAt: up.checkedAt }]);
  await evaluateIncident(client, up);
  expect(repository.resolveIncident).not.toHaveBeenCalled();
});

it('prioritizes a canonical target change over a simultaneous pause', async () => {
  const monitor = { id: 'monitor', targetUrl: 'https://example.com/', isActive: true };
  await cancelForMonitorUpdate(client, monitor, { ...monitor, isActive: false, targetUrl: 'https://example.org/' });
  expect(repository.cancelIncident).toHaveBeenCalledExactlyOnceWith(client, 'monitor', 'TARGET_CHANGED');
});
