import { monitorStatsRanges } from '../config/monitor.js';
import { readMonitorStats } from '../repositories/monitor-stats.repository.js';
import { ApiError } from '../utils/ApiError.js';
import { getSchedulerStatus } from './monitor-scheduler.service.js';

function nonnegativeInteger(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 0) throw new TypeError('Invalid monitoring metric.');
  return number;
}

function metrics(row) {
  const upChecks = nonnegativeInteger(row?.upChecks ?? 0);
  const downChecks = nonnegativeInteger(row?.downChecks ?? 0);
  const conclusive = upChecks + downChecks;
  return {
    totalChecks: nonnegativeInteger(row?.totalChecks ?? 0),
    upChecks,
    downChecks,
    unknownChecks: nonnegativeInteger(row?.unknownChecks ?? 0),
    uptimePercentage: conclusive ? Math.round(upChecks * 10_000 / conclusive) / 100 : null,
    averageResponseTimeMs: row?.averageResponseTimeMs == null ? null : nonnegativeInteger(row.averageResponseTimeMs),
    responseSampleCount: nonnegativeInteger(row?.responseSampleCount ?? 0),
  };
}

async function readWindow(userId, monitorId, range) {
  const policy = monitorStatsRanges[range];
  const { from, to, summary, monitors, series } = await readMonitorStats(userId, monitorId, policy);
  return {
    range, from, to, bucketInterval: policy.bucketInterval,
    summary: {
      ...metrics(summary),
      manualChecks: nonnegativeInteger(summary.manualChecks),
      scheduledChecks: nonnegativeInteger(summary.scheduledChecks),
    },
    monitors,
    series: series.map(({ bucketStart, metrics: row }) => ({ bucketStart, ...metrics(row) })),
  };
}

export async function getDashboardStats(userId, range) {
  const { monitors, summary, ...window } = await readWindow(userId, null, range);
  const counts = {
    totalMonitors: monitors.length, activeMonitors: 0, pausedMonitors: 0,
    upMonitors: 0, downMonitors: 0, unknownMonitors: 0, pendingMonitors: 0,
  };
  const monitorSummaries = monitors.map(({ id, name, endpoint, recentChecks, isActive, latestOutcome, latestCheckAt, metrics: row }) => {
    if (isActive) {
      counts.activeMonitors += 1;
      const status = latestOutcome === null ? 'pending' : latestOutcome.toLowerCase();
      counts[status + 'Monitors'] += 1;
    } else {
      counts.pausedMonitors += 1;
    }
    const { uptimePercentage, averageResponseTimeMs, totalChecks, upChecks, downChecks, unknownChecks } = metrics(row);
    return { id, name, endpoint, recentChecks, isActive, latestOutcome, latestCheckAt,
      uptimePercentage, averageResponseTimeMs, totalChecks, upChecks, downChecks, unknownChecks };
  });
  return { ...window, summary: { ...counts, ...summary }, monitors: monitorSummaries };
}

export async function getMonitorStats(userId, monitorId, range) {
  const { monitors: [row], ...window } = await readWindow(userId, monitorId, range);
  if (!row) throw new ApiError(404, 'Monitor not found.', 'MONITOR_NOT_FOUND');
  const { id, name, isActive, targetRevision, latestOutcome, latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode } = row;
  return { ...window, schedulerStatus: getSchedulerStatus(), monitor: {
    id, name, isActive, targetRevision, recentChecks: row.recentChecks, latestOutcome, latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode,
  } };
}
