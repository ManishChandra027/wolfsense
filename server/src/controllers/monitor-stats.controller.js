import { getDashboardStats, getMonitorStats } from '../services/monitor-stats.service.js';

export async function dashboardStats(request, response) {
  const data = await getDashboardStats(request.auth.userId, request.monitorStatsRange);
  response.status(200).json({ success: true, message: 'Monitoring statistics retrieved.', data });
}

export async function monitorStats(request, response) {
  const data = await getMonitorStats(request.auth.userId, request.monitorId, request.monitorStatsRange);
  response.status(200).json({ success: true, message: 'Monitor statistics retrieved.', data });
}
