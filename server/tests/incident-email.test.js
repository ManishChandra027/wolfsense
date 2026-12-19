import { expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { findIncidentEmail } from '../src/repositories/incident.repository.js';
import { notifyIncident, stopIncidentEmails } from '../src/services/incident-email.service.js';

const sendMail = vi.hoisted(() => vi.fn());
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));
vi.mock('../src/config/logger.js', () => ({ logger: { warn: vi.fn() } }));
vi.mock('../src/repositories/incident.repository.js', () => ({ findIncidentEmail: vi.fn() }));
vi.mock('../src/config/env.js', () => ({ env: { NODE_ENV: 'test', INCIDENT_EMAIL_TEST_OWNER_ID: 'owner' } }));

const open = { id: 'incident', status: 'OPEN' };
const message = {
  email: 'owner@example.test', name: '<b>"A" & B</b>',
  startedAt: new Date(0), endedAt: new Date(65000), targetUrl: 'https://private.test/?token=secret',
};

it('requires local opt-in, SMTP and an eligible owner', async () => {
  env.SMTP_HOST = 'smtp.invalid';
  notifyIncident(open);
  env.INCIDENT_EMAIL_ALERTS_ENABLED = true;
  env.NODE_ENV = 'production';
  notifyIncident(open);
  env.NODE_ENV = 'test';
  env.SMTP_HOST = undefined;
  notifyIncident(open);
  expect(findIncidentEmail).not.toHaveBeenCalled();
  env.SMTP_HOST = 'smtp.invalid';
  notifyIncident(open);
  await vi.waitFor(() => expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ reason: 'no_eligible_owner' }), expect.any(String)));
  expect(sendMail).not.toHaveBeenCalled();
});

it('bounds work without queuing, escapes content and drains on shutdown', async () => {
  Object.assign(env, { INCIDENT_EMAIL_ALERTS_ENABLED: true, SMTP_HOST: 'smtp.invalid' });
  findIncidentEmail.mockClear().mockResolvedValue(message);
  const pending = Promise.withResolvers();
  sendMail.mockReturnValue(pending.promise);
  notifyIncident(open);
  notifyIncident({ ...open, status: 'RESOLVED' });
  notifyIncident(open);
  notifyIncident(open);
  await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(3));
  const [[down], [up]] = sendMail.mock.calls;
  for (const mail of [down, up]) {
    expect(mail.html).toContain('&lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;');
    expect(mail.text).toContain(message.name);
    expect(mail.text).toContain('1970-01-01 00:00:00.000 UTC');
    expect(JSON.stringify(mail)).not.toContain('secret');
  }
  expect(up.text).toContain('65 seconds');
  expect(up.html).toContain('00:01:05.000 UTC');
  expect(down.text).toContain('Consecutive');
  const drained = vi.fn();
  const shutdown = stopIncidentEmails().then(drained);
  await Promise.resolve();
  expect(drained).not.toHaveBeenCalled();
  pending.reject(new Error('private diagnostics'));
  await shutdown;
  notifyIncident(open);
  expect(findIncidentEmail).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/owner@|private diagnostics/);
});
