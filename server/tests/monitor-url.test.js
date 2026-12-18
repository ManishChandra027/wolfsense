import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { monitorPolicy } from '../src/config/monitor.js';
import { isPublicMonitorAddress, parseMonitorUrl, validateMonitorTarget } from '../src/utils/monitorUrl.js';

const domain = 'example.com';
const url = `https://${domain}/health`;
const publicV4 = '8.8.8.8';
const publicV6 = '2606:4700::1111';
const resolve4 = vi.fn();
const resolve6 = vi.fn();
const cancel = vi.fn();
const dnsError = (code) => Object.assign(new Error('private resolver diagnostic'), { code });

beforeEach(() => {
  resolve4.mockReset().mockResolvedValue([publicV4]);
  resolve6.mockReset().mockResolvedValue([publicV6]);
  cancel.mockReset();
  vi.spyOn(dns, 'Resolver').mockImplementation(function Resolver() {
    return { resolve4, resolve6, cancel };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  ['http://EXAMPLE.com:80', 'http://example.com/'],
  [' https://Bücher.Example.com.:443/health?a=%2f&b=a+b ', 'https://xn--bcher-kva.example.com/health?a=%2f&b=a+b'],
  ['https://example.com/a%2fb?one=1&one=2', 'https://example.com/a%2fb?one=1&one=2'],
  ['https://[2606:4700:0:0:0:0:0:1111]:443/ok', 'https://[2606:4700::1111]/ok'],
])('canonicalizes %s', (input, expected) => {
  expect(parseMonitorUrl(input).href).toBe(expected);
  expect(dns.Resolver).not.toHaveBeenCalled();
});

it('rejects invalid or ambiguous URL syntax and private URL features', async () => {
  const invalidInputs = [
    '/health', '//example.com', 'https:example.com', 'https:///example.com', 'https://',
    'https://example.com:', 'https://example.com../', 'http://bad_hostname.example.com',
    'ftp://example.com', 'http://example.com:443/', 'https://example.com:80/',
    'https://example.com:8443/', 'https://user:password@example.com',
    'https://@example.com', 'https://%65xample.com', 'https://example.com/#',
    'https://example.com/#top', 'https://example.com\\path', 'https://example.com/\tpath',
    'https://[fe80::1%25eth0]/', 'https://example.com/\ud800',
  ];
  for (const input of invalidInputs) {
    await expect(validateMonitorTarget(input)).rejects.toMatchObject({ code: 'INVALID_MONITOR_URL' });
  }
  expect(dns.Resolver).not.toHaveBeenCalled();
});

it('enforces the canonical storage limit as well as the input limit', async () => {
  const prefix = `https://${domain}/`;
  await expect(validateMonitorTarget(prefix + 'a'.repeat(monitorPolicy.maxUrlLength - prefix.length)))
    .resolves.toHaveLength(monitorPolicy.maxUrlLength);
  await expect(validateMonitorTarget(prefix + 'a'.repeat(monitorPolicy.maxUrlLength)))
    .rejects.toMatchObject({ code: 'INVALID_MONITOR_URL' });
  await expect(validateMonitorTarget(prefix + 'é'.repeat(500)))
    .rejects.toMatchObject({ code: 'INVALID_MONITOR_URL' });
  expect(resolve4).toHaveBeenCalledOnce();
});

it.each([
  '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.1.1', '172.31.255.255',
  '192.0.0.9', '192.0.2.10', '192.31.196.1', '192.52.193.1', '192.88.99.1', '192.168.1.1',
  '192.175.48.1', '198.18.0.1', '198.51.100.2', '203.0.113.2', '224.0.0.1', '240.0.0.1',
  '255.255.255.255', '::', '::1', '::ffff:8.8.8.8', '64:ff9b::808:808', '100::1', '2001::1',
  '2001:2::1', '2001:db8::1', '2002::1', '2620:4f:8000::1', '3000::1', '3ffe::1', '3fff::1',
  'fc00::1', 'fd00::1', 'fe80::1', 'fec0::1', 'ff00::1', '2606:4700::1111%eth0', 'invalid',
])('rejects non-public or special-purpose address %s', (address) => {
  expect(isPublicMonitorAddress(address)).toBe(false);
});

it.each([publicV4, publicV6, '2001:4860::8888', '2410::1', '2630::1', '2a10::1'])(
  'accepts allocated public unicast address %s',
  (address) => expect(isPublicMonitorAddress(address)).toBe(true),
);

it('validates literal addresses and local names without DNS', async () => {
  const disallowed = [
    'http://127.1', 'http://2130706433/', 'http://0x7f000001', 'http://0177.0.0.1',
    'https://[::ffff:808:808]/', 'http://localhost.', 'https://host.internal', 'https://service',
    'https://router.home.arpa', 'https://printer.local', 'https://fixture.test',
  ];
  for (const input of disallowed) {
    await expect(validateMonitorTarget(input)).rejects.toMatchObject({ code: 'MONITOR_TARGET_NOT_ALLOWED' });
  }
  await expect(validateMonitorTarget(`http://${publicV4}/`)).resolves.toBe(`http://${publicV4}/`);
  await expect(validateMonitorTarget(`https://[${publicV6}]/`)).resolves.toBe(`https://[${publicV6}]/`);
  expect(dns.Resolver).not.toHaveBeenCalled();
});

it('queries both DNS families for the canonical name and performs no outbound HTTP request', async () => {
  const clients = [vi.spyOn(globalThis, 'fetch'), vi.spyOn(http, 'request'), vi.spyOn(https, 'request')];
  for (const client of clients) client.mockImplementation(() => { throw new Error('Unexpected HTTP request'); });
  await expect(validateMonitorTarget('https://Example.COM./health')).resolves.toBe(url);
  expect(dns.Resolver).toHaveBeenCalledExactlyOnceWith({ timeout: monitorPolicy.dns.deadlineMs / 2, tries: 2 });
  expect(resolve4).toHaveBeenCalledExactlyOnceWith(`${domain}.`);
  expect(resolve6).toHaveBeenCalledExactlyOnceWith(`${domain}.`);
  for (const client of clients) expect(client).not.toHaveBeenCalled();
});

it('accepts a public answer when the other family has no records', async () => {
  resolve6.mockRejectedValue(dnsError('ENODATA'));
  await expect(validateMonitorTarget(url)).resolves.toBe(url);
});

it.each([
  [['10.0.0.2'], []], [[publicV4, '127.0.0.1'], [publicV6]],
  [[publicV4], ['fd00::1']], [[publicV4], [publicV4]], [['malformed'], []],
])('rejects unsafe or unusable DNS records for either family', async (v4, v6) => {
  resolve4.mockResolvedValue(v4);
  resolve6.mockResolvedValue(v6);
  await expect(validateMonitorTarget(url)).rejects.toMatchObject({ code: 'MONITOR_TARGET_NOT_ALLOWED' });
});

it('distinguishes empty records, a nonexistent hostname and temporary failures', async () => {
  resolve4.mockResolvedValueOnce([]);
  resolve6.mockResolvedValueOnce([]);
  await expect(validateMonitorTarget(url)).rejects.toMatchObject({ code: 'INVALID_MONITOR_URL', statusCode: 400 });

  resolve4.mockRejectedValueOnce(dnsError('ENOTFOUND'));
  await expect(validateMonitorTarget(url)).rejects.toMatchObject({ code: 'INVALID_MONITOR_URL', statusCode: 400 });

  resolve6.mockRejectedValueOnce(dnsError('ESERVFAIL'));
  await expect(validateMonitorTarget(url)).rejects.toMatchObject({
    code: 'MONITOR_DNS_UNAVAILABLE', statusCode: 503,
    message: 'Destination resolution is temporarily unavailable. Try again later.',
  });
});

it('caps outstanding DNS work, cancels it at the deadline and admits later work', async () => {
  vi.useFakeTimers();
  vi.mocked(dns.Resolver).mockImplementation(function Resolver() {
    const pending = Promise.withResolvers();
    return {
      resolve4: () => pending.promise,
      resolve6: () => pending.promise,
      cancel() {
        cancel();
        pending.reject(dnsError('ECANCELLED'));
      },
    };
  });

  const checks = Array.from({ length: monitorPolicy.dns.maxConcurrent }, () => validateMonitorTarget(url));
  const expiredChecks = Promise.allSettled(checks);
  await expect(validateMonitorTarget(url)).rejects.toMatchObject({ code: 'MONITOR_DNS_UNAVAILABLE', statusCode: 503 });
  expect(dns.Resolver).toHaveBeenCalledTimes(monitorPolicy.dns.maxConcurrent);

  await vi.advanceTimersByTimeAsync(monitorPolicy.dns.deadlineMs - 1);
  expect(cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(cancel).toHaveBeenCalledTimes(monitorPolicy.dns.maxConcurrent);
  const expired = await expiredChecks;
  expect(expired.every((result) => result.status === 'rejected' && result.reason.code === 'MONITOR_DNS_UNAVAILABLE')).toBe(true);

  vi.mocked(dns.Resolver).mockImplementation(function Resolver() {
    return { resolve4, resolve6, cancel };
  });
  await expect(validateMonitorTarget(url)).resolves.toBe(url);
});
