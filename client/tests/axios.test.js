import { AxiosError } from 'axios';
import { expect, it, vi } from 'vitest';
import { api } from '../src/lib/axios.js';

function captureRequest() {
  return vi.fn(async (config) => ({ status: 200, data: { success: true }, config }));
}

it('uses the versioned same-origin base, cookies, and a 20-second timeout', async () => {
  const adapter = captureRequest();
  await api.get('/health', { adapter });
  const [config] = adapter.mock.calls[0];
  expect(api.getUri(config)).toBe('/api/v1/health');
  expect(config).toMatchObject({ baseURL: '/api/v1', withCredentials: true, timeout: 20_000 });
  expect(config.headers.get('Accept')).toBe('application/json');
  expect(config.headers.has('Content-Type')).toBe(false);
  expect(config.headers.has('X-CSRF-Protection')).toBe(false);
  expect(config.headers.has('Authorization')).toBe(false);
});

it.each(['post', 'put', 'patch', 'delete'])('sends JSON and the CSRF header on %s', async (method) => {
  const adapter = captureRequest();
  await api.request({
    method,
    url: '/auth/example',
    data: { example: true },
    headers: { Authorization: 'Bearer sample', 'x-csrf-protection': 'wrong' },
    auth: { username: 'sample', password: 'sample' },
    adapter,
  });
  const [config] = adapter.mock.calls[0];
  expect(config.headers.get('X-CSRF-Protection')).toBe('1');
  expect(config.headers.get('Content-Type')).toMatch(/^application\/json/);
  expect(config.headers.has('Authorization')).toBe(false);
  expect(config.auth).toBeUndefined();
  expect(JSON.parse(config.data)).toEqual({ example: true });
});

it.each([
  { url: 'https://other.example/login' },
  { url: '//other.example/login' },
  { url: '/\\other.example/login' },
  { url: '/%2e%2e/login' },
  { url: '/health', baseURL: 'https://other.example' },
])('rejects paths outside the internal API before dispatch', async (path) => {
  const adapter = captureRequest();
  await expect(api.request({ method: 'post', ...path, adapter })).rejects.toThrow('relative WolfSense API endpoint');
  expect(adapter).not.toHaveBeenCalled();
});

it('leaves failed requests rejected for callers to handle', async () => {
  const failure = new AxiosError('Simulated HTTP failure');
  const adapter = vi.fn().mockRejectedValue(failure);
  await expect(api.get('/health', { adapter })).rejects.toBe(failure);
});
