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
};
