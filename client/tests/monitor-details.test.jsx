import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { store } from '../src/app/store.js';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';
import MonitorDetails from '../src/pages/MonitorDetails.jsx';
import { getMonitorStats, listMonitorChecks } from '../src/services/monitorService.js';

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
const historyPath = monitorPath + '/checks';
const detailsRoute = '/dashboard/monitors/';
const owner = { id: 'owner-a', fullName: 'Owner', email: 'owner@example.test', isEmailVerified: true };
const other = { ...owner, id: 'owner-b' };
const now = '2026-12-06T12:30:00.000Z';
const original = { id, name: 'Checkout API', targetUrl: 'https://example.com/ready', intervalSeconds: 300, targetRevision: 1,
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
let calls, cookieOwner, saved, handle, handleHistory, latest;

function isHistory({ method, url }) {
  return method === 'get' && url.endsWith('/checks');
}

function historyPage(range = '24h', checks = [], nextCursor = null) {
  return { range, checks, targetRevision: saved.targetRevision, from: '2026-12-05T12:30:00.000000Z', to: '2026-12-06T12:30:00.000000Z',
    pagination: { limit: 20, hasMore: nextCursor !== null, nextCursor } };
}

function historyRow(offset = 1, fields = {}) {
  const item = check('aaaaaaaa-0000-4000-8000-' + String(offset).padStart(12, '0'), 'UP').check;
  return { ...item, checkedAt: '2026-12-06T11:10:42.123456Z', ...fields };
}

function fixture(range = '24h', outcome = latest, monitor = saved) {
  const [latestStatusCode, latestResponseTimeMs, latestFailureCode] = observations[outcome];
  const checked = outcome !== 'Pending';
  const measures = { ...empty, totalChecks: Number(checked), upChecks: Number(outcome === 'UP'),
    downChecks: Number(outcome === 'DOWN'), unknownChecks: Number(outcome === 'UNKNOWN'),
    uptimePercentage: outcome === 'UP' ? 100 : outcome === 'DOWN' ? 0 : null,
    averageResponseTimeMs: latestResponseTimeMs, responseSampleCount: Number(latestStatusCode !== null) };
  return {
    range, bucketInterval: { '1h': '1m', '24h': '15m', '7d': '1h', '30d': '6h' }[range], from: '2026-12-05T12:30:00.000Z', to: now,
    monitor: { id: monitor.id, name: monitor.name, isActive: monitor.isActive, targetRevision: monitor.targetRevision,
      latestOutcome: checked ? outcome : null, latestCheckAt: checked ? now : null,
      recentChecks: [], latestStatusCode, latestResponseTimeMs, latestFailureCode },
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
const historyRequests = () => calls.filter(isHistory);
const historySection = () => within(screen.getByRole('region', { name: 'Check History' }));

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
    let response;
    if (config.url === '/auth/me') response = { user: cookieOwner };
    else if (isHistory(config)) response = await (handleHistory ? handleHistory(config) : historyPage(config.params.range));
    else response = await (handle ? handle(config, data) : config.url.endsWith('/stats') ? fixture(config.params.range) : { monitor: saved });
    return { config, status: 200, headers: { 'X-WolfSense-Account': cookieOwner.id }, data: { success: true, message: 'Completed.', data: response } };
  };
});

