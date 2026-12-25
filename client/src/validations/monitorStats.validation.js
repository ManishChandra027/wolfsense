import { z } from 'zod';

export const dashboardRanges = {
  '1h': { label: 'Last hour', interval: '1m', maxBuckets: 61 },
  '24h': { label: 'Last 24 hours', interval: '15m', maxBuckets: 97 },
  '7d': { label: 'Last 7 days', interval: '1h', maxBuckets: 169 },
  '30d': { label: 'Last 30 days', interval: '6h', maxBuckets: 121 },
};

const count = z.int().nonnegative();
const uptime = z.number().min(0).max(100).nullable();
const latency = z.number().nonnegative().nullable();
const timestamp = z.iso.datetime();
const measurements = {
  upChecks: count, downChecks: count, unknownChecks: count,
  uptimePercentage: uptime, averageResponseTimeMs: latency, totalChecks: count,
};
const bucketFields = {
  ...measurements, responseSampleCount: count,
};
const summaryFields = { ...bucketFields, manualChecks: count, scheduledChecks: count };
const monitorFields = { id: z.uuid(), name: z.string().min(1), isActive: z.boolean() };
const outcome = z.enum(['UP', 'DOWN', 'UNKNOWN']);
const checkObservationFields = {
  outcome,
  statusCode: z.int().min(200).max(599).nullable(),
  responseTimeMs: z.int32().nonnegative().nullable(),
  failureCode: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).nullable(),
};

export const storedCheckFields = {
  id: z.uuid(), monitorId: z.uuid(), ...checkObservationFields,
  durationMs: z.int32().nonnegative(), checkedAt: z.iso.datetime(), isHistorical: z.boolean(),
};

const windowFields = {
  range: z.enum(Object.keys(dashboardRanges)),
  from: timestamp,
  to: timestamp,
  bucketInterval: z.enum(Object.values(dashboardRanges).map(({ interval }) => interval)),
  series: z.array(z.object({ bucketStart: timestamp, ...bucketFields })),
};

function hasConsistentWindow({ range, from, to, bucketInterval, series }) {
  const { interval, maxBuckets } = dashboardRanges[range];
  return Date.parse(from) < Date.parse(to) && interval === bucketInterval && series.length <= maxBuckets &&
    series.every(({ bucketStart }, index) => index === 0 || Date.parse(series[index - 1].bucketStart) < Date.parse(bucketStart));
}

const recentCheck = z.object({
  ...checkObservationFields, checkedAt: timestamp, source: z.enum(['MANUAL', 'SCHEDULED']),
});

const dashboardStats = z.object({
  ...windowFields,
  summary: z.object({
    ...summaryFields,
    totalMonitors: count, activeMonitors: count, pausedMonitors: count,
    upMonitors: count, downMonitors: count, unknownMonitors: count, pendingMonitors: count,
  }),
  monitors: z.array(z.object({
    ...monitorFields,
    endpoint: z.string().min(1),
    recentChecks: z.array(recentCheck).max(8),
    latestOutcome: outcome.nullable(), latestCheckAt: timestamp.nullable(),
    ...measurements,
  }).refine(({ latestOutcome, latestCheckAt }) => (latestOutcome === null) === (latestCheckAt === null))),
}).refine(hasConsistentWindow);

const monitorStats = z.object({
  ...windowFields,
  schedulerStatus: z.enum(['available', 'unavailable', 'unknown']).optional(),
  monitor: z.object({
    ...monitorFields,
    targetRevision: z.int32().positive(),
    latestOutcome: outcome.nullable(),
    latestCheckAt: timestamp.nullable(),
    recentChecks: z.array(recentCheck).max(60).default([]),
    latestStatusCode: checkObservationFields.statusCode,
    latestResponseTimeMs: checkObservationFields.responseTimeMs,
    latestFailureCode: checkObservationFields.failureCode,
  }).refine(({ latestOutcome, latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode }) =>
    latestOutcome === null
      ? [latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode].every((value) => value === null)
      : latestCheckAt !== null),
  summary: z.object(summaryFields),
}).refine(hasConsistentWindow);

export function dashboardStatsFor(range) {
  return dashboardStats.refine((data) => data.range === range);
}

export function monitorStatsFor(id, range) {
  return monitorStats.refine((data) => data.range === range && data.monitor.id === id.toLowerCase());
}
