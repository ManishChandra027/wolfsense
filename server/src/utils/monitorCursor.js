import { z } from 'zod';
import { ApiError } from './ApiError.js';

const maxEncodedLength = 256;
const maxDecodedBytes = 160;
const cursorVersion = 1;
const cursorSchema = z.strictObject({
  v: z.literal(cursorVersion),
  createdAt: z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith('0000-')),
  id: z.uuid(),
  isActive: z.boolean().nullable(),
});

function invalidCursor() {
  return new ApiError(400, 'The monitor cursor is invalid for this query.', 'INVALID_MONITOR_CURSOR');
}

export function encodeMonitorCursor({ cursorCreatedAt, id }, isActive) {
  return Buffer.from(JSON.stringify({
    v: cursorVersion,
    createdAt: cursorCreatedAt,
    id,
    isActive: isActive ?? null,
  })).toString('base64url');
}

export function decodeMonitorCursor(encoded, isActive) {
  if (typeof encoded !== 'string' || encoded.length > maxEncodedLength || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    throw invalidCursor();
  }
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.length > maxDecodedBytes || bytes.toString('base64url') !== encoded) throw invalidCursor();

  const json = bytes.toString('utf8');
  let payload;
  try {
    payload = JSON.parse(json);
  } catch {
    throw invalidCursor();
  }
  const result = cursorSchema.safeParse(payload);
  if (!result.success || JSON.stringify(result.data) !== json || result.data.isActive !== (isActive ?? null)) {
    throw invalidCursor();
  }
  const { createdAt, id } = result.data;
  return { createdAt, id };
}
