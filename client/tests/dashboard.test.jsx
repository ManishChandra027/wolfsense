import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { store } from '../src/app/store.js';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';
import Dashboard from '../src/pages/Dashboard.jsx';
import { dashboardStatsFor } from '../src/validations/monitorStats.validation.js';

// The chart layout needs real element sizing. The browser suite renders the SVGs.
vi.mock('recharts', () => {
  const Graphic = () => null;
  return {
    CartesianGrid: Graphic, Line: Graphic, LineChart: Graphic, Tooltip: Graphic, XAxis: Graphic, YAxis: Graphic,
    ResponsiveContainer: ({ children }) => children,
  };
});

const owner = { id: 'owner-a', fullName: 'First Owner', email: 'first@example.test', isEmailVerified: true };
const other = { ...owner, id: 'owner-b', fullName: 'Second Owner' };
const id = '00000000-0000-4000-8000-000000000001';
const end = '2026-12-06T12:30:00.000000Z';
const empty = { totalChecks: 0, upChecks: 0, downChecks: 0, unknownChecks: 0,
  uptimePercentage: null, averageResponseTimeMs: null, responseSampleCount: 0 };
const sample = { ...empty, totalChecks: 35, upChecks: 27, downChecks: 8,
  uptimePercentage: 77.14, averageResponseTimeMs: 0, responseSampleCount: 27 };
const ranges = { '24h': 25, '7d': 8, '30d': 31 };
const adapter = api.defaults.adapter;
let requests, handle, cookieOwner;

function fixture(range = '24h', { hasMonitors = true, hasSamples = true } = {}) {
  const value = hasSamples && hasMonitors ? sample : empty;
  const active = Number(hasMonitors);
  return {
    range, from: '2026-11-06T12:30:00.000000Z', to: end, bucketInterval: range === '24h' ? '1h' : '1d',
    summary: { ...value, totalMonitors: active * 2, activeMonitors: active, pausedMonitors: active,
      upMonitors: hasSamples ? active : 0, downMonitors: 0, unknownMonitors: 0, pendingMonitors: hasSamples ? 0 : active,
      manualChecks: 0, scheduledChecks: value.totalChecks },
    monitors: hasMonitors ? [
      { id, name: 'Checkout API', isActive: true, latestOutcome: hasSamples ? 'UP' : null, latestCheckAt: hasSamples ? end : null,
        uptimePercentage: value.uptimePercentage, averageResponseTimeMs: value.averageResponseTimeMs, totalChecks: value.totalChecks },
      { id: '00000000-0000-4000-8000-000000000002', name: 'Archived API', isActive: false, latestOutcome: null,
        latestCheckAt: null, uptimePercentage: null, averageResponseTimeMs: null, totalChecks: 0 },
    ] : [],
    series: Array.from({ length: ranges[range] }, (_, index) => ({
      ...(index === 1 ? value : empty),
      bucketStart: new Date(Date.UTC(2026, 10, 5) + index * (range === '24h' ? 1 : 24) * 3_600_000).toISOString(),
    })),
  };
}

function open() {
  render(<Provider store={store}><MemoryRouter><Dashboard /></MemoryRouter></Provider>);
}

