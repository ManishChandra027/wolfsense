import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { sessionAuthenticated, sessionEnded } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';
import { incidentDuration } from '../src/lib/incidentDisplay.js';
import { incidentPageFor } from '../src/validations/incident.validation.js';

const account = { id: 'owner-a', fullName: 'Test Owner', email: 'owner@example.test', isEmailVerified: true };
const monitorId = '00000000-0000-4000-8000-000000000001';
const open = { id: '00000000-0000-4000-8000-000000000003', monitorId, monitorName: 'Payments', targetRevision: 2,
  status: 'OPEN', startedAt: '2026-01-02T00:00:00.000000Z', endedAt: null, endReason: null, isHistorical: false };
const resolved = { ...open, id: '00000000-0000-4000-8000-000000000002', status: 'RESOLVED',
  startedAt: '2026-01-01T13:00:00.000000Z', endedAt: '2026-01-01T13:05:12.000000Z', endReason: 'RECOVERED' };
const cancelled = { ...resolved, id: monitorId, status: 'CANCELLED', isHistorical: true, targetRevision: 1,
  startedAt: '2026-01-01T12:00:00.000000Z', endReason: 'TARGET_CHANGED' };
const page = (incidents, nextCursor = null) => ({ incidents, pagination: { limit: 10, hasMore: !!nextCursor, nextCursor } });
const adapter = api.defaults.adapter;
const button = (name) => screen.getByRole('button', { name });
const click = (name) => fireEvent.click(button(name));
let user, calls, handle;

function visit(search = '') {
  render(<Provider store={store}><ThemeProvider><MemoryRouter initialEntries={['/dashboard/incidents' + search]}>
    <App />
  </MemoryRouter></ThemeProvider></Provider>);
}

function reject(status, code, message) {
  throw new AxiosError('private', 'ERR_BAD_RESPONSE', {}, {}, {
    status, headers: { 'retry-after': status === 429 ? '1' : undefined }, data: { success: false, code, message },
  });
}

beforeAll(async () => { await import('../src/pages/Incidents.jsx'); });
beforeEach(() => {
  user = account;
  store.dispatch(sessionAuthenticated(user));
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_name, _options, work) => Promise.resolve().then(work),
  } });
  calls = [];
  handle = ({ status }) => page([open, resolved, cancelled].filter((row) => !status || status === row.status));
  api.defaults.adapter = async (config) => {
    if (config.url === '/incidents') calls.push(config);
    const data = config.url === '/auth/me' ? { user } : await handle(config.params);
    return { config, status: 200, headers: { 'X-WolfSense-Account': user.id },
      data: { success: true, message: 'OK', data } };
  };
});
afterEach(() => {
  api.defaults.adapter = adapter;
  Reflect.deleteProperty(navigator, 'locks');
});

it('renders the verified route and all lifecycle states with details links', async () => {
  visit();
  const list = within(await screen.findByRole('list', { name: 'Incident history' }));
  for (const label of ['Open', 'Ongoing', 'Resolved', 'Recovered', '5m 12s', 'Cancelled', 'Target changed', 'Previous target']) {
    expect(list.getByText(label)).toBeVisible();
  }
  expect(list.getAllByRole('link')[0]).toHaveAttribute('href', '/dashboard/monitors/' + monitorId);
  expect(calls[0]).toMatchObject({ method: 'get', params: { limit: 10 } });
  for (const label of ['Resolved', 'Cancelled', 'Open', 'All']) {
    click(label);
    await waitFor(() => expect(calls.at(-1).params.status).toBe(label === 'All' ? undefined : label.toUpperCase()));
    expect(button(label)).toHaveAttribute('aria-pressed', 'true');
    await screen.findByRole('list', { name: 'Incident history' });
  }
});

it('supports an empty monitor, loading, filtered emptiness and clearing the scope', async () => {
  const pending = Promise.withResolvers();
  handle = () => pending.promise;
  visit('?monitorId=' + monitorId);
  expect(await screen.findByText('Loading incidents')).toBeVisible();
  pending.resolve(page([]));
  expect(await screen.findByText('No incidents for this monitor yet.')).toBeVisible();
  expect(calls[0].params.monitorId).toBe(monitorId);
  click('Open');
  await screen.findByText('No incidents match this status.');
  fireEvent.click(screen.getByRole('link', { name: 'All incidents' }));
  await screen.findByText('No incidents recorded yet.');
  expect(calls.at(-1).params.monitorId).toBeUndefined();
});

