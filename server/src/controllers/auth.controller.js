import { loginUser, registerUser } from '../services/auth.service.js';
import { accessCookie, refreshCookie } from '../utils/authCookies.js';

export async function register(request, response) {
  const user = await registerUser(request.body);

  response.set('Cache-Control', 'no-store').status(201).json({
    success: true,
    message: 'Account created successfully.',
    data: { user },
  });
}

export async function login(request, response) {
  const { user, accessToken, refreshToken } = await loginUser(request.body);

  response
    .set('Cache-Control', 'no-store')
    .cookie(accessCookie.name, accessToken, accessCookie.options)
    .cookie(refreshCookie.name, refreshToken, refreshCookie.options)
    .status(200).json({
      success: true,
      message: 'Login successful.',
      data: { user },
    });
}
