import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transport;

export function isMailConfigured() {
  return Boolean(env.SMTP_HOST);
}

export async function sendVerificationEmail({ to, otp, expiresIn }) {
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

    // Only generated digits and the policy's numeric lifetime enter the template.
    const expiry = `This code expires in ${expiresIn / 60} minutes.`;
    const unrequested = 'If you did not request this code, you can ignore this email.';
    const result = await transport.sendMail({
      from: env.SMTP_FROM,
      to: { address: to, name: '' },
      subject: 'Verify your WolfSense email',
      text: `Your WolfSense verification code is ${otp}.\n\n${expiry}\n${unrequested}`,
      html: `<h1>WolfSense email verification</h1><p>Your code is <strong>${otp}</strong>.</p><p>${expiry}</p><p>${unrequested}</p>`,
      signal: AbortSignal.timeout(10_000),
    });
    return result.accepted?.length === 1;
  } catch {
    return false;
  }
}