it('rejects invalid links without requesting account-wide history', async () => {
  visit('?monitorId=invalid');
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid');
  expect(calls).toHaveLength(0);
});

it('offers a way back for inaccessible monitors', async () => {
  handle = () => reject(404, 'MONITOR_NOT_FOUND', 'Monitor not found.');
  visit('?monitorId=' + monitorId);
  expect(await screen.findByRole('alert')).toHaveTextContent('Monitor not found.');
  expect(screen.getByRole('link', { name: 'All incidents' })).toHaveAttribute('href', '/dashboard/incidents');
});

it('passes opaque cursors unchanged, goes back and resets on filter change', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ ...resolved, id: '00000000-0000-4000-8000-' + (100000000010 - i) }));
  handle = ({ cursor, status }) => cursor ? page([cancelled]) : status ? page([open]) : page(rows, 'opaque_A-1');
  visit();
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByText('Target changed');
  expect(calls.at(-1).params.cursor).toBe('opaque_A-1');
  click('Previous');
  await screen.findByText('Page 1');
  click('Next');
  await screen.findByText('Target changed');
  click('Open');
  await screen.findByText('Ongoing');
  expect(calls.at(-1).params.cursor).toBeUndefined();
});

it('keeps the same page on a network failure and respects Retry-After', async () => {
  visit();
  await screen.findByText('Ongoing');
  handle = () => { throw new AxiosError('private', 'ERR_NETWORK'); };
  click('Refresh');
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach');
  expect(screen.getByText('Ongoing')).toBeVisible();
  handle = () => reject(429, 'RATE_LIMITED', 'Too many requests.');
  click('Retry');
  await screen.findByText(/Try again in 1/);
  expect(button('Open')).toBeDisabled();
  expect(button('Retry')).toBeDisabled();
  await waitFor(() => expect(button('Retry')).toBeEnabled(), { timeout: 2200 });
  expect(calls).toHaveLength(3);
  handle = () => page([resolved]);
  click('Retry');
  expect(await screen.findByText('Recovered')).toBeVisible();
});

it('ignores late results and clears old account data on account switch and logout', async () => {
  const pending = Promise.withResolvers();
  handle = ({ status }) => status ? page([open]) : pending.promise;
  visit();
  await waitFor(() => expect(calls).toHaveLength(1));
  click('Open');
  await screen.findByText('Ongoing');
  expect(calls[0].signal.aborted).toBe(true);
  await act(async () => pending.resolve(page([resolved])));
  expect(screen.queryByText('Recovered')).toBeNull();
  user = { ...account, id: 'owner-b' };
  handle = () => page([]);
  act(() => { store.dispatch(sessionAuthenticated(user)); });
  expect(screen.queryByText('Ongoing')).toBeNull();
  await screen.findByText('No incidents recorded yet.');
  act(() => { store.dispatch(sessionEnded()); });
  expect(screen.queryByText('No incidents recorded yet.')).toBeNull();
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
});

it('requires verification before loading incidents', async () => {
  store.dispatch(sessionAuthenticated({ ...account, isEmailVerified: false }));
  visit();
  expect(await screen.findByRole('heading', { name: 'Verify your email' })).toBeVisible();
  expect(calls).toHaveLength(0);
});

it('validates lifecycle, filters, pagination and nonnegative durations', () => {
  const schema = incidentPageFor({ limit: 10, monitorId, status: 'CANCELLED' });
  expect(schema.safeParse(page([{ ...cancelled, endReason: 'MONITOR_PAUSED' }])).success).toBe(true);
  for (const invalid of [page([resolved]), page([{ ...cancelled, monitorId: open.id }]),
    page([{ ...cancelled, endReason: 'RECOVERED' }]), page([cancelled], 'bad'), page([cancelled, cancelled])]) {
    expect(schema.safeParse(invalid).success).toBe(false);
  }
  expect(incidentDuration({ ...resolved, endedAt: open.startedAt })).toBe('11h');
  expect(incidentDuration({ ...resolved, endedAt: cancelled.startedAt })).toBe('—');
  expect(incidentDuration({ ...resolved, endedAt: '2026-01-01T13:00:00.000001Z' })).toBe('<1s');
  expect(incidentDuration({ startedAt: '2026-01-01T13:00:00.000001Z', endedAt: '2026-01-01T13:00:01.000000Z' })).toBe('<1s');
});
