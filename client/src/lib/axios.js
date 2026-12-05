import axios from 'axios';
import { normalizeApiError } from './apiHandler.js';

const baseURL = '/api/v1';
const csrfHeader = 'X-CSRF-Protection';
const unsafeMethods = new Set(['post', 'put', 'patch', 'delete']);

export const api = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 20_000,
  headers: { Accept: 'application/json' },
  withXSRFToken: false,
});

api.interceptors.request.use((config) => {
  const path = config.url;
  if (config.baseURL !== baseURL || typeof path !== 'string' ||
      !path.startsWith('/') || path.startsWith('//') || path.includes('\\') ||
      !new URL(baseURL + path, 'https://wolfsense.invalid').pathname.startsWith(`${baseURL}/`)) {
    throw new TypeError('Use a relative WolfSense API endpoint such as /health.');
  }

  config.headers.delete('Authorization');
  delete config.auth;
  if (unsafeMethods.has(config.method)) {
    config.headers.set(csrfHeader, '1');
  } else {
    config.headers.delete(csrfHeader);
  }
  return config;
});

// A caller must explicitly opt a protected read in. Auth endpoints handle recovery
// through the coordinator, so /me and cookie-changing requests cannot recurse.
export function installSessionRecovery({ capture, isCurrent, retry, reject }) {
  api.interceptors.request.use((config) => {
    if (config.sessionRecovery === true && config.method === 'get' &&
        !config.url?.startsWith('/auth/') && !config.sessionRetried) {
      config.sessionSnapshot = capture();
    }
    return config;
  });

  api.interceptors.response.use((response) => {
    const snapshot = response.config?.sessionSnapshot;
    if (snapshot) isCurrent(snapshot);
    return response;
  }, (error) => {
    const config = error.config;
    const snapshot = config?.sessionSnapshot;
    const { status, code } = normalizeApiError(error);
    if (snapshot && !config.sessionRetried && status === 401 &&
        ['AUTH_REQUIRED', 'ACCESS_TOKEN_EXPIRED'].includes(code)) {
      return retry(snapshot, () => api.request({ ...config, sessionRetried: true }));
    }
    if (snapshot && status === 401) reject(snapshot, error);
    throw error;
  });
}
