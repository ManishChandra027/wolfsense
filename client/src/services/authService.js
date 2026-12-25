import { api } from '../lib/axios.js';
import { normalizeApiError, PublicApiError } from '../lib/apiHandler.js';

export function publicUser(user) {
  if (typeof user?.id !== 'string' || !user.id ||
      typeof user.fullName !== 'string' || typeof user.email !== 'string' ||
      typeof user.isEmailVerified !== 'boolean') {
    throw new PublicApiError(normalizeApiError());
  }
  const { id, fullName, email, isEmailVerified, role, isSuspended, monitoringEnabled } = user;
  return { id, fullName, email, isEmailVerified, role, isSuspended, monitoringEnabled };
}

async function request(method, url, data, returnsUser = false) {
  try {
    const { data: response } = await api.request({ method, url, data });
    if (response?.success !== true) throw new PublicApiError(normalizeApiError());
    return {
      message: typeof response.message === 'string' ? response.message : '',
      ...(returnsUser ? { user: publicUser(response.data?.user) } : {}),
      ...(Number.isSafeInteger(response.data?.expiresIn) ? { expiresIn: response.data.expiresIn } : {}),
      ...(Number.isSafeInteger(response.data?.resendAfter) ? { resendAfter: response.data.resendAfter } : {}),
      ...(response.data?.alreadyVerified === true ? { alreadyVerified: true } : {}),
    };
  } catch (error) {
    throw new PublicApiError(normalizeApiError(error));
  }
}

export const register = ({ fullName, email, password }) => request('post', '/auth/register', { fullName, email, password });
export const login = ({ email, password }) => request('post', '/auth/login', { email, password }, true);
export const getMe = () => request('get', '/auth/me', undefined, true);
export const refresh = () => request('post', '/auth/refresh', undefined, true);
export const logout = () => request('post', '/auth/logout');
export const sendVerificationOtp = () => request('post', '/auth/send-verification-otp');
export const verifyEmail = ({ otp }) => request('post', '/auth/verify-email', { otp }, true);
export const forgotPassword = ({ email }) => request('post', '/auth/forgot-password', { email });
export const verifyResetOtp = ({ email, otp }) => request('post', '/auth/verify-reset-otp', { email, otp });
export const resetPassword = ({ newPassword }) => request('post', '/auth/reset-password', { newPassword });
export const updateProfile = ({ fullName }) => request('patch', '/auth/profile', { fullName }, true);
export const changePassword = ({ currentPassword, newPassword }) =>
  request('post', '/auth/change-password', { currentPassword, newPassword });

export async function registrationAvailable(signal) {
  const { data } = await api.get('/auth/registration-status', { signal });
  return data?.data?.registrationEnabled !== false;
}
