export const monitorPolicy = {
  intervalSeconds: [60, 300, 900, 1800, 3600],
  defaultIntervalSeconds: 300,
  maxNameLength: 100,
  maxUrlLength: 2048,
  accountQuota: 20,
  ports: { 'http:': '80', 'https:': '443' },
  dns: { deadlineMs: 3_000, maxConcurrent: 16 },
  healthCheck: {
    method: 'GET',
    userAgent: 'WolfSense-HealthCheck/1.0',
    connectionTimeoutMs: 5_000,
    totalTimeoutMs: 10_000,
    maxHeaderSize: 16_384,
    maxConcurrent: 10,
  },
  pagination: { defaultLimit: 10, maxLimit: 20 },
  historyPagination: { defaultLimit: 20, maxLimit: 50 },
  manualCheck: { cooldownMs: 60_000, maxConcurrent: 5, maxCooldownEntries: 120 },
  scheduler: {
    pollMs: 5_000,
    maxConcurrent: 5,
    candidateLimit: 20,
    retentionMs: 60_000,
    retentionDays: 30,
    retentionBatchSize: 1_000,
  },
};

export const monitorCheckFailures = {
  target: ['DNS_NOT_FOUND', 'CONNECTION_FAILED', 'CONNECTION_TIMEOUT', 'TLS_ERROR',
    'TIMEOUT', 'RESPONSE_HEADERS_TOO_LARGE', 'INVALID_HTTP_RESPONSE'],
  unknown: ['INVALID_TARGET', 'TARGET_NOT_ALLOWED', 'DNS_UNAVAILABLE', 'INTERNAL_CHECK_ERROR'],
  skipped: ['ENGINE_BUSY', 'CHECK_CANCELLED'],
};

export const monitorStatsRanges = {
  '24h': { windowHours: 24, bucketHours: 1, bucketInterval: '1h' },
  '7d': { windowHours: 168, bucketHours: 24, bucketInterval: '1d' },
  '30d': { windowHours: 720, bucketHours: 24, bucketInterval: '1d' },
};

const redirectStatuses = new Set([300, 301, 302, 303, 305, 307, 308]);

export function monitorHttpFailureCode(statusCode) {
  if (statusCode < 300) return null;
  return redirectStatuses.has(statusCode) ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_STATUS_ERROR';
}
