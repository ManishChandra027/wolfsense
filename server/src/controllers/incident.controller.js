import { listOwnerIncidents } from '../services/incident.service.js';

export async function listIncidents(request, response) {
  const data = await listOwnerIncidents(request.auth.userId, request.incidentList);
  response.status(200).json({ success: true, message: 'Incidents retrieved successfully.', data });
}
