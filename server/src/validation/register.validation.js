import { z } from 'zod';
import { validateBody } from '../middleware/validate-body.middleware.js';

const minPasswordLength = 15;
const maxPasswordLength = 128;

const registrationSchema = z.strictObject({
  fullName: z.string().trim().refine((name) => {
    const length = [...name].length;
    return name.isWellFormed() && !name.includes('\0') && length >= 2 && length <= 80;
  }),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().refine((password) => {
    if (!password.isWellFormed()) return false;

    const length = [...password].length;
    return length >= minPasswordLength && length <= maxPasswordLength;
  }),
});

export const validateRegistration = validateBody(registrationSchema, {
  fullName: 'Provide a name of 2 to 80 characters',
  email: 'Provide a valid email address of at most 254 characters',
  password: `Provide a valid Unicode password of ${minPasswordLength} to ${maxPasswordLength} characters`,
});
