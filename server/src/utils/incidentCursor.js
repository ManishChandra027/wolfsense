import { z } from 'zod';
import { ApiError } from './ApiError.js';

export const incidentStatus = z.enum(['OPEN', 'RESOLVED', 'CANCELLED']);
const cursorSchema = z.strictObject({
  type: z.literal('incidents'),
  v: z.literal(1),
  startedAt: z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith('0000-')),
  id: z.uuid(),
  status: incidentStatus.nullable(),
  monitorId: z.uuid().nullable(),
});

function invalidCursor() {
  return new ApiError(400, 'The incident cursor is invalid for this query.', 'INVALID_INCIDENT_CURSOR');
}

export function encodeIncidentCursor({ startedAt, id }, { status, monitorId }) {
  return Buffer.from(JSON.stringify({
    type: 'incidents', v: 1, startedAt, id, status: status ?? null, monitorId: monitorId ?? null,
  })).toString('base64url');
}

export function decodeIncidentCursor(encoded, filters) {
  if (encoded.length > 288 || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw invalidCursor();
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.toString('base64url') !== encoded) throw invalidCursor();
  const json = bytes.toString('utf8');
  let payload;
  try {
    payload = JSON.parse(json);
  } catch {
    throw invalidCursor();
  }
  const parsed = cursorSchema.safeParse(payload);
  if (!parsed.success || encodeIncidentCursor(parsed.data, filters) !== encoded) throw invalidCursor();
  const { startedAt, id } = parsed.data;
  return { startedAt, id };
}
