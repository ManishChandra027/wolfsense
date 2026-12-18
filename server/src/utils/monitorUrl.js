import dns from 'node:dns/promises';
import { addAbortListener } from 'node:events';
import { BlockList, isIP } from 'node:net';
import { monitorPolicy } from '../config/monitor.js';
import { ApiError } from './ApiError.js';

// Deny IANA special-purpose blocks, multicast, and reserved IPv4 space.
// The policy also excludes globally reachable exceptions inside special-purpose ranges.
const nonPublicIpv4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) nonPublicIpv4.addSubnet(network, prefix);

// IANA global unicast allocations to RIRs. Space reserved for future allocations,
// including most of 2000::/3, and the transition allocations stay excluded.
const allocatedIpv6 = new BlockList();
for (const [network, prefix] of [
  ['2001:200::', 23], ['2001:400::', 23], ['2001:600::', 23], ['2001:800::', 22],
  ['2001:c00::', 23], ['2001:e00::', 23], ['2001:1200::', 23], ['2001:1400::', 22],
  ['2001:1800::', 23], ['2001:1a00::', 23], ['2001:1c00::', 22], ['2001:2000::', 19],
  ['2001:4000::', 23], ['2001:4200::', 23], ['2001:4400::', 23], ['2001:4600::', 23],
  ['2001:4800::', 23], ['2001:4a00::', 23], ['2001:4c00::', 23], ['2001:5000::', 20],
  ['2001:8000::', 19], ['2001:a000::', 20], ['2001:b000::', 20], ['2003::', 18],
  ['2400::', 11], ['2600::', 12], ['2610::', 23], ['2620::', 23], ['2630::', 12],
  ['2800::', 12], ['2a00::', 11], ['2c00::', 12],
]) allocatedIpv6.addSubnet(network, prefix, 'ipv6');

// Special-purpose ranges contained in those allocations.
const specialIpv6 = new BlockList();
specialIpv6.addSubnet('2001:db8::', 32, 'ipv6');
specialIpv6.addSubnet('2620:4f:8000::', 48, 'ipv6');

const localSuffixes = new Set(['alt', 'arpa', 'corp', 'example', 'home', 'internal', 'invalid', 'lan',
  'local', 'localdomain', 'localhost', 'onion', 'test']);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
let activeResolutions = 0;

function invalidUrl(message = 'Provide an absolute HTTP or HTTPS URL on its default port without credentials or a fragment.') {
  return new ApiError(400, message, 'INVALID_MONITOR_URL');
}

function prohibitedTarget() {
  return new ApiError(400, 'The monitor target must resolve to public addresses.', 'MONITOR_TARGET_NOT_ALLOWED');
}

function dnsUnavailable() {
  return new ApiError(503, 'Destination resolution is temporarily unavailable. Try again later.', 'MONITOR_DNS_UNAVAILABLE');
}

export function isMonitorUrlInput(value) {
  return typeof value === 'string' && value.length <= monitorPolicy.maxUrlLength &&
    value.isWellFormed() && !/[\p{Cc}\p{Cf}]/u.test(value) && value.trim().length > 0;
}

export function isPublicMonitorAddress(address) {
  const family = isIP(address);
  if (family === 4) return !nonPublicIpv4.check(address);
  return family === 6 && !address.includes('%') && allocatedIpv6.check(address, 'ipv6') &&
    !specialIpv6.check(address, 'ipv6');
}

export function parseMonitorUrl(value) {
  if (!isMonitorUrlInput(value)) throw invalidUrl();
  const input = value.trim();
  // Require an explicit authority before WHATWG parsing, which tolerates extra slashes.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(input)?.[1];
  if (!authority || /[@%\s]/u.test(authority) || authority.endsWith(':') ||
      input.includes('\\') || input.includes('#')) throw invalidUrl();

  const url = URL.parse(input);
  const port = url && monitorPolicy.ports[url.protocol];
  if (!url?.hostname || !port || (url.port && url.port !== port) || url.username || url.password) {
    throw invalidUrl();
  }

  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  const hostname = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  const family = isIP(hostname);
  if (family) {
    if (!isPublicMonitorAddress(hostname)) throw prohibitedTarget();
  } else {
    const labels = hostname.split('.');
    if (labels.length < 2 || localSuffixes.has(labels.at(-1))) throw prohibitedTarget();
    if (hostname.length > 253 || !labels.every((label) => dnsLabel.test(label))) throw invalidUrl();
  }
  if (url.href.length > monitorPolicy.maxUrlLength) throw invalidUrl('The canonical monitor URL is too long.');
  return url;
}

async function resolveMonitorHostname(hostname, signal) {
  signal?.throwIfAborted();
  const { deadlineMs, maxConcurrent } = monitorPolicy.dns;
  if (activeResolutions >= maxConcurrent) throw dnsUnavailable();
  // Leave time for a lost DNS query to be retried within the same overall deadline.
  const resolver = new dns.Resolver({ timeout: Math.floor(deadlineMs / 2), tries: 2 });
  activeResolutions += 1;
  let timeout;
  let abortListener;
  // Resolve the absolute DNS name to avoid local search suffixes.
  const name = `${hostname}.`;
  const results = Promise.allSettled([
    Promise.resolve().then(() => { signal?.throwIfAborted(); return resolver.resolve4(name); }),
    Promise.resolve().then(() => { signal?.throwIfAborted(); return resolver.resolve6(name); }),
  ]).finally(() => { activeResolutions -= 1; });
  const deadline = new Promise((_, reject) => {
    function stop(error) {
      reject(error);
      // Native settlement, even if cancellation fails, owns the DNS slot.
      try { resolver.cancel(); } catch { /* The outstanding queries still own their slot. */ }
    }
    timeout = setTimeout(() => stop(dnsUnavailable()), deadlineMs);
    if (signal) abortListener = addAbortListener(signal, () => stop(signal.reason));
  });

  try {
    const answers = await Promise.race([results, deadline]);
    const candidates = [];
    let nonexistent = false;
    for (const [index, answer] of answers.entries()) {
      if (answer.status === 'rejected') {
        const code = answer.reason?.code;
        if (code === 'ENOTFOUND') nonexistent = true;
        else if (code !== 'ENODATA') throw dnsUnavailable();
        continue;
      }
      const family = index === 0 ? 4 : 6;
      if (!Array.isArray(answer.value) ||
          answer.value.some((address) => isIP(address) !== family || !isPublicMonitorAddress(address))) {
        throw prohibitedTarget();
      }
      for (const address of answer.value) candidates.push({ address, family });
    }
    if (nonexistent || candidates.length === 0) throw invalidUrl('The monitor hostname could not be resolved.');
    return candidates;
  } finally {
    clearTimeout(timeout);
    abortListener?.[Symbol.dispose]();
  }
}

export async function resolveMonitorAddresses(url, signal) {
  signal?.throwIfAborted();
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(hostname);
  if (!family) return resolveMonitorHostname(hostname, signal);
  if (!isPublicMonitorAddress(hostname)) throw prohibitedTarget();
  return [{ address: hostname, family }];
}

export async function validateMonitorTarget(value) {
  const url = parseMonitorUrl(value);
  await resolveMonitorAddresses(url);
  return url.href;
}
