import { createHmac, randomInt } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { createOtp, hashOtp, otpHashesMatch } from '../src/utils/otp.js';

vi.mock('node:crypto', async (importOriginal) => ({ ...await importOriginal(), randomInt: vi.fn() }));
vi.mock('../src/config/env.js', async () => ({
  env: { OTP_HMAC_SECRET: (await import('node:crypto')).randomBytes(32).toString('hex') },
}));

const context = {
  purpose: 'email_verification', userId: 'user-1', challengeId: 'challenge-1', otp: '000027',
};

it('generates a six-digit string with leading zeros using crypto.randomInt', () => {
  randomInt.mockReturnValueOnce(27).mockReturnValueOnce(0).mockReturnValueOnce(999_999);
  expect([createOtp(), createOtp(), createOtp()]).toEqual(['000027', '000000', '999999']);
  expect(randomInt).toHaveBeenCalledWith(1_000_000);
});

it('uses a keyed digest bound to the OTP, user, challenge and purpose', () => {
  const expected = createHmac('sha256', Buffer.from(env.OTP_HMAC_SECRET, 'hex'))
    .update(JSON.stringify([context.purpose, context.userId, context.challengeId, context.otp]))
    .digest('hex');
  expect(hashOtp(context)).toBe(expected);
  expect(otpHashesMatch(expected, hashOtp(context))).toBe(true);
  for (const key of Object.keys(context)) {
    expect(otpHashesMatch(expected, hashOtp({ ...context, [key]: context[key] + 'x' }))).toBe(false);
  }
  expect(otpHashesMatch(expected, '0'.repeat(63))).toBe(false);
  expect(otpHashesMatch(expected, null)).toBe(false);
});
