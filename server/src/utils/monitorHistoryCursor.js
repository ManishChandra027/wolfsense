import { z } from 'zod';
import { monitorStatsRanges } from '../config/monitor.js';
import { ApiError } from './ApiError.js';

export const historyFilters = {
  range: z.enum(Object.keys(monitorStatsRanges)),
  outcome: z.enum(['UP', 'DOWN', 'UNKNOWN']),
  source: z.enum(['MANUAL', 'SCHEDULED']),
  revision: z.enum(['current', 'all']),
};
const cursorSchema = z.strictObject({
  type: z.literal('check-history'),
  v: z.literal(1),
  monitorId: z.uuid(),
  checkedAt: z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith('0000-')),
  id: z.uuid(),
  range: historyFilters.range,
  outcome: historyFilters.outcome.nullable(),
  source: historyFilters.source.nullable(),
  revision: historyFilters.revision,
  targetRevision: z.int32().positive().nullable(),
});
const maxEncodedLength = 448;

function invalidCursor() {
  return new ApiError(400, 'The check history cursor is invalid for this query.', 'INVALID_HISTORY_CURSOR');
}

export function encodeHistoryCursor(monitorId, { checkedAt, id }, { range, outcome, source, revision }, targetRevision) {
  const payload = {
    type: 'check-history', v: 1, monitorId, checkedAt, id, range,
    outcome: outcome ?? null, source: source ?? null, revision,
    targetRevision: revision === 'current' ? targetRevision : null,
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodeHistoryCursor(encoded, monitorId, { range, outcome, source, revision }) {
  if (encoded.length > maxEncodedLength || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw invalidCursor();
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
  if (!parsed.success || JSON.stringify(parsed.data) !== json) throw invalidCursor();
  const cursor = parsed.data;
  if (cursor.monitorId !== monitorId || cursor.range !== range || cursor.outcome !== (outcome ?? null) ||
      cursor.source !== (source ?? null) || cursor.revision !== revision ||
      (cursor.targetRevision !== null) !== (revision === 'current')) throw invalidCursor();
  return cursor;
}
