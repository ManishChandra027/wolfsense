import { createMonitor, deleteMonitor, getMonitor, listMonitors, updateMonitor } from '../services/monitor.service.js';
import { getManualCheck, runManualCheck } from '../services/manual-check.service.js';
import { listMonitorChecks } from '../services/monitor-check.service.js';

export async function listChecks(request, response) {
  const data = await listMonitorChecks(request.auth.userId, request.monitorId, request.monitorHistory);
  response.status(200).json({ success: true, message: 'Monitor check history retrieved.', data });
}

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

export async function checkNow(request, response) {
  const controller = new AbortController();
  const disconnect = () => controller.abort();
  response.once('close', disconnect);
  if (response.destroyed) controller.abort();
  try {
    const { check, created } = await runManualCheck(
      request.auth.userId, request.monitorId, request.body.attemptId, controller.signal,
    );
    if (controller.signal.aborted) return;
    response.status(created ? 201 : 200).json({ success: true, message: 'Monitor check completed.', data: { check } });
  } finally {
    response.off('close', disconnect);
  }
}

export async function getCheck(request, response) {
  const check = await getManualCheck(request.auth.userId, request.monitorId, request.attemptId);
  response.status(200).json({ success: true, message: 'Monitor check retrieved.', data: { check } });
}
