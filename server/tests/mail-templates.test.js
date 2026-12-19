import { expect, it, vi } from 'vitest';
import { codeEmail, incidentEmail, passwordChangedEmail } from '../src/services/mail-templates.js';
import { sendDowntimeEmail } from '../src/services/mail.service.js';
import { monitorCheckFailures } from '../src/config/monitor.js';

const sendMail = vi.hoisted(() => vi.fn().mockResolvedValue({ accepted: ['fixture@example.test'] }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));
vi.mock('../src/config/env.js', () => ({ env: {
  SMTP_HOST: 'smtp.invalid', AUTH_TRUSTED_ORIGINS: ['http://localhost:5000', 'http://localhost:5173'],
} }));

const origin = 'https://app.example.test';
const monitorId = '7f44a609-7984-4185-9332-6f4878e269b6';
const incident = {
  name: 'Payments & orders', startedAt: new Date('2026-12-19T12:01:00Z'),
  endedAt: new Date('2026-12-19T13:03:03Z'), failures: 2,
  check: { monitorId, statusCode: 503, responseTimeMs: 0, failureCode: 'HTTP_STATUS_ERROR' },
};

it.each([false, true])('shows the original OTP and expiry in both formats (reset %s)', (reset) => {
  const mail = codeEmail({ otp: '012345', expiresIn: 600 }, reset);
  expect(mail.subject).toBe(reset ? 'Reset your WolfSense password' : 'Verify your WolfSense email');
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain('012345');
    expect(body).toContain('expires in 10 minutes');
    expect(body).toContain('safely ignore');
  }
});

it('keeps password change security instructions and never includes a code', () => {
  const mail = passwordChangedEmail();
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain('previous sessions were signed out');
    expect(body).toContain('secure your mailbox');
    expect(body).not.toContain('expires');
  }
});

it('renders the triggering HTTP failure and a monitor-scoped link', async () => {
  await sendDowntimeEmail({ ...incident, email: 'fixture@example.test' });
  const [mail] = sendMail.mock.calls[0];
  expect(mail.subject).toBe('Down: Payments & orders | WolfSense');
  for (const body of [mail.html, mail.text]) {
    for (const field of ['503 Service Unavailable', '0 ms', 'HTTP status outside the 2xx range',
      'Consecutive failures', 'View Incident', 'http://localhost:5173/dashboard/incidents?monitorId=' + monitorId]) {
      expect(body).toContain(field);
    }
  }
});

it('shows the successful check, UTC recovery and downtime', () => {
  const mail = incidentEmail({ ...incident, check: { monitorId, statusCode: 204, responseTimeMs: 88 } }, true, origin);
  expect(mail.subject).toBe('Recovered: Payments & orders | WolfSense');
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain('204 No Content');
    expect(body).toContain('88 ms');
    expect(body).toContain('19 Dec 2026, 13:03:03 UTC');
    expect(body).toContain('1h 2m 3s');
    expect(body).toContain('View Incident Report');
    expect(body).toContain(origin + '/dashboard/incidents?monitorId=' + monitorId);
    expect(body).not.toMatch(/Failure reason|Consecutive failures/);
  }
});

it.each(monitorCheckFailures.target)('renders %s without fabricating a response', (failureCode) => {
  const mail = incidentEmail({ ...incident, check: { failureCode, durationMs: 5000 } }, false, origin);
  expect(mail.text).toContain('Failure reason: ');
  expect(mail.text).not.toMatch(/HTTP status|Response time|5000 ms/);
});

it('escapes long names, strips header breaks and omits missing measurements', () => {
  const name = 'A'.repeat(78) + '\r\n<img src=x>&"\'';
  const mail = incidentEmail({ name, startedAt: incident.startedAt }, false, origin);
  expect(mail.subject).not.toMatch(/[\r\n]/);
  expect(mail.html).toContain('&lt;img src=x&gt;&amp;&quot;&#39;');
  expect(mail.html).not.toContain('<img');
  expect(mail.text).not.toMatch(/undefined|null|Failure reason|HTTP status|Response time|Consecutive failures/);
});