afterEach(() => {
  cleanup();
  handle = undefined;
  handleHistory = undefined;
  api.defaults.adapter = originalAdapter;
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('requests account-scoped GET statistics and rejects a different monitor, range or invalid observation', async () => {
  expect(await getMonitorStats(owner.id, id.toUpperCase(), '7d')).toEqual(fixture('7d'));
  expect(statistics()[0]).toMatchObject({ method: 'get', url: '/monitors/' + id.toUpperCase() + '/stats', params: { range: '7d' } });
  for (const value of [fixture('7d'), fixture('24h', 'UP', { ...saved, id: secondId }),
    { ...fixture(), monitor: { ...fixture().monitor, latestFailureCode: 123 } },
    { ...fixture(), monitor: { ...fixture('24h', 'Pending').monitor, latestResponseTimeMs: 0 } }]) {
    handle = () => value;
    await expect(getMonitorStats(owner.id, id, '24h')).rejects.toThrow();
  }
  await expect(getMonitorStats(owner.id, 'invalid', '24h')).rejects.toThrow('This monitor link is invalid.');
});

it.each([
  [true, 'available', /Automatic monitoring enabled/],
  [true, 'unavailable', /Scheduler unavailable/],
  [true, undefined, /Scheduler status unknown/],
  [false, 'available', /Monitoring paused/],
])('shows monitoring state for active=%s and scheduler=%s', async (isActive, schedulerStatus, label) => {
  saved.isActive = isActive;
  handle = ({ url, params }) => url === statsPath
    ? { ...fixture(params.range, 'UP', saved), schedulerStatus } : { monitor: saved };
  open();
  await screen.findByText('0 manual · 1 scheduled');
  expect(screen.getByText(label)).toBeVisible();
});

it('retains both panels during a poll failure but does not claim stale scheduler availability', async () => {
  vi.useFakeTimers();
  try {
    handle = ({ url, params }) => url === statsPath
      ? { ...fixture(params.range), schedulerStatus: 'available' } : { monitor: saved };
    await act(async () => open());
    expect(screen.getByText(/Automatic monitoring enabled/)).toBeVisible();
    handleHistory = handle = () => { throw new AxiosError('offline', 'ERR_NETWORK'); };
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getAllByText(/Refresh failed/)).toHaveLength(2);
    expect(screen.getByText(/Scheduler status unknown/)).toBeVisible();
    expect(screen.getByText('0 manual · 1 scheduled')).toBeVisible();
    handle = handleHistory = undefined;
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByText(/Refresh failed/)).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('counts authenticated requests for the initial detail view and the next poll', async () => {
  vi.useFakeTimers();
  try {
    const adapter = vi.fn(api.defaults.adapter);
    api.defaults.adapter = adapter;
    const paths = () => adapter.mock.calls.map(([config]) => config.url).sort();
    await act(async () => open());
    expect(paths()).toEqual([monitorPath, statsPath, historyPath].sort());
    expect(adapter.mock.calls.every(([config]) => config.headers.get('X-WolfSense-Account') === owner.id)).toBe(true);
    adapter.mockClear();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(paths()).toEqual([statsPath, historyPath].sort());
  } finally { vi.useRealTimers(); }
});

it('refreshes scheduled results and history without triggering a manual check', async () => {
  vi.useFakeTimers();
  try {
    latest = 'Pending';
    await act(async () => open());
    expect(screen.getByText('0 manual · 0 scheduled')).toBeVisible();
    latest = 'UP';
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText('0 manual · 1 scheduled')).toBeVisible();
    expect(statistics()).toHaveLength(2);
    expect(historyRequests()).toHaveLength(2);
    expect(calls.every(({ method }) => method === 'get')).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it.each(['UP', 'DOWN', 'UNKNOWN', 'Pending'])('shows a paused monitor with %s as its independent observation', async (outcome) => {
  saved.isActive = false;
  latest = outcome;
  open();
  expect(await screen.findByText(outcome, { exact: true, selector: 'span' })).toBeVisible();
  expect(screen.getByText('Paused', { exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Check Now' })).not.toBeInTheDocument();
  if (outcome === 'UP') {
    expect(screen.getAllByText('0 ms', { selector: 'dd' })).toHaveLength(2);
    fireEvent.click(await screen.findByText('View response time data', {}, { timeout: 5000 }));
    expect(within(screen.getByRole('table', { name: 'Response time buckets in local time' })).queryByText('—')).toBeNull();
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
  await screen.findByText('UP', { exact: true, selector: 'span' });
  fireEvent.change(range, { target: { value: '30d' } });
  await screen.findByText('UP', { exact: true, selector: 'span' });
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
  await screen.findByText('UP', { exact: true, selector: 'span' });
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
  await screen.findByText('UP', { exact: true, selector: 'span' });
  fireEvent.click(button('Check Now'));
  const reconcile = await screen.findByRole('button', { name: 'Check result' });
  expect(statistics()).toHaveLength(1);
  fireEvent.click(reconcile);
  expect(await screen.findByText('This check was for a previous target revision.')).toBeVisible();
  await waitFor(() => expect(statistics()).toHaveLength(2));
  await waitFor(() => expect(historyRequests()).toHaveLength(2));
  expect(await screen.findByText('UP', { exact: true, selector: 'span' })).toBeVisible();
  expect(calls.filter(({ method }) => method === 'post')).toHaveLength(1);
});

it('validates history against the requested window, owner monitor, filters, timings and page bounds', async () => {
  const row = historyRow();
  handleHistory = () => historyPage('24h', [row]);
  expect(await listMonitorChecks(owner.id, id, {})).toEqual(historyPage('24h', [row]));
  for (const invalid of [
    historyPage('7d', [row]), historyPage('24h', [{ ...row, monitorId: secondId }]),
    historyPage('24h', [{ ...row, isHistorical: true }]), historyPage('24h', [{ ...row, responseTimeMs: -1 }]),
    historyPage('24h', [{ ...row, checkedAt: '2026-12-06T12:30:00.000000Z' }]),
    historyPage('24h', [{ ...row, failureCode: 'not a code' }]),
    historyPage('24h', [row], 'opaque'), historyPage('24h', [row, row]),
  ]) {
    handleHistory = () => invalid;
    await expect(listMonitorChecks(owner.id, id, {})).rejects.toThrow();
  }
});

it('shows a safe fallback for new failure codes in latest results and history', async () => {
  const data = fixture('24h', 'DOWN');
  data.monitor.latestFailureCode = 'EDGE_FAILURE';
  handle = ({ url }) => url === statsPath ? data : { monitor: saved };
  handleHistory = () => historyPage('24h', [historyRow(1, {
    outcome: 'DOWN', statusCode: 503, failureCode: 'EDGE_FAILURE',
  })]);
  open();
  const latestResult = within(await screen.findByRole('region', { name: 'Latest observed availability' }));
  expect(latestResult.getByText(/No additional details/)).toBeVisible();
  const list = within(await historySection().findByRole('list', { name: 'Monitor check history' }));
  expect(list.getByText(/No additional details/)).toBeVisible();
  expect(screen.queryByText(/EDGE_FAILURE/)).toBeNull();
});

it('renders history sources, seconds, previous targets, unavailable metrics and safe reasons', async () => {
  handleHistory = ({ params }) => params.revision === 'all' ? historyPage('24h', [
    historyRow(2, { source: 'SCHEDULED' }),
    historyRow(1, { isHistorical: true, outcome: 'UNKNOWN', statusCode: null, responseTimeMs: null, failureCode: 'DNS_UNAVAILABLE' }),
  ]) : historyPage();
  open();
  const revision = await screen.findByLabelText('Target revision');
  fireEvent.change(revision, { target: { value: 'all' } });
  const rows = within(await historySection().findByRole('list', { name: 'Monitor check history' }));
  for (const label of ['Manual', 'Scheduled', 'Previous target', 'DNS was temporarily unavailable.', '0 ms']) {
    expect(rows.getByText(label, { exact: true })).toBeVisible();
  }
  expect(rows.getAllByText('—')).toHaveLength(3);
  expect(rows.getAllByText(/:42/, { selector: 'time' })).toHaveLength(2);
});

it('keeps opaque Previous and Next cursors, resets on filters, and auto-recovers stale revisions', async () => {
  const first = Array.from({ length: 20 }, (_, index) => historyRow(20 - index));
  let stale = false;
  handleHistory = (config) => {
    if (config.params.cursor && stale) fail(config, 409, 'STALE_HISTORY_CURSOR', 'The target changed.');
    return config.params.cursor || config.params.range === '7d'
      ? historyPage(config.params.range) : historyPage('24h', first, 'opaque_cursor');
  };
  open();
  const next = await screen.findByRole('button', { name: 'Next' });
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  await historySection().findByText(/No checks match/);
  expect(button('Next')).toBeDisabled();
  fireEvent.click(button('Previous'));
  await waitFor(() => expect(next).toBeEnabled());
  stale = true;
  fireEvent.click(next);
  expect(await screen.findByText(/returned to the first page/)).toBeVisible();
  await waitFor(() => expect(button('Next')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('History range'), { target: { value: '7d' } });
  await historySection().findByText(/No checks match/);
  expect(historyRequests().map(({ params }) => [params.range, params.cursor])).toEqual([
    ['24h', undefined], ['24h', 'opaque_cursor'], ['24h', undefined], ['24h', 'opaque_cursor'], ['24h', undefined], ['7d', undefined],
  ]);
  expect(statistics()).toHaveLength(1);
});

it('blocks history controls during Retry-After and refreshes after a confirmed manual result without replay', async () => {
  let attempt;
  handle = (config, data) => {
    if (config.method === 'post') {
      attempt = data.attemptId;
      return check(attempt, 'DOWN');
    }
    return config.url === statsPath ? fixture(config.params.range) : { monitor: saved };
  };
  handleHistory = (config) => {
    if (historyRequests().length === 1) fail(config, 429, 'RATE_LIMITED', 'Too many history requests.', { 'retry-after': '2' });
    fail(config, 503, 'SERVICE_UNAVAILABLE', 'History unavailable.');
  };
  open();
  await screen.findByRole('region', { name: 'Check History' });
  await historySection().findByText('Too many history requests.');
  expect(button('Retry history')).toBeDisabled();
  expect(button('Previous')).toBeDisabled();
  expect(screen.getByLabelText('History range')).toBeDisabled();
  fireEvent.click(button('Check Now'));
  expect(await screen.findByRole('heading', { name: 'Manual check result' })).toBeVisible();
  expect(historyRequests()).toHaveLength(1);
  expect(await historySection().findByText('History unavailable.', {}, { timeout: 3500 })).toBeVisible();
  expect(historyRequests()).toHaveLength(2);
  expect(calls.filter(({ method }) => method === 'post')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'Manual check result' })).toBeVisible();
  expect(button('Edit')).toBeEnabled();
});

it('discards old history after a filter, monitor and account change', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  handleHistory = (config) => {
    if (cookieOwner === other) fail(config, 404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
    if (config.url !== historyPath) return second.promise;
    return config.params.range === '24h' ? first.promise : historyPage('7d');
  };
  handle = (config) => {
    if (cookieOwner === other) fail(config, 404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
    const monitor = config.url.includes(secondId) ? { ...saved, id: secondId, name: 'Second monitor' } : saved;
    return config.url.endsWith('/stats') ? fixture(config.params.range, 'Pending', monitor) : { monitor };
  };
  open();
  const range = await screen.findByLabelText('History range');
  await waitFor(() => expect(historyRequests()).toHaveLength(1));
  fireEvent.change(range, { target: { value: '7d' } });
  expect(historyRequests()[0].signal.aborted).toBe(true);
  first.resolve(historyPage('24h', [historyRow()]));
  await historySection().findByText(/No checks match/);
  fireEvent.click(screen.getByRole('link', { name: 'Other monitor' }));
  await waitFor(() => expect(historyRequests()).toHaveLength(3));
  cookieOwner = other;
  act(() => store.dispatch(sessionAuthenticated(other)));
  expect(historyRequests()[2].signal.aborted).toBe(true);
  second.resolve(historyPage('24h', [historyRow(1, { monitorId: secondId })]));
  await screen.findByRole('button', { name: 'Retry loading monitor' });
  expect(screen.queryByRole('region', { name: 'Check History' })).not.toBeInTheDocument();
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
  await screen.findByText('UP', { exact: true, selector: 'span' });
  fireEvent.change(screen.getByLabelText('Time range'), { target: { value: '7d' } });
  await screen.findByText('UP', { exact: true, selector: 'span' });
  fireEvent.click(button('Edit'));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/Target URL/), { target: { value: 'https://example.com/new' } });
  fireEvent.click(dialog.getByRole('button', { name: /Save/ }));
  expect(await screen.findByText('https://example.com/new')).toBeVisible();
  expect(await screen.findByText('Pending', { exact: true })).toBeVisible();
  expect(screen.queryByText('UP', { exact: true, selector: 'span' })).not.toBeInTheDocument();
  await waitFor(() => expect(historyRequests()).toHaveLength(2));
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
  await screen.findByText('UP', { exact: true, selector: 'span' });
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
  expect(screen.queryByText('UP', { exact: true, selector: 'span' })).not.toBeInTheDocument();
  expect(button('Edit')).toBeEnabled();
  fireEvent.click(button('Refresh statistics'));
  expect(await screen.findByRole('heading', { name: changed.name })).toBeVisible();
  expect(await screen.findByText('UP', { exact: true, selector: 'span' })).toBeVisible();
  expect(button('Resume')).toBeEnabled();
});

it('hides mismatched target-only observations in both panels and refreshes them once on request', async () => {
  const newer = { ...saved, targetRevision: 3 };
  let configurationReads = 0;
  handle = (config) => {
    if (config.url === statsPath) return fixture(config.params.range, 'DOWN', newer);
    configurationReads += 1;
    return { monitor: configurationReads === 1 ? saved : newer };
  };
  handleHistory = ({ params }) => ({ ...historyPage(params.range, [historyRow(1)]), targetRevision: 3 });
  open();
  await screen.findByText(/saved target and history disagree/i);
  expect(await screen.findByText(/configuration and statistics disagree/i)).toBeVisible();
  expect(screen.queryByText('DOWN', { selector: 'span' })).not.toBeInTheDocument();
  expect(historySection().queryByRole('table')).not.toBeInTheDocument();
  fireEvent.click(button('Refresh history'));
  expect(await screen.findByText('DOWN', { selector: 'span' })).toBeVisible();
  expect(await historySection().findByRole('table')).toBeInTheDocument();
  expect(configurationReads).toBe(2);
  expect(statistics()).toHaveLength(2);
  expect(historyRequests()).toHaveLength(2);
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
  expect(await screen.findByText('UP', { exact: true, selector: 'span' }, { timeout: 3500 })).toBeVisible();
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
  expect(screen.queryByText('UP', { exact: true, selector: 'span' })).not.toBeInTheDocument();
});

it('fits the newest checks into the existing availability card without fetching again', async () => {
  const stats = fixture();
  stats.monitor.recentChecks = Array.from({ length: 60 }, (_, i) => ({
    checkedAt: new Date(Date.parse(now) - (59 - i) * 60000).toISOString(),
    source: 'SCHEDULED', outcome: i === 58 ? 'DOWN' : 'UP',
    statusCode: i === 58 ? 503 : 200, responseTimeMs: i, failureCode: i === 58 ? 'HTTP_STATUS_ERROR' : null,
  }));
  Object.assign(stats.summary, { totalChecks: 75, upChecks: 74, downChecks: 1 });
  handle = (config) => config.url.endsWith('/stats') ? stats : { monitor: saved };
  let resize;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  try {
    open();
    const card = within(await screen.findByRole('region', { name: 'Latest observed availability' }));
    const strip = within(card.getByRole('list'));
    expect(strip.getAllByRole('button')).toHaveLength(60);
    expect(card.getByText('Showing latest 60')).toBeVisible();
    expect(card.getByText(/74 up · 1 down/)).toBeVisible();
    act(() => resize([{ contentRect: { width: 320 } }]));
    const bars = strip.getAllByRole('button');
    expect(bars).toHaveLength(20);
    expect(card.getByText('Showing latest 20')).toBeVisible();
    fireEvent.mouseEnter(bars.at(-2));
    expect(card.getByRole('tooltip')).toHaveTextContent('Scheduled · HTTP 503 · 58 ms');
    expect(statistics()).toHaveLength(1);
    expect(historyRequests()).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
