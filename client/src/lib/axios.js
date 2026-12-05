import axios from 'axios';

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
