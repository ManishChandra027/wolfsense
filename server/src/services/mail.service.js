import nodemailer from 'nodemailer';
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
      from: env.SMTP_FROM,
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

function sendCodeEmail({ to, otp, expiresIn, subject, action }) {
  // Only generated digits, policy values, and fixed template text enter the content.
  const expiry = `This code expires in ${expiresIn / 60} minutes.`;
  const unrequested = 'If you did not request this code, you can ignore this email.';
  return sendMail({
    to,
    subject,
    text: `Your WolfSense ${action} code is ${otp}.\n\n${expiry}\n${unrequested}`,
    html: `<h1>WolfSense ${action}</h1><p>Your code is <strong>${otp}</strong>.</p><p>${expiry}</p><p>${unrequested}</p>`,
  });
}

export function sendVerificationEmail(message) {
  return sendCodeEmail({ ...message, subject: 'Verify your WolfSense email', action: 'verification' });
}

export function sendPasswordResetEmail(message) {
  return sendCodeEmail({ ...message, subject: 'Reset your WolfSense password', action: 'password reset' });
}

export function sendPasswordChangedEmail(to) {
  const changed = 'Your WolfSense password was changed and your previous sessions were signed out.';
  const unrequested = 'If you did not make this change, secure your mailbox and reset your WolfSense password.';
  return sendMail({
    to,
    subject: 'Your WolfSense password changed',
    text: `${changed}\n\n${unrequested}`,
    html: `<h1>WolfSense password changed</h1><p>${changed}</p><p>${unrequested}</p>`,
  });
}
