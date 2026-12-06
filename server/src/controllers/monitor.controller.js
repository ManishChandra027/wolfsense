import { createMonitor, deleteMonitor, getMonitor, listMonitors, updateMonitor } from '../services/monitor.service.js';

export async function create(request, response) {
  const monitor = await createMonitor(request.auth.userId, request.body);
  response.status(201).json({
    success: true,
    message: 'Monitor created successfully.',
    data: { monitor },
  });
}

export async function list(request, response) {
  const data = await listMonitors(request.auth.userId, request.monitorList);
  response.status(200).json({ success: true, message: 'Monitors retrieved successfully.', data });
}

export async function get(request, response) {
  const monitor = await getMonitor(request.auth.userId, request.monitorId);
  response.status(200).json({ success: true, message: 'Monitor retrieved successfully.', data: { monitor } });
}

export async function update(request, response) {
  const monitor = await updateMonitor(request.auth.userId, request.monitorId, request.body);
  response.status(200).json({ success: true, message: 'Monitor updated successfully.', data: { monitor } });
}

export async function remove(request, response) {
  await deleteMonitor(request.auth.userId, request.monitorId);
  response.status(200).json({ success: true, message: 'Monitor deleted successfully.' });
}
