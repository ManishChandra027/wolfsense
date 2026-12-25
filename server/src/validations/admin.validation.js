import { z } from 'zod';
import { ApiError } from '../utils/ApiError.js';

const query = z.strictObject({
  search: z.string().max(254).trim().refine((value) => !/\p{Cc}/u.test(value)).default(''),
  status: z.enum(['all', 'active', 'suspended']).default('all'),
  limit: z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.int().max(20)).default(10),
  cursor: z.string().max(1600).regex(/^[A-Za-z0-9_-]+$/).optional(),
});
const boundary = z.object({
  createdAt: z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith('0000-')),
  id: z.uuid(),
});

export function encodeUserCursor({ createdAt, id }, { search, status }) {
  return Buffer.from(JSON.stringify({ v: 1, createdAt, id, search, status })).toString('base64url');
}

export function parseUserQuery(input) {
  const result = query.safeParse(input);
  if (!result.success) throw new ApiError(400, 'Invalid user query.', 'VALIDATION_ERROR');
  const { cursor, ...filters } = result.data;
  if (!cursor) return filters;
  try {
    const value = boundary.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    if (encodeUserCursor(value, filters) === cursor) return { ...filters, cursor: value };
  } catch {
    // Malformed and mismatched cursors share the same public error.
  }
  throw new ApiError(400, 'Invalid cursor for this user search.', 'INVALID_USER_CURSOR');
}
