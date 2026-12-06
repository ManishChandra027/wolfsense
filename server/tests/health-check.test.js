import dns from 'node:dns/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { monitorPolicy } from '../src/config/monitor.js';
import { checkMonitorTarget } from '../src/services/health-check.service.js';
import { requestMonitorHeaders } from '../src/utils/monitorHttp.js';
import { validateMonitorTarget } from '../src/utils/monitorUrl.js';

vi.mock('../src/utils/monitorHttp.js', () => ({ requestMonitorHeaders: vi.fn() }));

const target = 'https://example.com/check?private=query';
const v4 = '8.8.8.8';
const v6 = '2606:4700::1111';
const resolve4 = vi.fn();
const resolve6 = vi.fn();
const cancel = vi.fn();
const dnsError = (code) => Object.assign(new Error('resolver diagnostic'), { code });

beforeEach(() => {
  resolve4.mockReset().mockResolvedValue([v4]);
  resolve6.mockReset().mockResolvedValue([v6]);
  cancel.mockReset();
  vi.spyOn(dns, 'Resolver').mockImplementation(function Resolver() { return { resolve4, resolve6, cancel }; });
  requestMonitorHeaders.mockReset().mockResolvedValue({ statusCode: 200 });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  ['http://' + v4, v4, 4],
  ['https://[' + v6 + ']', v6, 6],
])('checks public literal %s without DNS', async (input, address, family) => {
  expect(await checkMonitorTarget(input)).toMatchObject({ outcome: 'UP', statusCode: 200 });
  expect(dns.Resolver).not.toHaveBeenCalled();
  expect(requestMonitorHeaders).toHaveBeenCalledExactlyOnceWith(new URL(input), { address, family }, expect.any(AbortSignal));
});

it('resolves both families afresh, prefers IPv4, and attempts only one address', async () => {
  resolve4.mockResolvedValueOnce([v4, '1.1.1.1']).mockResolvedValueOnce(['9.9.9.9']).mockResolvedValueOnce([]);
  requestMonitorHeaders.mockResolvedValueOnce({ failureCode: 'CONNECTION_FAILED' });
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome: 'DOWN', failureCode: 'CONNECTION_FAILED' });
  await checkMonitorTarget(target);
  await checkMonitorTarget(target);
  expect(resolve4.mock.calls).toEqual([['example.com.'], ['example.com.'], ['example.com.']]);
  expect(resolve6.mock.calls).toEqual(resolve4.mock.calls);
  expect(requestMonitorHeaders.mock.calls.map((call) => call[1])).toEqual([
    { address: v4, family: 4 }, { address: '9.9.9.9', family: 4 }, { address: v6, family: 6 },
  ]);
});

it('rejects previously admitted targets if fresh DNS includes any forbidden candidate', async () => {
  await expect(validateMonitorTarget(target)).resolves.toBe(target);
  resolve6.mockResolvedValue([v6, 'fd00::1']);
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome: 'UNKNOWN', failureCode: 'TARGET_NOT_ALLOWED' });
  expect(requestMonitorHeaders).not.toHaveBeenCalled();
});

it.each([
  ['http://127.1', 'TARGET_NOT_ALLOWED'],
  ['http://[::ffff:808:808]', 'TARGET_NOT_ALLOWED'],
  ['https://example.com:8080/', 'INVALID_TARGET'],
  ['https://user:password@example.com/', 'INVALID_TARGET'],
])('rejects %s before resolving or opening a connection', async (input, failureCode) => {
  expect(await checkMonitorTarget(input)).toMatchObject({ outcome: 'UNKNOWN', failureCode });
  expect(dns.Resolver).not.toHaveBeenCalled();
  expect(requestMonitorHeaders).not.toHaveBeenCalled();
});

it.each([
  ['ENOTFOUND', 'DOWN', 'DNS_NOT_FOUND'],
  ['ESERVFAIL', 'UNKNOWN', 'DNS_UNAVAILABLE'],
])('classifies DNS %s safely', async (error, outcome, failureCode) => {
  resolve4.mockRejectedValue(dnsError(error));
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome, failureCode, statusCode: null, responseTimeMs: null });
  expect(requestMonitorHeaders).not.toHaveBeenCalled();
});

it.each([
  [200, 'UP', null], [204, 'UP', null], [301, 'DOWN', 'REDIRECT_NOT_FOLLOWED'],
  [304, 'DOWN', 'HTTP_STATUS_ERROR'], [404, 'DOWN', 'HTTP_STATUS_ERROR'], [503, 'DOWN', 'HTTP_STATUS_ERROR'],
])('classifies HTTP %s without returning sensitive data', async (statusCode, outcome, failureCode) => {
  requestMonitorHeaders.mockResolvedValue({
    statusCode, observedAt: performance.now() + 1, headers: { location: 'sensitive' }, body: 'sensitive',
  });
  const result = await checkMonitorTarget(target);
  expect(result).toEqual({
    statusCode, outcome, failureCode, checkedAt: expect.any(String),
    responseTimeMs: result.durationMs, durationMs: expect.any(Number),
  });
  expect(new Date(result.checkedAt).toISOString()).toBe(result.checkedAt);
  expect(Number.isInteger(result.durationMs)).toBe(true);
  expect(result.durationMs).toBeGreaterThanOrEqual(0);
});

