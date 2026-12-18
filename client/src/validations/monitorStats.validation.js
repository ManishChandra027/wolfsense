import { z } from 'zod';
import { monitorFailureLabels } from '../lib/monitorDisplay.js';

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
  uptimePercentage: uptime, averageResponseTimeMs: latency, totalChecks: count,
};
const bucketFields = {
  ...measurements, upChecks: count, downChecks: count, unknownChecks: count, responseSampleCount: count,
};
const summaryFields = { ...bucketFields, manualChecks: count, scheduledChecks: count };
const monitorFields = { id: z.uuid(), name: z.string().min(1), isActive: z.boolean() };
const outcome = z.enum(['UP', 'DOWN', 'UNKNOWN']);
export const checkObservationFields = {
  outcome,
  statusCode: z.int().min(200).max(599).nullable(),
  responseTimeMs: z.int32().nonnegative().nullable(),
  failureCode: z.enum(Object.keys(monitorFailureLabels)).nullable(),
};
const redirectStatuses = new Set([300, 301, 302, 303, 305, 307, 308]);
const unknownReasons = new Set(['DNS_UNAVAILABLE', 'INVALID_TARGET', 'TARGET_NOT_ALLOWED', 'INTERNAL_CHECK_ERROR']);

export function isCheckObservation({ outcome, statusCode, responseTimeMs, failureCode }) {
  if (statusCode !== null) {
    if (responseTimeMs === null) return false;
    if (statusCode < 300) return outcome === 'UP' && failureCode === null;
    return outcome === 'DOWN' && failureCode === (redirectStatuses.has(statusCode) ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_STATUS_ERROR');
  }
  if (responseTimeMs !== null || failureCode === null) return false;
  if (unknownReasons.has(failureCode)) return outcome === 'UNKNOWN';
  return outcome === 'DOWN' && failureCode !== 'REDIRECT_NOT_FOLLOWED' && failureCode !== 'HTTP_STATUS_ERROR';
}

export const storedCheckFields = {
  id: z.uuid(), monitorId: z.uuid(), ...checkObservationFields,
  durationMs: z.int32().nonnegative(), checkedAt: z.iso.datetime(), isHistorical: z.boolean(),
};

export function isStoredCheck(check) {
  return isCheckObservation(check) && (check.responseTimeMs === null || check.responseTimeMs <= check.durationMs);
}

function hasConsistentMetrics(row) {
  return (row.upChecks + row.downChecks > 0) === (row.uptimePercentage !== null) &&
    (row.responseSampleCount > 0) === (row.averageResponseTimeMs !== null);
}

const windowFields = {
  range: z.enum(Object.keys(dashboardRanges)),
  from: timestamp,
  to: timestamp,
  bucketInterval: z.enum(Object.values(dashboardRanges).map(({ interval }) => interval)),
  series: z.array(z.object({ bucketStart: timestamp, ...bucketFields }).refine(hasConsistentMetrics)).max(Math.max(...Object.values(dashboardRanges).map(({ maxBuckets }) => maxBuckets))),
};

function hasConsistentWindow({ range, from, to, bucketInterval, series }) {
  const { interval, maxBuckets } = dashboardRanges[range];
  return Date.parse(from) < Date.parse(to) && interval === bucketInterval && series.length <= maxBuckets &&
    series.every(({ bucketStart }, index) => index === 0 || Date.parse(series[index - 1].bucketStart) < Date.parse(bucketStart));
}

const dashboardStats = z.object({
  ...windowFields,
  summary: z.object({
    ...summaryFields,
    totalMonitors: count, activeMonitors: count, pausedMonitors: count,
    upMonitors: count, downMonitors: count, unknownMonitors: count, pendingMonitors: count,
  }).refine(hasConsistentMetrics),
  monitors: z.array(z.object({
    ...monitorFields,
    endpoint: z.string().min(1),
    recentChecks: z.array(z.object({
      ...checkObservationFields, checkedAt: timestamp, source: z.enum(['MANUAL', 'SCHEDULED']),
    }).refine(isCheckObservation)).max(8),
    latestOutcome: outcome.nullable(), latestCheckAt: timestamp.nullable(),
    ...measurements,
  }).refine(({ latestOutcome, latestCheckAt }) => (latestOutcome === null) === (latestCheckAt === null))).max(20),
}).refine(hasConsistentWindow);

const monitorStats = z.object({
  ...windowFields,
  monitor: z.object({
    ...monitorFields,
    targetRevision: z.int32().positive(),
    latestOutcome: outcome.nullable(),
    latestCheckAt: timestamp.nullable(),
    latestStatusCode: checkObservationFields.statusCode,
    latestResponseTimeMs: checkObservationFields.responseTimeMs,
    latestFailureCode: checkObservationFields.failureCode,
  }).refine(({ latestOutcome, latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode }) => {
    if (latestOutcome === null) {
      return [latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode].every((value) => value === null);
    }
    return latestCheckAt !== null && isCheckObservation({
      outcome: latestOutcome, statusCode: latestStatusCode,
      responseTimeMs: latestResponseTimeMs, failureCode: latestFailureCode,
    });
  }),
  summary: z.object(summaryFields).refine(hasConsistentMetrics),
}).refine(hasConsistentWindow);

export function dashboardStatsFor(range) {
  return dashboardStats.refine((data) => data.range === range);
}

export function monitorStatsFor(id, range) {
  return monitorStats.refine((data) => data.range === range && data.monitor.id === id.toLowerCase());
}
