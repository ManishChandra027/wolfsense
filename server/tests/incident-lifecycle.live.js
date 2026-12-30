// Use an empty, migrated wolfsense_incidents_test database. No network checks run.
import nodemailer from 'nodemailer';
import { stopIncidentEmails } from '../src/services/incident-email.service.js';
import { findIncidentEmail } from '../src/repositories/incident.repository.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { env } from '../src/config/env.js';
import { closeDatabasePool, getPool } from '../src/db/index.js';
import { findOwnerMonitorCheckSnapshot } from '../src/repositories/monitor.repository.js';
import { recordMonitorCheck } from '../src/services/monitor-check.service.js';
import { deleteMonitor, updateMonitor } from '../src/services/monitor.service.js';

const url = new URL(env.DATABASE_URL);
assert.ok(env.NODE_ENV === 'test' && url.hostname === '127.0.0.1' && url.port &&
  url.pathname === '/wolfsense_incidents_test' && !url.search && !url.hash &&
  url.port === process.env.WOLFSENSE_INCIDENTS_TEST_PORT, 'Use the explicitly identified disposable database.');
const db = getPool();
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const incidents = () => rows('SELECT * FROM incidents ORDER BY started_at');
const down = { outcome: 'DOWN', durationMs: 10, responseTimeMs: null, statusCode: null, failureCode: 'TIMEOUT' };
const up = { ...down, outcome: 'UP', responseTimeMs: 5, statusCode: 200, failureCode: null };
const unknown = { ...down, outcome: 'UNKNOWN', failureCode: 'DNS_UNAVAILABLE' };

async function store(snapshot, result, checkedAt, source = 'SCHEDULED', attempt = randomUUID()) {
  const saved = await recordMonitorCheck(snapshot, { ...result, checkedAt }, source, attempt);
  assert.equal(saved.status, 'stored');
  return saved.check;
}

async function rejectIncidentWrite(action, code) {
  const before = await incidents();
  const checks = await rows('SELECT id FROM monitor_checks ORDER BY id');
  await db.query('ALTER TABLE incidents ADD CONSTRAINT reject_write CHECK (false) NOT VALID');
  try {
    await assert.rejects(action, { code });
  } finally {
    await db.query('ALTER TABLE incidents DROP CONSTRAINT reject_write');
  }
  assert.deepEqual(await incidents(), before);
  assert.deepEqual(await rows('SELECT id FROM monitor_checks ORDER BY id'), checks);
}

