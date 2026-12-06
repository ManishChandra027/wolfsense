import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';
import { monitorSchema } from '../src/validations/monitor.validation.js';

const account = { id: 'owner-a', fullName: 'Test Owner', email: 'owner@example.test', isEmailVerified: true };
const other = { ...account, id: 'owner-b' };
const first = { id: '00000000-0000-4000-8000-000000000001', name: 'First API', targetUrl: 'https://example.com/ready',
  intervalSeconds: 300, isActive: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const second = { ...first, id: '00000000-0000-4000-8000-000000000002', name: 'Second API', isActive: false };
const route = '/dashboard/monitors';
const path = '/monitors';
const adapter = api.defaults.adapter;
let calls, handle, cookieUser, user;

const envelope = (data) => ({ success: true, message: 'Completed.', data });
const list = (monitors, nextCursor = null) => envelope({ monitors, pagination: { limit: 10, hasMore: !!nextCursor, nextCursor } });
const recorded = (method) => calls.filter((call) => call.url.startsWith(path) && (!method || call.method === method));
const button = (name) => screen.getByRole('button', { name });
const dialog = () => screen.getByRole('dialog');
const field = (name) => within(dialog()).getByRole('textbox', { name });
function reject(config, status, code, message, headers = {}) {
  throw new AxiosError('Private diagnostics', 'ERR_BAD_RESPONSE', config, {}, {
    status, headers, data: { success: false, code, message },
  });
}

function open(url = route) {
  render(<Provider store={store}><ThemeProvider><MemoryRouter initialEntries={[url]}><App /></MemoryRouter></ThemeProvider></Provider>);
}

beforeEach(() => {
  calls = [];
  cookieUser = account;
  user = userEvent.setup();
  store.dispatch(sessionAuthenticated(account));
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: vi.fn((_name, _options, work) => Promise.resolve().then(work)),
  } });
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; this.querySelector('input,button')?.focus(); } },
    close: { configurable: true, value() { this.open = false; } },
  });
  handle = (config) => config.url === path ? list([first]) : envelope({ monitor: first });
  api.defaults.adapter = async (config) => {
    const data = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    calls.push({ method: config.method, url: config.url, params: config.params, data, csrf: config.headers.get('X-CSRF-Protection') });
    const response = config.url === '/auth/me' ? envelope({ user: cookieUser }) : await handle(config, data);
    return { data: response, config, headers: {}, status: 200 };
  };
});

