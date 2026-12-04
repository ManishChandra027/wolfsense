import { insertUser } from '../repositories/users.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword } from '../utils/password.js';

export async function registerUser({ fullName, email, password }) {
  const passwordHash = await hashPassword(password);

  try {
    return await insertUser({ fullName, email, passwordHash });
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'users_email_key') {
      throw new ApiError(409, 'An account with this email already exists', 'EMAIL_ALREADY_REGISTERED');
    }

    throw error;
  }
}
