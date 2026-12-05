import { createMonitor } from '../services/monitor.service.js';

export async function create(request, response) {
  const monitor = await createMonitor(request.auth.userId, request.body);
  response.status(201).json({
    success: true,
    message: 'Monitor created successfully.',
    data: { monitor },
  });
}