it('releases capacity and returns safe data after an unexpected failure', async () => {
  requestMonitorHeaders.mockRejectedValueOnce(new Error('secret query and headers'));
  expect(await checkMonitorTarget(target)).toEqual({
    outcome: 'UNKNOWN', statusCode: null, responseTimeMs: null, durationMs: expect.any(Number),
    failureCode: 'INTERNAL_CHECK_ERROR', checkedAt: expect.any(String),
  });
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome: 'UP' });
});

it('times out DNS as infrastructure failure and keeps unsettled work in the shared DNS limit', async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers();
  resolve4.mockReturnValue(pending.promise);
  resolve6.mockReturnValue(pending.promise);
  const admissions = Array.from({ length: monitorPolicy.dns.maxConcurrent - 1 }, () => validateMonitorTarget(target));
  const admissionsSettled = Promise.allSettled(admissions);
  const check = checkMonitorTarget(target);
  await vi.advanceTimersByTimeAsync(monitorPolicy.dns.deadlineMs);
  expect(await check).toMatchObject({ outcome: 'UNKNOWN', failureCode: 'DNS_UNAVAILABLE' });
  await admissionsSettled;
  expect(cancel).toHaveBeenCalledTimes(monitorPolicy.dns.maxConcurrent);
  await expect(validateMonitorTarget(target)).rejects.toMatchObject({ code: 'MONITOR_DNS_UNAVAILABLE' });
  pending.reject(dnsError('ECANCELLED'));
  await vi.advanceTimersByTimeAsync(0);
  resolve4.mockResolvedValue([v4]);
  resolve6.mockResolvedValue([v6]);
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome: 'UP' });
});

it('cancels during DNS, contains cancellation errors, and skips pre-cancelled checks', async () => {
  const pending = Promise.withResolvers();
  resolve4.mockReturnValue(pending.promise);
  cancel.mockImplementation(() => { throw new Error('private diagnostic'); });
  const controller = new AbortController();
  const check = checkMonitorTarget(target, { signal: controller.signal });
  await Promise.resolve();
  controller.abort(new Error('private abort reason'));
  for (const result of [await check, await checkMonitorTarget(target, { signal: controller.signal })]) {
    expect(result).toMatchObject({ outcome: 'UNKNOWN', failureCode: 'CHECK_CANCELLED' });
  }
  expect(dns.Resolver).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(requestMonitorHeaders).not.toHaveBeenCalled();
  pending.resolve([v4]);
});

it('uses one total deadline including DNS', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  resolve4.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve([v4]), 2_000)));
  requestMonitorHeaders.mockImplementation((_url, _candidate, signal) => new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve({ failureCode: 'CHECK_CANCELLED' }), { once: true });
  }));
  const check = checkMonitorTarget(target);
  await vi.advanceTimersByTimeAsync(monitorPolicy.healthCheck.totalTimeoutMs - 1);
  expect(requestMonitorHeaders.mock.calls[0][2].aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await check).toMatchObject({ outcome: 'DOWN', failureCode: 'TIMEOUT', durationMs: 10_000 });
});

it('rejects excess checks without queuing and holds slots through transport cleanup', async () => {
  const controller = new AbortController();
  const settledTransport = Promise.withResolvers();
  requestMonitorHeaders.mockReturnValue(settledTransport.promise);
  const checks = Array.from({ length: monitorPolicy.healthCheck.maxConcurrent }, () =>
    checkMonitorTarget(target, { signal: controller.signal }));
  await vi.waitFor(() => expect(requestMonitorHeaders).toHaveBeenCalledTimes(monitorPolicy.healthCheck.maxConcurrent));
  controller.abort();
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome: 'UNKNOWN', failureCode: 'ENGINE_BUSY' });
  expect(dns.Resolver).toHaveBeenCalledTimes(monitorPolicy.healthCheck.maxConcurrent);
  settledTransport.resolve({ failureCode: 'CHECK_CANCELLED' });
  expect(await Promise.all(checks)).toEqual(checks.map(() => expect.objectContaining({
    outcome: 'UNKNOWN', failureCode: 'CHECK_CANCELLED',
  })));
  requestMonitorHeaders.mockResolvedValue({ statusCode: 204 });
  expect(await checkMonitorTarget(target)).toMatchObject({ outcome: 'UP', statusCode: 204 });
});
