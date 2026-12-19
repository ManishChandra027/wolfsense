import { incidentPageFor } from '../validations/incident.validation.js';
import { readMonitoringData } from './monitorService.js';

export function listIncidents(userId, { monitorId, status, cursor }, signal) {
  const params = { monitorId, status, cursor, limit: 10 };
  return readMonitoringData(userId, '/incidents', params, incidentPageFor(params), signal);
}