beforeEach(() => {
  requests = [];
  cookieOwner = owner;
  handle = (config) => fixture(config.params.range);
  store.dispatch(sessionAuthenticated(owner));
  Object.defineProperty(navigator, 'locks', {
    configurable: true, value: { request: (_name, _options, work) => Promise.resolve().then(work) },
  });
  api.defaults.adapter = async (config) => {
    if (config.url !== '/auth/me') requests.push(config);
    const data = config.url === '/auth/me' ? { user: cookieOwner } : await handle(config);
    return { status: 200, data: { success: true, message: 'Retrieved.', data }, headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'locks');
  api.defaults.adapter = adapter;
});

it.each(Object.keys(ranges))('validates the upper bucket bound for %s and rejects malformed metrics', (range) => {
  const value = fixture(range);
  expect(dashboardStatsFor(range).parse(value).series).toHaveLength(ranges[range]);
  expect(dashboardStatsFor(range).safeParse({ ...value, range: range === '24h' ? '7d' : '24h' }).success).toBe(false);
  expect(dashboardStatsFor(range).safeParse({ ...value, summary: { ...value.summary, uptimePercentage: 101 } }).success).toBe(false);
  expect(dashboardStatsFor(range).safeParse({ ...value, series: [...value.series, value.series.at(-1)] }).success).toBe(false);
});

it('renders backend uptime, a zero response, paused status, snapshot, monitor links and missing chart samples', async () => {
  open();
  const summary = await screen.findByText('Observed uptime', { selector: 'dt' });
  expect(within(summary.parentElement).getByText('77.14%')).toBeVisible();
  expect(screen.getAllByText('0 ms').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByRole('link', { name: 'Checkout API' })).toHaveAttribute('href', '/dashboard/monitors/' + id);
  const monitorTable = within(screen.getByRole('table', { name: 'Monitor summaries' }));
  expect(monitorTable.getByRole('columnheader', { name: 'Configuration' })).toBeInTheDocument();
  expect(monitorTable.getByRole('columnheader', { name: 'Latest result' })).toBeInTheDocument();
  expect(screen.getAllByText('Paused').length).toBeGreaterThanOrEqual(1);
  fireEvent.click(await screen.findByText('View response time data', {}, { timeout: 5000 }));
  const chartTable = screen.getByRole('table', { name: 'Response time buckets in UTC' });
  expect(within(chartTable).getAllByText('—')).toHaveLength(24);
  expect(within(chartTable).getByText('0 ms')).toBeVisible();
  expect(requests.map(({ url, params }) => [url, params.range])).toEqual([['/monitors/stats', '24h']]);
});

it('aborts an obsolete range read, refreshes only the current range, and rejects a stale result', async () => {
  const first = Promise.withResolvers();
  handle = ({ params }) => params.range === '24h' ? first.promise : fixture(params.range);
  open();
  expect(await screen.findByText('Loading monitoring statistics')).toBeVisible();
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Time range'), { target: { value: '7d' } });
  expect(requests[0].signal.aborted).toBe(true);
  first.resolve(fixture('24h', { hasMonitors: false }));
  await screen.findByRole('link', { name: 'Checkout API' });
  expect(screen.queryByText('No monitors yet')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(requests.map((entry) => entry.params.range)).toEqual(['24h', '7d', '7d']));
});

it('clears the previous account and requests an empty dashboard for the new account', async () => {
  open();
  await screen.findByRole('link', { name: 'Checkout API' });
  cookieOwner = other;
  handle = () => fixture('24h', { hasMonitors: false });
  act(() => { store.dispatch(sessionAuthenticated(other)); });
  expect(screen.queryByRole('link', { name: 'Checkout API' })).not.toBeInTheDocument();
  expect(await screen.findByText('No monitors yet')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open Monitors' })).toHaveAttribute('href', '/dashboard/monitors');
});

it('keeps real monitor counts when the window has no observations', async () => {
  handle = () => fixture('24h', { hasSamples: false });
  open();
  expect(await screen.findByText(/Statistics become available/)).toBeVisible();
  expect(screen.getAllByText('Pending').length).toBe(2);
  expect(await screen.findByText('No observed uptime samples in this range.')).toBeVisible();
  expect(screen.queryByText('0 ms')).not.toBeInTheDocument();
});

it('shows a validated rate limit and blocks retry and range controls until the cooldown ends', async () => {
  handle = (config) => {
    throw new AxiosError('private error', 'ERR_BAD_RESPONSE', config, {}, {
      status: 429, headers: { 'retry-after': '1' }, data: { success: false, code: 'RATE_LIMITED', message: 'Too many statistics requests.' },
    });
  };
  open();
  expect(await screen.findByText('Too many statistics requests.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
  expect(screen.getByLabelText('Time range')).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled(), { timeout: 2500 });
  expect(requests).toHaveLength(1);
});

it('rejects a malformed success response without displaying metrics', async () => {
  handle = () => ({ ...fixture(), monitors: null });
  open();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  expect(screen.queryByText('Total monitors', { selector: 'dt' })).not.toBeInTheDocument();
});
