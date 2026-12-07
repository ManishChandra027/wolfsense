import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const fullName = z.string().trim().refine((value) => (
  value.isWellFormed() && !value.includes('\0') && [...value].length >= 2 && [...value].length <= 80
), 'Enter a name with 2 to 80 characters.');
const password = (minimum) => z.string().refine((value) => (
  value.isWellFormed() && [...value].length >= minimum && [...value].length <= 128
), `Enter a password with ${minimum} to 128 characters.`);
const otp = z.string().regex(/^[0-9]{6}$/, 'Enter the six-digit code.');
const confirm = (schema, field) => schema.refine((values) => values[field] === values.confirmPassword, {
  path: ['confirmPassword'], message: 'Passwords must match.',
});

export const signupSchema = confirm(z.object({
  fullName, email, password: password(15), confirmPassword: z.string(),
}), 'password');
export const loginSchema = z.object({ email, password: password(1) });
export const emailSchema = z.object({ email });
export const verifyEmailSchema = z.object({ otp });
export const verifyResetSchema = z.object({ email, otp });
export const resetSchema = confirm(z.object({
  newPassword: password(15), confirmPassword: z.string(),
}), 'newPassword');

export const profileSchema = z.object({ fullName });
export const changePasswordSchema = confirm(z.object({
  currentPassword: password(1), newPassword: password(15), confirmPassword: z.string(),
}), 'newPassword').refine((values) => values.newPassword !== values.currentPassword, {
  path: ['newPassword'], message: 'Choose a password different from your current password.',
});
