import { expect, it } from 'vitest';
import { createDateFormatters, formatLocalDateTime, timeZone } from '../src/lib/dateTime.js';

it('defaults to the browser timezone', () => {
  expect(timeZone).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(formatLocalDateTime(0)).toBe(formatLocalDateTime('1970-01-01T00:00:00Z'));
});

it('converts UTC timestamps and chart ticks across midnight with a fractional offset', () => {
  const local = createDateFormatters('en-GB', 'Asia/Kathmandu');
  const value = '2026-12-31T19:30:42.123456Z';
  expect(local.formatLocalWithSeconds(value)).toMatch(/1 Jan 2027.*01:15:42$/);
  expect(local.formatLocalTime(Date.parse(value))).toBe('01:15');
  expect(local.formatTick(value, '1m')).toBe('01:15');
  expect(local.formatTick(value, '15m')).toBe('01:15');
  expect(local.formatTick(value, '1h')).toBe('1 Jan');
});

it('shows repeated local hours without an offset when daylight saving ends', () => {
  const local = createDateFormatters('en-GB', 'America/New_York');
  expect(local.formatLocalDateTime('2026-11-01T05:30:00Z')).toMatch(/01:30$/);
  expect(local.formatLocalDateTime('2026-11-01T06:30:00Z')).toMatch(/01:30$/);
  expect(local.formatTick('2026-01-01T00:00:00Z', '6h')).toBe('31 Dec');
});

it.each([null, undefined, '', 'invalid', NaN, Infinity, new Date(NaN)])('handles invalid timestamp %s', (value) => {
  const local = createDateFormatters();
  expect(local.formatLocalDateTime(value)).toBe('—');
  expect(local.formatLocalTime(value)).toBe('—');
  expect(local.formatLocalWithSeconds(value)).toBe('—');
  expect(local.formatTick(value, '1h')).toBe('—');
});