async function run() {
  assert.deepEqual(await rows('SELECT id FROM users LIMIT 1'), []);
  const [{ userId, id }] = await rows(`WITH owner AS (
    INSERT INTO users (email, full_name, password_hash, email_verified_at)
    VALUES ('incident@example.test', 'Incident Test', 'fixture', now()) RETURNING id
  ) INSERT INTO monitors (user_id, name, target_url)
    SELECT id, 'Fixture', 'https://8.8.8.8/' FROM owner RETURNING user_id AS "userId", id`);
  const messages = [];
  nodemailer.createTransport = () => ({
    async sendMail(mail) {
      messages.push(mail);
      if (messages.length === 3) throw new Error('Simulated SMTP failure');
      return { accepted: [mail.to.address] };
    },
  });
  Object.assign(env, { INCIDENT_EMAIL_ALERTS_ENABLED: true,
    SMTP_HOST: 'smtp.invalid' });
  await db.query('UPDATE users SET incident_email_alerts_enabled = true WHERE id = $1', [userId]);
  const snapshot = () => findOwnerMonitorCheckSnapshot(userId, id);
  const edit = (changes) => updateMonitor(userId, id, changes);
  let target = await snapshot();
  const base = Date.now() - 60_000;
  const time = (n) => new Date(base + n * 1000).toISOString();
  const save = (result, n, source) => store(target, result, time(n), source);

  await save(down, 1);
  await save(up, 2);
  await save(down, 3);
  await save(unknown, 4);
  await save(down, 5);
  await save(down, 6, 'MANUAL');
  assert.deepEqual(await incidents(), []);
  await save(up, 7);
  const first = time(8).replace('Z', '123Z');
  execFileSync(process.execPath, [process.argv[1], '--first-down', userId, id, first], { timeout: 15000 });
  assert.deepEqual(await incidents(), []);
  await save(up, 9, 'MANUAL');
  await rejectIncidentWrite(() => save(down, 10), 'MONITOR_CHECK_PERSISTENCE_FAILED');
  const second = await save(down, 10);
  assert.deepEqual(await rows(`SELECT status, started_at = $1 AS exact FROM incidents`, [first]),
    [{ status: 'OPEN', exact: true }]);
  const opened = await incidents();
  const incidentId = opened[0].id;
  assert.equal((await findIncidentEmail(incidentId)).email, 'incident@example.test');
  await save(down, 11);
  await save(unknown, 12);
  await save(up, 11.5);
  await save(up, 13, 'MANUAL');
  assert.equal((await recordMonitorCheck(target, { ...up, checkedAt: time(14) }, 'SCHEDULED', second.id)).reason,
    'DUPLICATE_ATTEMPT');
  assert.equal((await recordMonitorCheck(target, { ...unknown, checkedAt: time(14), failureCode: 'ENGINE_BUSY' },
    'SCHEDULED', randomUUID())).status, 'skipped');
  await edit({ name: 'Renamed', intervalSeconds: 60 });
  await edit({ targetUrl: 'HTTPS://8.8.8.8:443/' });
  assert.deepEqual(await incidents(), opened);
  await rejectIncidentWrite(() => save(up, 15), 'MONITOR_CHECK_PERSISTENCE_FAILED');
  await save(up, 15);
  const resolved = await incidents();
  assert.equal(resolved[0].status, 'RESOLVED');
  assert.equal(resolved[0].end_reason, 'RECOVERED');
  assert.equal(resolved[0].ended_at.toISOString(), time(15));
  await save(up, 16);
  await save(down, 14);
  assert.deepEqual(await incidents(), resolved);

  await save(down, 17);
  await edit({ isActive: false });
  await edit({ isActive: true });
  assert.deepEqual(await incidents(), resolved);
  await save(down, 18);
  assert.equal((await incidents())[1].status, 'OPEN');
  await rejectIncidentWrite(() => edit({ isActive: false }), '23514');
  assert.equal((await snapshot()).isActive, true);
  await edit({ isActive: false });

  assert.deepEqual(messages.map((mail) => mail.subject), [
    'Down: Fixture | WolfSense', 'Recovered: Renamed | WolfSense', 'Down: Renamed | WolfSense',
  ]);
  assert.match(messages[0].text, /Failure reason: Request timed out/);
  assert.match(messages[0].text, /Consecutive failures: 2/);
  assert.doesNotMatch(messages[0].text, /HTTP status|Response time/);
  assert.match(messages[1].text, /HTTP status: 200 OK/);
  assert.match(messages[1].text, /Response time: 5 ms/);
  assert.ok(messages.every((mail) => mail.to.address === 'incident@example.test'));
  await db.query('UPDATE app_settings SET incident_emails_enabled = false');
  assert.equal(await findIncidentEmail(incidentId), undefined);
  await db.query('UPDATE app_settings SET incident_emails_enabled = true');
  assert.ok(await findIncidentEmail(incidentId));
  await db.query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [userId]);
  assert.equal(await findIncidentEmail(incidentId), undefined);
  await db.query('UPDATE users SET incident_email_alerts_enabled = false, email_verified_at = now() WHERE id = $1', [userId]);
  assert.equal(await findIncidentEmail(incidentId), undefined);
  const cancelled = await incidents();
  assert.equal(cancelled[1].end_reason, 'MONITOR_PAUSED');
  assert.equal((await recordMonitorCheck(target, { ...up, checkedAt: time(19) }, 'SCHEDULED', randomUUID())).reason,
    'MONITOR_PAUSED');
  await edit({ isActive: false });
  await edit({ isActive: true });
  const after = (cancelled[1].ended_at.getTime() - base) / 1000;
  const next = (n) => save(down, after + n);
  await next(1);
  assert.deepEqual(await incidents(), cancelled);
  await next(2);
  await edit({ targetUrl: 'https://1.1.1.1/' });
  assert.equal((await incidents())[2].end_reason, 'TARGET_CHANGED');
  const stale = target;
  target = await snapshot();
  await next(3);
  assert.equal((await incidents()).length, 3);
  await next(4);
  assert.equal((await recordMonitorCheck(stale, { ...up, checkedAt: time(100) }, 'SCHEDULED', randomUUID())).reason,
    'TARGET_CHANGED');
  assert.equal((await incidents())[3].status, 'OPEN');
  const [raced] = await Promise.all([
    recordMonitorCheck(target, { ...up, checkedAt: time(after + 5) }, 'SCHEDULED', randomUUID()),
    edit({ isActive: false }),
  ]);
  if (raced.status !== 'stored') assert.deepEqual(raced, { status: 'discarded', reason: 'MONITOR_PAUSED' });
  assert.equal((await incidents())[3].end_reason, raced.status === 'stored' ? 'RECOVERED' : 'MONITOR_PAUSED');
  assert.equal((await snapshot()).isActive, false);
  await stopIncidentEmails();
  assert.equal(messages.length, 3);
  await deleteMonitor(userId, id);
  assert.equal(await findIncidentEmail(incidentId), undefined);
  assert.deepEqual(await incidents(), []);
  console.log('Incident lifecycle, restart, rollback, concurrent pause and cascade passed.');
}

try {
  if (process.argv[2] === '--first-down') {
    const [, , , userId, id, first] = process.argv;
    await store(await findOwnerMonitorCheckSnapshot(userId, id), down, first);
  } else {
    await run();
  }
} finally {
  await closeDatabasePool();
}
