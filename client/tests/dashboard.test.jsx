import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { store } from '../src/app/store.js';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';
import { formatLocalDateTime } from '../src/lib/dateTime.js';
import PerformanceCharts from '../src/components/charts/PerformanceCharts.jsx';
import Dashboard from '../src/pages/Dashboard.jsx';
import { dashboardStatsFor } from '../src/validations/monitorStats.validation.js';

// The chart layout needs real element sizing. The browser suite renders the SVGs.
vi.mock('recharts', () => {
  const Graphic = () => null;
  return {
    CartesianGrid: Graphic, Line: Graphic, LineChart: () => <svg role="img" />, Tooltip: Graphic, XAxis: Graphic, YAxis: Graphic,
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
const ranges = { '1h': 61, '24h': 97, '7d': 169, '30d': 121 };
const adapter = api.defaults.adapter;
let requests, handle, cookieOwner;

function fixture(range = '24h', { hasMonitors = true, hasSamples = true } = {}) {
  const value = hasSamples && hasMonitors ? sample : empty;
  const active = Number(hasMonitors);
  return {
    range, from: '2026-11-06T12:30:00.000000Z', to: end, bucketInterval: { '1h': '1m', '24h': '15m', '7d': '1h', '30d': '6h' }[range],
    summary: { ...value, totalMonitors: active * 2, activeMonitors: active, pausedMonitors: active,
      upMonitors: hasSamples ? active : 0, downMonitors: 0, unknownMonitors: 0, pendingMonitors: hasSamples ? 0 : active,
      manualChecks: 0, scheduledChecks: value.totalChecks },
    monitors: hasMonitors ? [
      { id, name: 'Checkout API', isActive: true, latestOutcome: hasSamples ? 'UP' : null, latestCheckAt: hasSamples ? end : null,
        endpoint: 'api.example.com/health', recentChecks: hasSamples ? [
          { checkedAt: '2026-12-06T12:29:00Z', source: 'SCHEDULED', outcome: 'DOWN', statusCode: 503,
            responseTimeMs: 32, failureCode: 'HTTP_STATUS_ERROR' },
          { checkedAt: end, source: 'MANUAL', outcome: 'UP', statusCode: 200, responseTimeMs: 0, failureCode: null },
        ] : [],
        ...value },
      { id: '00000000-0000-4000-8000-000000000002', name: 'Archived API', isActive: false, latestOutcome: null,
        endpoint: 'archived.example.com/', recentChecks: [],
        latestCheckAt: null, ...empty },
    ] : [],
    series: Array.from({ length: ranges[range] }, (_, index) => ({
      ...(index === 1 ? value : empty),
      bucketStart: new Date(Date.UTC(2026, 10, 5) + index * { '1h': 1, '24h': 15, '7d': 60, '30d': 360 }[range] * 60_000).toISOString(),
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
    return { status: 200, data: { success: true, message: 'Retrieved.', data }, headers: { 'X-WolfSense-Account': cookieOwner.id }, config };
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
  const summary = within(await screen.findByLabelText('Monitoring summary')).getByText('Observed uptime');
  expect(within(summary.parentElement).getByText('77.14%')).toBeVisible();
  expect(screen.getAllByText('0 ms').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByRole('link', { name: 'Checkout API' })).toHaveAttribute('href', '/dashboard/monitors/' + id);
  expect(screen.queryByRole('table', { name: 'Monitor summaries' })).not.toBeInTheDocument();
  const cards = within(screen.getByRole('region', { name: 'Monitor overview' }));
  expect(cards.getByRole('heading', { level: 2 })).toHaveTextContent('Monitor overview');
  expect(cards.queryByText(/oldest first/i)).not.toBeInTheDocument();
  expect(cards.getByText(formatLocalDateTime(end), { selector: 'time' })).toHaveAttribute('dateTime', end);
  const totals = cards.getAllByText('Total checks');
  expect(totals[0]).toHaveTextContent('Total checks 35');
  expect(totals[1]).toHaveTextContent('Total checks 0');
  expect(cards.getByText('Paused')).toBeVisible();
  fireEvent.click(await screen.findByText('View response time data', {}, { timeout: 5000 }));
  const chartTable = screen.getByRole('table', { name: 'Response time buckets in local time' });
  expect(within(chartTable).queryByText('—')).toBeNull();
  expect(within(chartTable).getByText('0 ms')).toBeVisible();
  expect(requests.map(({ url, params }) => [url, params.range])).toEqual([['/monitors/stats', '24h']]);
});

it('shows actual pings oldest first and exposes check details on hover, focus and tap', async () => {
  open();
  const cards = within(await screen.findByRole('region', { name: 'Monitor overview' }));
  expect(cards.getByText('api.example.com/health')).toBeVisible();
  expect(cards.getByText('Paused')).toBeVisible();
  expect(cards.getByText('27 up · 8 down')).toBeVisible();
  expect(cards.getByText('No checks in this range.')).toBeVisible();
  const buttons = cards.getAllByRole('button');
  expect(buttons).toHaveLength(2);
  fireEvent.mouseEnter(buttons[0]);
  expect(cards.getByRole('tooltip')).toHaveTextContent('Scheduled · HTTP 503 · 32 ms');
  expect(cards.getByRole('tooltip')).toHaveTextContent('unsuccessful HTTP status');
  fireEvent.keyDown(buttons[0], { key: 'Escape' });
  expect(cards.queryByRole('tooltip')).toBeNull();
  fireEvent.focus(buttons[1]);
  expect(cards.getByRole('tooltip')).toHaveTextContent('Manual · HTTP 200 · 0 ms');
  fireEvent.click(buttons[0]);
  expect(cards.getByRole('tooltip')).toHaveTextContent('DOWN');
  expect(requests).toHaveLength(1);
});

it('replaces totals, latest results and bars together across empty and populated ranges', async () => {
  handle = ({ params }) => fixture(params.range, { hasSamples: params.range !== '1h' });
  open();
  await screen.findByText('27 up · 8 down');
  fireEvent.change(screen.getByLabelText('Time range'), { target: { value: '1h' } });
  const cards = within(await screen.findByRole('region', { name: 'Monitor overview' }));
  expect(cards.getAllByText('No checks in this range.')).toHaveLength(2);
  expect(cards.queryByRole('list')).toBeNull();
  expect(cards.getAllByText('Pending')).toHaveLength(2);
  expect(cards.getAllByText('Total checks')[0]).toHaveTextContent('Total checks 0');
  expect(cards.queryByText('27 up · 8 down')).toBeNull();
  fireEvent.change(screen.getByLabelText('Time range'), { target: { value: '7d' } });
  expect(await screen.findByText('27 up · 8 down')).toBeVisible();
  expect(screen.getByRole('list', { name: 'Checkout API recent checks' })).toBeVisible();
  expect(requests.map(({ params }) => params.range)).toEqual(['24h', '1h', '7d']);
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

it.each([{}, { 'X-WolfSense-Account': other.id }])('rejects missing or mismatched account confirmation %j', async (headers) => {
  api.defaults.adapter = async (config) => ({ status: 200, config, headers,
    data: { success: true, message: 'Retrieved.', data: fixture() } });
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm the account');
  expect(screen.queryByText('Checkout API')).toBeNull();
});

it('counts authenticated requests for a dashboard snapshot', async () => {
  const spy = vi.fn(api.defaults.adapter);
  api.defaults.adapter = spy;
  open();
  await screen.findByRole('link', { name: 'Checkout API' });
  expect(spy.mock.calls.map(([config]) => config.url)).toEqual(['/monitors/stats']);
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
  expect(screen.getAllByText('Pending')).toHaveLength(2);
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

it('keeps the snapshot on a failed poll, skips overlapping ticks and clears the warning on recovery', async () => {
  vi.useFakeTimers();
  try {
    await act(async () => open());
    const slow = Promise.withResolvers();
    handle = () => slow.promise;
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(requests).toHaveLength(2);
    await act(async () => slow.reject(new AxiosError('offline', 'ERR_NETWORK')));
    expect(screen.getByText(/Refresh failed/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Checkout API' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    handle = () => fixture('24h', { hasMonitors: false });
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(requests).toHaveLength(3);
    expect(screen.queryByText(/Refresh failed/)).toBeNull();
    expect(screen.getByText('No monitors yet')).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it('accepts new failure identifiers and presents the backend outcome without exposing the code', async () => {
  const data = fixture();
  const check = data.monitors[0].recentChecks[0];
  Object.assign(check, { outcome: 'UNKNOWN', failureCode: 'PROBE_INTERRUPTED' });
  handle = () => data;
  open();
  fireEvent.focus(await screen.findByRole('button', { name: /UNKNOWN at/ }));
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip).toHaveTextContent('UNKNOWN');
  expect(tooltip).toHaveTextContent('No additional details are available');
  expect(tooltip).not.toHaveTextContent('PROBE_INTERRUPTED');
  expect(screen.getByRole('link', { name: 'Checkout API' })).toBeVisible();
});

it('accepts unavailable aggregate metrics and rejects malformed fields and unsupported UI values', () => {
  const schema = dashboardStatsFor('24h');
  const data = fixture();
  data.summary.uptimePercentage = null;
  data.series[1].averageResponseTimeMs = null;
  expect(schema.safeParse(data).success).toBe(true);
  const card = data.monitors[0];
  const check = card.recentChecks[0];
  for (const invalid of [{ failureCode: 12 }, { failureCode: '<private>' }, { failureCode: '' },
    { source: 'OTHER' }, { outcome: 'OTHER' }, { statusCode: '503' }, { checkedAt: undefined }]) {
    const monitors = [{ ...card, recentChecks: [{ ...check, ...invalid }] }];
    expect(schema.safeParse({ ...data, monitors }).success).toBe(false);
  }
  expect(schema.safeParse({ ...data, monitors: [{ ...card, upChecks: undefined }] }).success).toBe(false);
});

it('rejects a malformed success response without displaying metrics', async () => {
  handle = () => ({ ...fixture(), monitors: null });
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid monitoring data');
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  expect(screen.queryByText('Total monitors', { selector: 'dt' })).not.toBeInTheDocument();
});

it('hides empty intervals and pages through measured intervals newest first', () => {
  const series = Array.from({ length: 7 }, (_, i) => ({
    ...sample, bucketStart: new Date(Date.UTC(2026, 0, 1, i)).toISOString(), averageResponseTimeMs: i,
  }));
  const { rerender } = render(<PerformanceCharts series={[{ ...empty, bucketStart: end }]} interval="1h" />);
  expect(screen.queryByText(/View .* data/)).toBeNull();
  rerender(<PerformanceCharts series={series} interval="1h" />);
  fireEvent.click(screen.getByText('View response time data'));
  const response = within(screen.getByRole('figure', { name: /Response time over time/ }));
  expect(response.queryByRole('img')).toBeNull();
  expect(within(screen.getByRole('figure', { name: /Observed uptime over time/ })).getByRole('img')).toBeVisible();
  const table = within(screen.getByRole('table'));
  expect(table.getAllByRole('row')).toHaveLength(6);
  expect(table.getAllByRole('cell')[1]).toHaveTextContent('6 ms');
  fireEvent.click(screen.getByText('Older'));
  expect(table.getAllByRole('row')).toHaveLength(3);
  expect(table.getByText('0 ms')).toBeVisible();
  fireEvent.click(screen.getByText('Newer'));
  expect(table.getByText('6 ms')).toBeVisible();
  fireEvent.click(screen.getByText('View observed uptime data'));
  expect(screen.getAllByRole('table')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'View response time chart' }));
  expect(response.getByRole('img')).toBeVisible();
  expect(screen.getAllByText('27 UP · 8 DOWN · 0 UNKNOWN')[0]).toBeVisible();
});