afterEach(() => {
  cleanup();
  api.defaults.adapter = adapter;
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('renders a loading state and then an empty collection', async () => {
  const pending = Promise.withResolvers();
  handle = () => pending.promise;
  open();
  expect(await screen.findByText('Loading monitors')).toBeVisible();
  pending.resolve(list([]));
  expect(await screen.findByText('No monitors on this page.')).toBeVisible();
  expect(button('Next')).toBeDisabled();
});

it('rejects malformed monitor data and exposes a safe retry', async () => {
  handle = () => list([{ ...first, isActive: 'true' }]);
  open();
  expect(await screen.findByRole('button', { name: 'Retry loading monitors' })).toBeVisible();
  expect(screen.queryByRole('link', { name: first.name })).not.toBeInTheDocument();
  handle = () => list([first]);
  await user.click(button('Retry loading monitors'));
  expect(await screen.findByRole('link', { name: first.name })).toBeVisible();
});

it('uses opaque next and previous cursors and resets them when switching filters', async () => {
  handle = ({ params }) => {
    if (params.isActive === false || params.cursor) return list([second]);
    return list([first], 'opaque-next');
  };
  open();
  await screen.findByRole('link', { name: 'First API' });
  await user.click(button('Next'));
  await screen.findByRole('link', { name: 'Second API' });
  expect(recorded().at(-1).params.cursor).toBe('opaque-next');
  await user.click(button('Previous'));
  await screen.findByRole('link', { name: 'First API' });
  await user.click(button('Paused'));
  await screen.findByRole('link', { name: 'Second API' });
  expect(recorded().at(-1).params).toEqual({ limit: 10, cursor: undefined, isActive: false });
  expect(button('Previous')).toBeDisabled();
  await user.click(button('Active'));
  await screen.findByRole('link', { name: 'First API' });
  expect(recorded().at(-1).params.isActive).toBe(true);
});

it('discards stale filter and previous-account results', async () => {
  const stale = Promise.withResolvers();
  handle = ({ params }) => params.isActive === undefined ? stale.promise : list([second]);
  open();
  await waitFor(() => expect(recorded()).toHaveLength(1));
  await user.click(button('Paused'));
  await screen.findByRole('link', { name: 'Second API' });
  await act(async () => { stale.resolve(list([first])); });
  expect(screen.queryByRole('link', { name: 'First API' })).not.toBeInTheDocument();

  handle = () => list([]);
  cookieUser = other;
  act(() => { store.dispatch(sessionAuthenticated(other)); });
  expect(screen.queryByRole('link', { name: 'Second API' })).not.toBeInTheDocument();
  expect(await screen.findByText('No monitors on this page.')).toBeVisible();
});

it('does not dispatch under changed shared cookies, even before Redux learns of the new account', async () => {
  cookieUser = other;
  handle = () => list([second]);
  open();
  await screen.findByRole('link', { name: 'Second API' });
  expect(calls.filter((call) => call.url === '/auth/me')).toHaveLength(2);
  expect(recorded()).toHaveLength(1);
  expect(store.getState().auth.user.id).toBe(other.id);
});

it('blocks an edit when shared cookies point to another account before the submit', async () => {
  open(`${route}/${first.id}`);
  await screen.findByRole('heading', { name: first.name });
  await user.click(button('Edit'));
  await user.clear(field('Monitor name'));
  await user.type(field('Monitor name'), 'Must not be saved');
  cookieUser = other;
  await user.click(button('Save changes'));
  await waitFor(() => expect(store.getState().auth.user.id).toBe(other.id));
  expect(recorded('patch')).toHaveLength(0);
});

it('asks for an explicit new submission after an expired write response and keeps form values', async () => {
  handle = (config) => config.method === 'post'
    ? reject(config, 401, 'ACCESS_TOKEN_EXPIRED', 'Access token expired.') : list([]);
  open();
  await screen.findByText('No monitors on this page.');
  await user.click(button('Add monitor'));
  await user.type(field('Monitor name'), 'Expired request');
  await user.type(field('Target URL'), 'https://example.com');
  await user.click(button('Create monitor'));
  expect(await screen.findByText(/Session restored/)).toBeVisible();
  expect(field('Monitor name')).toHaveValue('Expired request');
  expect(recorded('post')).toHaveLength(1);
});

it('fails closed when origin-wide session locking is unavailable', async () => {
  Reflect.deleteProperty(navigator, 'locks');
  open();
  expect(await screen.findByText(/requires a browser with Web Locks/)).toBeVisible();
  expect(recorded()).toHaveLength(0);
});

it('creates once with a trimmed payload and the default interval, then refreshes', async () => {
  const pending = Promise.withResolvers();
  handle = (config) => config.method === 'post' ? pending.promise : list([first]);
  open();
  await screen.findByRole('link', { name: 'First API' });
  await user.click(button('Add monitor'));
  await user.type(field('Monitor name'), ' New API ');
  await user.type(field('Target URL'), 'https://example.com/status');
  const form = dialog().querySelector('form');
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(recorded('post')).toHaveLength(1));
  expect(recorded('post')[0]).toMatchObject({ data: {
    name: 'New API', targetUrl: 'https://example.com/status', intervalSeconds: 300,
  }, csrf: '1' });
  pending.resolve(envelope({ monitor: first }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(recorded('get')).toHaveLength(2));
});

it('edits only changed fields, uses explicit pause and resume state, and confirms deletion', async () => {
  let monitor = first;
  handle = (config, data) => {
    if (config.method === 'patch') monitor = { ...monitor, ...data };
    if (config.method === 'delete') return envelope();
    return config.url === path ? list([]) : envelope({ monitor });
  };
  open(`${route}/${first.id}`);
  await screen.findByRole('heading', { name: first.name });
  expect(within(screen.getByRole('complementary', { name: 'Sidebar' })).getByRole('link', { name: 'Monitors' }))
    .toHaveAttribute('aria-current', 'page');
  await user.click(button('Edit'));
  expect(button('Save changes')).toBeDisabled();
  await user.clear(field('Monitor name'));
  await user.type(field('Monitor name'), 'Renamed');
  await user.click(button('Save changes'));
  await screen.findByRole('heading', { name: 'Renamed' });
  expect(recorded('patch')[0].data).toEqual({ name: 'Renamed' });
  await user.click(button('Pause'));
  await user.click(await screen.findByRole('button', { name: 'Resume' }));
  await screen.findByRole('button', { name: 'Pause' });
  expect(recorded('patch').slice(1).map(({ data }) => data)).toEqual([{ isActive: false }, { isActive: true }]);
  await user.click(button('Delete'));
  await user.click(button('Cancel'));
  expect(recorded('delete')).toHaveLength(0);
  await user.click(button('Delete'));
  await user.click(button('Delete permanently'));
  await screen.findByRole('heading', { name: 'Monitors' });
  expect(recorded('delete')[0].data).toBeUndefined();
});

it.each([[409, 'MONITOR_LIMIT_REACHED', 'An account can have at most 20 monitors.'],
  [503, 'MONITOR_DNS_UNAVAILABLE', 'Destination resolution is temporarily unavailable.'],
  [429, 'RATE_LIMITED', 'Too many monitor creation requests.']])('preserves input for a known %s failure', async (status, code, message) => {
  handle = (config) => config.method === 'post' ? reject(config, status, code, message, { 'retry-after': '12' }) : list([]);
  open();
  await screen.findByText('No monitors on this page.');
  await user.click(button('Add monitor'));
  await user.type(field('Monitor name'), 'Keep this name');
  await user.type(field('Target URL'), 'https://example.com');
  await user.click(button('Create monitor'));
  expect(await screen.findByText(message)).toBeVisible();
  expect(field('Monitor name')).toHaveValue('Keep this name');
  expect(recorded('post')).toHaveLength(1);
  expect(screen.getByText('Try again in 12 seconds.')).toBeVisible();
});

it('blocks another submission after a timeout until saved state is checked, without replaying the write', async () => {
  handle = (config) => {
    if (config.method === 'post') throw new AxiosError('Private timeout', 'ECONNABORTED', config);
    return list([]);
  };
  open();
  await screen.findByText('No monitors on this page.');
  await user.click(button('Add monitor'));
  await user.type(field('Monitor name'), 'Possibly saved');
  await user.type(field('Target URL'), 'https://example.com');
  await user.click(button('Create monitor'));
  expect(await screen.findByText(/The change may have been saved/)).toBeVisible();
  expect(button('Create monitor')).toBeDisabled();
  expect(field('Monitor name')).toHaveValue('Possibly saved');
  await user.click(button('Refresh saved state'));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(recorded('get').some(({ params }) => params.limit === 20)).toBe(true);
  expect(recorded('post')).toHaveLength(1);
});

it('rejects unsafe URL syntax and unsupported intervals', () => {
  const valid = { name: ' API ', targetUrl: 'https://example.com:443/path', intervalSeconds: 60 };
  expect(monitorSchema.parse(valid).name).toBe('API');
  for (const targetUrl of ['//example.com', 'https://@example.com', 'https://example.com:8443', 'https://example.com/#']) {
    expect(monitorSchema.safeParse({ ...valid, targetUrl }).success).toBe(false);
  }
  expect(monitorSchema.safeParse({ ...valid, intervalSeconds: 120 }).success).toBe(false);
});
