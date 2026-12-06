import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { store } from '../src/app/store.js';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';
import MonitorDetails from '../src/pages/MonitorDetails.jsx';
import { getMonitorStats } from '../src/services/monitorService.js';

vi.mock('recharts', () => {
  const Graphic = () => null;
  return {
    CartesianGrid: Graphic, Line: Graphic, LineChart: Graphic, Tooltip: Graphic, XAxis: Graphic, YAxis: Graphic,
    ResponsiveContainer: ({ children }) => children,
  };
});

const id = 'aaaaaaaa-0000-4000-8000-000000000001';
const secondId = 'aaaaaaaa-0000-4000-8000-000000000002';
const monitorPath = '/monitors/' + id;
const statsPath = monitorPath + '/stats';
const detailsRoute = '/dashboard/monitors/';
const owner = { id: 'owner-a', fullName: 'Owner', email: 'owner@example.test', isEmailVerified: true };
const other = { ...owner, id: 'owner-b' };
const now = '2026-12-06T12:30:00.000Z';
const original = { id, name: 'Checkout API', targetUrl: 'https://example.com/ready', intervalSeconds: 300,
  isActive: true, createdAt: now, updatedAt: now };
const empty = { totalChecks: 0, upChecks: 0, downChecks: 0, unknownChecks: 0,
  uptimePercentage: null, averageResponseTimeMs: null, responseSampleCount: 0 };
const observations = {
  UP: [200, 0, null],
  DOWN: [503, 30, 'HTTP_STATUS_ERROR'],
  UNKNOWN: [null, null, 'DNS_UNAVAILABLE'],
  Pending: [null, null, null],
};
const originalAdapter = api.defaults.adapter;
let calls, cookieOwner, saved, handle, latest;

function fixture(range = '24h', outcome = latest, monitor = saved) {
  const [latestStatusCode, latestResponseTimeMs, latestFailureCode] = observations[outcome];
  const checked = outcome !== 'Pending';
  const measures = { ...empty, totalChecks: Number(checked), upChecks: Number(outcome === 'UP'),
    downChecks: Number(outcome === 'DOWN'), unknownChecks: Number(outcome === 'UNKNOWN'),
    uptimePercentage: outcome === 'UP' ? 100 : outcome === 'DOWN' ? 0 : null,
    averageResponseTimeMs: latestResponseTimeMs, responseSampleCount: Number(latestStatusCode !== null) };
  return {
    range, bucketInterval: range === '24h' ? '1h' : '1d', from: '2026-12-05T12:30:00.000Z', to: now,
    monitor: { id: monitor.id, name: monitor.name, isActive: monitor.isActive,
      latestOutcome: checked ? outcome : null, latestCheckAt: checked ? now : null,
      latestStatusCode, latestResponseTimeMs, latestFailureCode },
    summary: { ...measures, manualChecks: 0, scheduledChecks: measures.totalChecks },
    series: [
      { bucketStart: '2026-12-06T11:00:00.000Z', ...empty },
      { bucketStart: '2026-12-06T12:00:00.000Z', ...measures },
    ],
  };
}

function fail(config, status, code, message, headers = {}) {
  throw new AxiosError('Private diagnostics', 'ERR_BAD_RESPONSE', config, {}, {
    status, headers, data: { success: false, code, message },
  });
}

function check(attemptId, outcome, isHistorical = false) {
  const [statusCode, responseTimeMs, failureCode] = observations[outcome];
  return { check: { id: attemptId, monitorId: id, source: 'MANUAL', outcome,
    statusCode, responseTimeMs, failureCode, durationMs: 30, checkedAt: now, isHistorical } };
}

function open() {
  render(<Provider store={store}><MemoryRouter initialEntries={[detailsRoute + id]}>
    <Link to={detailsRoute + secondId}>Other monitor</Link>
    <Routes>
      <Route path={detailsRoute + ':monitorId'} element={<MonitorDetails />} />
      <Route path="/dashboard/monitors" element={<h1>Monitors list</h1>} />
    </Routes>
  </MemoryRouter></Provider>);
}
const button = (name) => screen.getByRole('button', { name });
const statistics = () => calls.filter(({ url }) => url.endsWith('/stats'));

