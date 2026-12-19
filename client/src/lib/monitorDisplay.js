import { intervals } from '../validations/monitor.validation.js';

export const intervalLabel = (seconds) => intervals.find(([value]) => value === seconds)?.[1] ?? `${seconds} seconds`;

const monitorFailureLabels = {
  HTTP_STATUS_ERROR: 'The target returned an unsuccessful HTTP status.',
  REDIRECT_NOT_FOLLOWED: 'The target returned a redirect. Check the final URL directly.',
  DNS_NOT_FOUND: 'The target hostname could not be found.',
  DNS_UNAVAILABLE: 'DNS was temporarily unavailable.',
  CONNECTION_FAILED: 'WolfSense could not connect to the target.',
  CONNECTION_TIMEOUT: 'Connecting to the target took too long.',
  TLS_ERROR: 'The target’s TLS connection could not be verified.',
  TIMEOUT: 'The target did not respond before the check deadline.',
  RESPONSE_HEADERS_TOO_LARGE: 'The target sent too much HTTP header data.',
  INVALID_HTTP_RESPONSE: 'The target did not send a supported HTTP response.',
  INVALID_TARGET: 'The saved target URL could not be checked.',
  TARGET_NOT_ALLOWED: 'The target did not pass the destination safety policy.',
  INTERNAL_CHECK_ERROR: 'WolfSense could not determine the target’s availability.',
};

export function monitorFailureLabel(code) {
  return monitorFailureLabels[code] ?? 'No additional details are available for this check.';
}
