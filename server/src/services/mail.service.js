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

function sendCodeEmail({ to, otp, expiresIn, subject, action }) {
  // Only generated digits, policy values, and fixed template text enter the content.
  const expiry = `This code expires in ${expiresIn / 60} minutes.`;
  const reset = action === 'password reset';
  const heading = reset ? 'Reset Your Password' : 'Email Verification';
  const instructions = reset
    ? 'We received a request to reset your WolfSense password. Use the OTP below to continue.'
    : 'Thank you for registering with WolfSense. Use the OTP below to verify your email address.';
  const unrequested = reset
    ? 'If you did not request a password reset, you can safely ignore this email.'
    : 'If you did not create this account, you can safely ignore this email.';
  return sendMail({
    to,
    subject,
    text: `Your WolfSense ${action} code is ${otp}.\n\n${expiry}\n${unrequested}`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
        <h2>${heading}</h2>
        <p>${instructions}</p>
        <div style="font-size: 28px; font-weight: bold; letter-spacing: 8px; padding: 12px 0; color: #047857;">${otp}</div>
        <p>${expiry}</p>
        <p>${unrequested}</p>
      </div>`,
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

function utc(date) {
  return date.toISOString().replace('T', ' ').replace('Z', ' UTC');
}

function sendIncidentEmail(to, subject, lines) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const paragraphs = lines.map((line) => '<p>' + line.replace(/[&<>"']/g, (c) => entities[c]) + '</p>');
  return sendMail({
    to, subject,
    text: ['WolfSense', ...lines].join('\n\n'),
    html: '<div style="font-family:Arial,sans-serif"><strong>WolfSense</strong>' + paragraphs.join('') + '</div>',
  });
}

export function sendDowntimeEmail({ email, name, startedAt }) {
  return sendIncidentEmail(email, 'WolfSense | Downtime detected', [
    'Monitor: ' + name,
    'Consecutive scheduled checks failed. WolfSense opened an incident.',
    'Started: ' + utc(startedAt),
  ]);
}

export function sendRecoveryEmail({ email, name, startedAt, endedAt }) {
  return sendIncidentEmail(email, 'WolfSense | Website recovered', [
    'Monitor: ' + name,
    'Your website is back up. WolfSense resolved the incident.',
    'Started: ' + utc(startedAt),
    'Recovered: ' + utc(endedAt),
    'Observed duration: ' + ((endedAt - startedAt) / 1000) + ' seconds',
  ]);
}