beforeEach(() => {
  calls = [];
  saved = { ...original };
  latest = 'UP';
  cookieOwner = owner;
  store.dispatch(sessionAuthenticated(owner));
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_name, _options, work) => Promise.resolve().then(work),
  } });
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } },
  });
  api.defaults.adapter = async (config) => {
    const data = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    if (config.url !== '/auth/me') calls.push(config);
    const response = config.url === '/auth/me' ? { user: cookieOwner } :
      await (handle ? handle(config, data) : config.url.endsWith('/stats') ? fixture(config.params.range) : { monitor: saved });
    return { config, status: 200, headers: {}, data: { success: true, message: 'Completed.', data: response } };
  };
});

afterEach(() => {
  cleanup();
  handle = undefined;
  api.defaults.adapter = originalAdapter;
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('requests account-scoped GET statistics and rejects a different monitor, range or invalid observation', async () => {
  expect(await getMonitorStats(owner.id, id.toUpperCase(), '7d')).toEqual(fixture('7d'));
  expect(statistics()[0]).toMatchObject({ method: 'get', url: '/monitors/' + id.toUpperCase() + '/stats', params: { range: '7d' } });
  for (const value of [fixture('7d'), fixture('24h', 'UP', { ...saved, id: secondId }),
    { ...fixture(), monitor: { ...fixture().monitor, latestFailureCode: 'INTERNAL_CHECK_ERROR' } },
    { ...fixture(), monitor: { ...fixture('24h', 'Pending').monitor, latestResponseTimeMs: 0 } }]) {
    handle = () => value;
    await expect(getMonitorStats(owner.id, id, '24h')).rejects.toThrow();
  }
  await expect(getMonitorStats(owner.id, 'invalid', '24h')).rejects.toThrow('This monitor link is invalid.');
});

it.each(['UP', 'DOWN', 'UNKNOWN', 'Pending'])('shows a paused monitor with %s as its independent observation', async (outcome) => {
  saved.isActive = false;
  latest = outcome;
  open();
  expect(await screen.findByText(outcome, { exact: true })).toBeVisible();
  expect(screen.getByText('Paused', { exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Check Now' })).not.toBeInTheDocument();
  if (outcome === 'UP') {
    expect(screen.getAllByText('0 ms')).toHaveLength(2);
    fireEvent.click(await screen.findByText('View response time data', {}, { timeout: 5000 }));
    expect(within(screen.getByRole('table', { name: 'Response time buckets in UTC' })).getByText('—')).toBeVisible();
  }
  if (outcome === 'DOWN') expect(screen.getByText('The target returned an unsuccessful HTTP status.')).toBeVisible();
  if (outcome === 'UNKNOWN') {
    expect(screen.getByText('DNS was temporarily unavailable.')).toBeVisible();
    expect(screen.getAllByText('—').filter((element) => element.tagName === 'DD')).toHaveLength(4);
    expect(await screen.findByText('No observed uptime samples in this range.')).toBeVisible();
  }
  if (outcome === 'Pending') expect(screen.getByText('No checks were recorded in this range.')).toBeVisible();
});

it('discards obsolete range reads and refreshes statistics without reloading configuration', async () => {
  const pending = Promise.withResolvers();
  handle = ({ url, params }) => url === statsPath ? params.range === '24h' ? pending.promise : fixture(params.range) : { monitor: saved };
  open();
  const range = await screen.findByLabelText('Time range');
  await waitFor(() => expect(statistics()).toHaveLength(1));
  expect(button('Refresh statistics')).toBeDisabled();
  fireEvent.change(range, { target: { value: '7d' } });
  expect(statistics()[0].signal.aborted).toBe(true);
  pending.resolve(fixture('24h', 'DOWN'));
  await screen.findByText('UP', { exact: true });
  fireEvent.change(range, { target: { value: '30d' } });
  await screen.findByText('UP', { exact: true });
  fireEvent.click(button('Refresh statistics'));
  await waitFor(() => expect(statistics().map(({ params }) => params.range)).toEqual(['24h', '7d', '30d', '30d']));
  expect(calls.filter(({ url }) => url === monitorPath)).toHaveLength(1);
});

it('runs one manual check and preserves its result when the subsequent statistics refresh fails', async () => {
  let attempt;
  handle = (config, data) => {
    if (config.method === 'post') {
      attempt = data.attemptId;
      return check(attempt, 'DOWN');
    }
    if (config.url === statsPath) {
      if (attempt) fail(config, 503, 'SERVICE_UNAVAILABLE', 'Statistics unavailable.');
      return fixture();
    }
    return { monitor: saved };
  };
  open();
  await screen.findByText('UP', { exact: true });
  fireEvent.click(button('Check Now'));
  expect(await screen.findByRole('heading', { name: 'Manual check result' })).toBeVisible();
  await screen.findByRole('button', { name: 'Retry statistics' });
  expect(screen.getByText('The target returned an unsuccessful HTTP status.')).toBeVisible();
  expect(button('Edit')).toBeEnabled();
  fireEvent.click(button('Retry statistics'));
  await screen.findByRole('button', { name: 'Retry statistics' });
  expect(calls.filter(({ method }) => method === 'post')).toHaveLength(1);
  expect(statistics()).toHaveLength(3);
});

it('refreshes once after explicit historical-attempt reconciliation without presenting it as current', async () => {
  let attempt;
  handle = (config, data) => {
    if (config.method === 'post') {
      attempt = data.attemptId;
      fail(config, 500, 'INTERNAL_ERROR', 'Unavailable.');
    }
    if (config.url.includes('/checks/')) {
      expect(config.url).toBe(monitorPath + '/checks/' + attempt);
      return check(attempt, 'UNKNOWN', true);
    }
    return config.url === statsPath ? fixture(config.params.range) : { monitor: saved };
  };
  open();
  await screen.findByText('UP', { exact: true });
  fireEvent.click(button('Check Now'));
  const reconcile = await screen.findByRole('button', { name: 'Check result' });
  expect(statistics()).toHaveLength(1);
  fireEvent.click(reconcile);
  expect(await screen.findByText('This check was for a previous target revision.')).toBeVisible();
  await waitFor(() => expect(statistics()).toHaveLength(2));
  expect(await screen.findByText('UP', { exact: true })).toBeVisible();
  expect(calls.filter(({ method }) => method === 'post')).toHaveLength(1);
});

it('refreshes both snapshots after target edit, pause and resume, and leaves after permanent deletion', async () => {
  handle = (config, data) => {
    if (config.method === 'patch') {
      saved = { ...saved, ...data };
      if (data.targetUrl) latest = 'Pending';
    }
    if (config.method === 'delete') return undefined;
    return config.url === statsPath ? fixture(config.params.range) : { monitor: saved };
  };
  open();
  await screen.findByText('UP', { exact: true });
  fireEvent.change(screen.getByLabelText('Time range'), { target: { value: '7d' } });
  await screen.findByText('UP', { exact: true });
  fireEvent.click(button('Edit'));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/Target URL/), { target: { value: 'https://example.com/new' } });
  fireEvent.click(dialog.getByRole('button', { name: /Save/ }));
  expect(await screen.findByText('https://example.com/new')).toBeVisible();
  expect(await screen.findByText('Pending', { exact: true })).toBeVisible();
  expect(screen.queryByText('UP', { exact: true })).not.toBeInTheDocument();
  fireEvent.click(button('Pause'));
  expect(await screen.findByRole('button', { name: 'Resume' })).toBeVisible();
  fireEvent.click(button('Resume'));
  expect(await screen.findByRole('button', { name: 'Pause' })).toBeVisible();
  await waitFor(() => expect(statistics().map(({ params }) => params.range)).toEqual(['24h', '7d', '7d', '7d', '7d']));
  fireEvent.click(button('Delete'));
  expect(screen.getByText(/permanently deletes its saved check history/)).toBeVisible();
  fireEvent.click(button('Delete permanently'));
  expect(await screen.findByRole('heading', { name: 'Monitors list' })).toBeVisible();
});

it('refreshes configuration after a statistics 404 and hides controls if ownership is lost', async () => {
  let lost = false;
  handle = (config) => {
    if (lost) fail(config, 404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
    return config.url === statsPath ? fixture(config.params.range) : { monitor: saved };
  };
  open();
  await screen.findByText('UP', { exact: true });
  lost = true;
  fireEvent.click(button('Refresh statistics'));
  expect(await screen.findByRole('button', { name: 'Retry loading monitor' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  expect(statistics()).toHaveLength(2);
});

it('suppresses inconsistent snapshots until both are deliberately refreshed', async () => {
  const changed = { ...saved, name: 'Renamed elsewhere', isActive: false };
  handle = (config) => config.url === statsPath
    ? fixture(config.params.range, 'UP', changed)
    : { monitor: calls.filter(({ url }) => url === monitorPath).length === 1 ? saved : changed };
  open();
  expect(await screen.findByText(/configuration and statistics disagree/)).toBeVisible();
  expect(screen.queryByText('UP', { exact: true })).not.toBeInTheDocument();
  expect(button('Edit')).toBeEnabled();
  fireEvent.click(button('Refresh statistics'));
  expect(await screen.findByRole('heading', { name: changed.name })).toBeVisible();
  expect(await screen.findByText('UP', { exact: true })).toBeVisible();
  expect(button('Resume')).toBeEnabled();
});

it('keeps the deadline through configuration reloads and defers a mutation refresh without polling', async () => {
  handle = (config, data) => {
    if (config.method === 'patch') saved = { ...saved, ...data };
    if (config.url === statsPath) {
      if (statistics().length === 1) fail(config, 429, 'RATE_LIMITED', 'Too many statistics requests.', { 'retry-after': '2' });
      return fixture();
    }
    return { monitor: saved };
  };
  open();
  await screen.findByText('Too many statistics requests.');
  expect(screen.getByLabelText('Time range')).toBeDisabled();
  expect(button('Retry statistics')).toBeDisabled();
  fireEvent.click(button('Pause'));
  await screen.findByRole('button', { name: 'Resume' });
  expect(button('Retry statistics')).toBeDisabled();
  expect(statistics()).toHaveLength(1);
  expect(await screen.findByText('UP', { exact: true }, { timeout: 3500 })).toBeVisible();
  expect(statistics()).toHaveLength(2);
});

it('discards reads across monitor navigation and account changes', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const secondMonitor = { ...saved, id: secondId, name: 'Owner-only worker' };
  handle = (config) => {
    if (cookieOwner === other) fail(config, 404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
    if (config.url === statsPath) return first.promise;
    if (config.url.endsWith('/stats')) return second.promise;
    return { monitor: config.url === monitorPath ? saved : secondMonitor };
  };
  open();
  await screen.findByRole('heading', { name: original.name });
  await waitFor(() => expect(statistics()).toHaveLength(1));
  fireEvent.click(screen.getByRole('link', { name: 'Other monitor' }));
  expect(statistics()[0].signal.aborted).toBe(true);
  await screen.findByRole('heading', { name: secondMonitor.name });
  await waitFor(() => expect(statistics()).toHaveLength(2));
  cookieOwner = other;
  act(() => store.dispatch(sessionAuthenticated(other)));
  expect(statistics()[1].signal.aborted).toBe(true);
  first.resolve(fixture());
  second.resolve(fixture('24h', 'UP', secondMonitor));
  await screen.findByRole('button', { name: 'Retry loading monitor' });
  expect(screen.queryByRole('heading', { name: secondMonitor.name })).not.toBeInTheDocument();
  expect(screen.queryByText('UP', { exact: true })).not.toBeInTheDocument();
});
