import nodemailer from 'nodemailer';
import { codeEmail, incidentEmail, passwordChangedEmail } from './mail-templates.js';
import { env } from '../config/env.js';

let transport;

export function isMailConfigured() {
  return Boolean(env.SMTP_HOST);
}

async function sendMail({ to, subject, text, html }) {
  if (!isMailConfigured()) return false;

  try {
    transport ??= nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      requireTLS: !env.SMTP_SECURE,
      forceAuth: true,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      dnsTimeout: 3_000,
      connectionTimeout: 5_000,
      greetingTimeout: 4_000,
      socketTimeout: 5_000,
      socketCloseTimeout: 0,
      logger: false,
      debug: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });

    const result = await transport.sendMail({
      from: { name: 'WolfSense', address: env.SMTP_FROM },
      to: { address: to, name: '' },
      subject,
      text,
      html,
      signal: AbortSignal.timeout(10_000),
    });
    return result.accepted?.length === 1;
  } catch {
    return false;
  }
}

export function sendVerificationEmail(message) {
  return sendMail({ to: message.to, ...codeEmail(message) });
}

export function sendPasswordResetEmail(message) {
  return sendMail({ to: message.to, ...codeEmail(message, true) });
}

export function sendPasswordChangedEmail(to) {
  return sendMail({ to, ...passwordChangedEmail() });
}

function dashboardOrigin() {
  // The default local allowlist includes both Express and Vite origins.
  const origins = env.AUTH_TRUSTED_ORIGINS ?? [];
  return origins.find((origin) => new URL(origin).port === '5173') ?? origins[0];
}

export function sendDowntimeEmail(message) {
  return sendMail({ to: message.email, ...incidentEmail(message, false, dashboardOrigin()) });
}

export function sendRecoveryEmail(message) {
  return sendMail({ to: message.email, ...incidentEmail(message, true, dashboardOrigin()) });
}
