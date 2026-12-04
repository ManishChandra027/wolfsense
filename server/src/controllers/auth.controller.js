import { registerUser } from '../services/auth.service.js';

export async function register(request, response) {
  const user = await registerUser(request.body);

  response.status(201).json({
    success: true,
    message: 'Account created successfully.',
    data: { user },
  });
}
