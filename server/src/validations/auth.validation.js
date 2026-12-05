import { z } from 'zod';
import { emailVerificationPolicy } from '../config/auth.js';
import { validateBody } from '../middleware/validate-body.middleware.js';

const minPasswordLength = 15;
const maxPasswordLength = 128;
const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
const emailMessage = 'Provide a valid email address of at most 254 characters';

function passwordSchema(minimumLength) {
  return z.string().refine((password) => {
    if (!password.isWellFormed()) return false;

    const length = [...password].length;
    return length >= minimumLength && length <= maxPasswordLength;
  });
}

const registrationSchema = z.strictObject({
  fullName: z.string().trim().refine((name) => {
    const length = [...name].length;
    return name.isWellFormed() && !name.includes('\0') && length >= 2 && length <= 80;
  }),
  email: emailSchema,
  password: passwordSchema(minPasswordLength),
});

export const validateRegistration = validateBody(registrationSchema, {
  fullName: 'Provide a name of 2 to 80 characters',
  email: emailMessage,
  password: `Provide a valid Unicode password of ${minPasswordLength} to ${maxPasswordLength} characters`,
});

const loginSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema(1),
});

export const validateLogin = validateBody(loginSchema, {
  email: emailMessage,
  password: `Provide a valid Unicode password of 1 to ${maxPasswordLength} characters`,
});

export const validateVerificationRequest = validateBody(z.strictObject({}).default({}), {});

const otpLength = emailVerificationPolicy.otpLength;
export const validateVerificationCode = validateBody(z.strictObject({
  otp: z.string().length(otpLength).regex(/^[0-9]+$/),
}), {
  otp: `Provide the ${otpLength}-digit verification code as a string`,
});
