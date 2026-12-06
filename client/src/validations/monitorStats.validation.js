import { z } from 'zod';

export const dashboardRanges = {
  '24h': { label: 'Last 24 hours', interval: '1h', maxBuckets: 25 },
  '7d': { label: 'Last 7 days', interval: '1d', maxBuckets: 8 },
  '30d': { label: 'Last 30 days', interval: '1d', maxBuckets: 31 },
};

const count = z.int().nonnegative();
const uptime = z.number().min(0).max(100).nullable();
const latency = z.number().nonnegative().nullable();
const timestamp = z.iso.datetime();
const measurements = {
  uptimePercentage: uptime, averageResponseTimeMs: latency, totalChecks: count,
};
const bucketFields = {
  ...measurements, upChecks: count, downChecks: count, unknownChecks: count, responseSampleCount: count,
};

function hasConsistentMetrics(row) {
  return (row.upChecks + row.downChecks > 0) === (row.uptimePercentage !== null) &&
    (row.responseSampleCount > 0) === (row.averageResponseTimeMs !== null);
}

const dashboardStats = z.object({
  range: z.enum(Object.keys(dashboardRanges)),
  from: timestamp,
  to: timestamp,
  bucketInterval: z.enum(['1h', '1d']),
  summary: z.object({
    ...bucketFields, manualChecks: count, scheduledChecks: count,
    totalMonitors: count, activeMonitors: count, pausedMonitors: count,
    upMonitors: count, downMonitors: count, unknownMonitors: count, pendingMonitors: count,
  }).refine(hasConsistentMetrics),
  monitors: z.array(z.object({
    id: z.uuid(), name: z.string().min(1), isActive: z.boolean(),
    latestOutcome: z.enum(['UP', 'DOWN', 'UNKNOWN']).nullable(), latestCheckAt: timestamp.nullable(),
    ...measurements,
  }).refine(({ latestOutcome, latestCheckAt }) => (latestOutcome === null) === (latestCheckAt === null))).max(20),
  series: z.array(z.object({ bucketStart: timestamp, ...bucketFields }).refine(hasConsistentMetrics)).max(31),
}).refine(({ range, from, to, bucketInterval, series }) => {
  const { interval, maxBuckets } = dashboardRanges[range];
  return Date.parse(from) < Date.parse(to) && interval === bucketInterval && series.length <= maxBuckets &&
    series.every(({ bucketStart }, index) => index === 0 || Date.parse(series[index - 1].bucketStart) < Date.parse(bucketStart));
});

export function dashboardStatsFor(range) {
  return dashboardStats.refine((data) => data.range === range);
}
