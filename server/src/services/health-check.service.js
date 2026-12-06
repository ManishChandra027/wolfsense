import { monitorPolicy } from '../config/monitor.js';
import { ApiError } from '../utils/ApiError.js';
import { requestMonitorHeaders } from '../utils/monitorHttp.js';
import { parseMonitorUrl, resolveMonitorAddresses } from '../utils/monitorUrl.js';

const redirectStatuses = new Set([300, 301, 302, 303, 305, 307, 308]);
const targetFailures = new Set([
  'DNS_NOT_FOUND', 'CONNECTION_FAILED', 'CONNECTION_TIMEOUT', 'TLS_ERROR',
  'TIMEOUT', 'RESPONSE_HEADERS_TOO_LARGE', 'INVALID_HTTP_RESPONSE',
]);
let activeChecks = 0;

function destinationFailure(error, parsed) {
  if (!(error instanceof ApiError)) return 'INTERNAL_CHECK_ERROR';
  if (error.code === 'INVALID_MONITOR_URL') return parsed ? 'DNS_NOT_FOUND' : 'INVALID_TARGET';
  if (error.code === 'MONITOR_TARGET_NOT_ALLOWED') return 'TARGET_NOT_ALLOWED';
  if (error.code === 'MONITOR_DNS_UNAVAILABLE') return 'DNS_UNAVAILABLE';
  return 'INTERNAL_CHECK_ERROR';
}

export async function checkMonitorTarget(target, { signal } = {}) {
  const startedAt = performance.now();
  const checkedAt = new Date().toISOString();
  const { maxConcurrent, totalTimeoutMs } = monitorPolicy.healthCheck;

  function result(failureCode, statusCode = null, observedAt = performance.now()) {
    const durationMs = Math.max(0, Math.round(observedAt - startedAt));
    const down = statusCode !== null || targetFailures.has(failureCode);
    return {
      outcome: failureCode === null ? 'UP' : down ? 'DOWN' : 'UNKNOWN',
      statusCode,
      responseTimeMs: statusCode === null ? null : durationMs,
      durationMs,
      failureCode,
      checkedAt,
    };
  }

  if (signal?.aborted) return result('CHECK_CANCELLED');
  if (activeChecks >= maxConcurrent) return result('ENGINE_BUSY');
  const deadline = new AbortController();
  const checkSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  const timeoutReason = Symbol('Check deadline');
  const timer = setTimeout(() => deadline.abort(timeoutReason), totalTimeoutMs);
  activeChecks += 1;
  let url;

  function interruption(observedAt) {
    if (checkSignal.aborted) return checkSignal.reason === timeoutReason ? 'TIMEOUT' : 'CHECK_CANCELLED';
    if (observedAt - startedAt >= totalTimeoutMs) return 'TIMEOUT';
    return null;
  }

  try {
    url = parseMonitorUrl(target);
    // DNS returns A records before AAAA records. Only the first approved candidate is attempted.
    const [candidate] = await resolveMonitorAddresses(url, checkSignal);
    const stopped = interruption(performance.now());
    if (stopped) return result(stopped);

    const { statusCode, failureCode, observedAt = performance.now() } =
      await requestMonitorHeaders(url, candidate, checkSignal);
    if (observedAt - startedAt >= totalTimeoutMs) return result('TIMEOUT', null, observedAt);
    if (statusCode !== undefined) {
      if (statusCode < 300) return result(null, statusCode, observedAt);
      const code = redirectStatuses.has(statusCode) ? 'REDIRECT_NOT_FOLLOWED' : 'HTTP_STATUS_ERROR';
      return result(code, statusCode, observedAt);
    }
    const code = failureCode === 'CHECK_CANCELLED' ? interruption(observedAt) : failureCode;
    return result(code ?? 'INTERNAL_CHECK_ERROR', null, observedAt);
  } catch (error) {
    return result(interruption(performance.now()) ?? destinationFailure(error, Boolean(url)));
  } finally {
    clearTimeout(timer);
    activeChecks -= 1;
  }
}
