import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';

const admin = { id: '00000000-0000-4000-8000-000000000001', role: 'ADMIN', fullName: 'Admin User',
  email: 'admin@example.test', createdAt: '2026-01-01T00:00:00.123456Z',
  isEmailVerified: true, isSuspended: false, totalMonitors: 0, activeMonitors: 0 };
const owner = { ...admin, id: '00000000-0000-4000-8000-000000000002', fullName: 'Example Owner',
  email: 'owner@example.test', role: 'USER', totalMonitors: 2, activeMonitors: 1 };
const adapter = api.defaults.adapter;
const button = (name) => screen.getByRole('button', { name });
const page = (users, nextCursor = null) => ({ users, pagination: { limit: 10, hasMore: !!nextCursor, nextCursor } });
let user, requests, list, current;

function open(account = admin, path = '/admin/users') {
  store.dispatch(sessionAuthenticated(account));
  render(<Provider store={store}><ThemeProvider><MemoryRouter initialEntries={[path]}>
    <App />
  </MemoryRouter></ThemeProvider></Provider>);
}

beforeAll(async () => {
  await Promise.all([import('../src/pages/Admin.jsx'), import('../src/pages/AdminUsers.jsx')]);
});
beforeEach(() => {
  requests = [];
  user = userEvent.setup();
  current = { ...owner };
  list = () => page([admin, current]);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_key, _opts, work) => work() } });
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } },
  });
  api.defaults.adapter = async (config) => {
    requests.push(config);
    let data;
    if (config.url === '/auth/me') data = { user: admin };
    else if (config.url === '/admin/stats') {
      data = { totalUsers: 2, activeUsers: current.isSuspended ? 1 : 2, suspendedUsers: Number(current.isSuspended),
        totalMonitors: 2, activeMonitors: current.activeMonitors, pausedMonitors: 2 - current.activeMonitors, activeMonitorLimit: 7 };
    } else if (config.url === '/admin/users') data = await list(config.params);
    else if (config.method === 'patch' && config.url === '/admin/users/' + owner.id + '/suspension') {
      current = { ...current, ...JSON.parse(config.data), activeMonitors: 0 };
      data = { user: { id: current.id, isSuspended: current.isSuspended } };
    } else throw new Error('Unexpected request');
    return { config, status: 200, headers: { 'X-WolfSense-Account': admin.id },
      data: { success: true, message: 'OK', data } };
  };
});
afterEach(() => {
  cleanup();
  api.defaults.adapter = adapter;
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('guards the nested route before requesting administrator data', async () => {
  open(owner);
  expect(await screen.findByRole('heading', { name: 'Access denied', level: 1 })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute('href', '/dashboard');
  expect(requests.some(({ url }) => url.startsWith('/admin'))).toBe(false);
});

it('confirms changes, protects admins and reloads real counts without resuming monitors', async () => {
  open();
  expect(await screen.findByText('1 / 7 active monitors')).toBeVisible();
  expect(await screen.findByText('1 active / 2 total monitors')).toBeVisible();
  expect(within(within(screen.getByRole('list', { name: 'Users' })).getByText(admin.email).closest('li')).queryByRole('button')).toBeNull();
  await user.click(button('Suspend'));
  expect(screen.getByRole('dialog')).toBeVisible();
  await user.click(button('Cancel'));
  expect(requests.some(({ method }) => method === 'patch')).toBe(false);
  await user.click(button('Suspend'));
  await user.click(button('Suspend account'));
  expect(await screen.findByText('0 / 7 active monitors')).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'Reactivate' }));
  await user.click(button('Reactivate account'));
  expect(await screen.findByRole('button', { name: 'Suspend' })).toBeEnabled();
  expect(screen.getByText('0 active / 2 total monitors')).toBeVisible();
  const writes = requests.filter(({ method }) => method === 'patch');
  expect(writes.map(({ data }) => JSON.parse(data))).toEqual([{ isSuspended: true }, { isSuspended: false }]);
  expect(writes.every(({ headers }) => headers.get('X-CSRF-Protection') === '1')).toBe(true);
});

it('uses server cursors, resets them on search and filters, and renders an empty result', async () => {
  list = ({ cursor, search, status }) => {
    if (status === 'suspended') return page([]);
    if (search) return page([owner]);
    return cursor ? page([admin]) : page([owner], 'next');
  };
  open();
  await screen.findByText(owner.email);
  await user.click(button('Next'));
  await screen.findByText('Page 2');
  await user.type(screen.getByRole('searchbox'), 'Owner');
  await user.click(button('Search'));
  await screen.findByText(owner.email);
  expect(requests.at(-1).params).toEqual({ status: 'all', search: 'Owner', cursor: undefined });
  await user.selectOptions(screen.getByRole('combobox'), 'suspended');
  expect(await screen.findByText('No users found.')).toBeVisible();
  expect(button('Previous')).toBeDisabled();
});

it('offers retry after a failed user lookup', async () => {
  const pending = Promise.withResolvers();
  list = () => pending.promise;
  open();
  expect(await screen.findByText('Loading users')).toBeVisible();
  pending.reject(new Error('offline'));
  await waitFor(() => expect(button('Retry users')).toBeVisible());
  list = () => page([owner]);
  await user.click(button('Retry users'));
  expect(await screen.findByText(owner.email)).toBeVisible();
});

it('keeps a failed suspension in the dialog without changing the account', async () => {
  const respond = api.defaults.adapter;
  api.defaults.adapter = async (config) => {
    if (config.method === 'patch') throw new Error('Unexpected private detail');
    return respond(config);
  };
  open();
  await user.click(await screen.findByRole('button', { name: 'Suspend' }));
  await user.click(button('Suspend account'));
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Unexpected private detail')).toBeNull();
  expect(button('Cancel')).toBeEnabled();
  expect(current.isSuspended).toBe(false);
});

it('filters monitors, applies an admin pause, resumes and confirms permanent deletion', async () => {
  const respond = api.defaults.adapter;
  const monitor = { id: admin.id, name: 'Store API', targetUrl: 'https://example.test/', ownerId: owner.id,
    ownerName: owner.fullName, ownerEmail: owner.email, ownerSuspended: false, intervalSeconds: 300,
    createdAt: owner.createdAt, isActive: true, pausedByAdmin: false, status: 'up' };
  const writes = [];
  let deleted = false;
  let params;
  api.defaults.adapter = async (config) => {
    if (!config.url.startsWith('/admin/monitors')) return respond(config);
    if (config.method === 'get') params = config.params;
    else {
      writes.push(config.url);
      if (config.method === 'delete') deleted = true;
      else {
        monitor.isActive = config.url.endsWith('/resume');
        monitor.pausedByAdmin = !monitor.isActive;
        monitor.status = monitor.isActive ? 'up' : 'paused';
      }
    }
    return { config, status: 200, headers: { 'X-WolfSense-Account': admin.id },
      data: { success: true, message: 'OK', data: { monitors: deleted ? [] : [monitor], pagination: page([]).pagination } } };
  };
  open(admin, '/admin/monitors');
  await screen.findByText(monitor.name);
  await user.type(screen.getByLabelText('Owner name or email'), 'Owner');
  await user.click(button('Search'));
  await waitFor(() => expect(params.owner).toBe('Owner'));
  await user.click(await screen.findByRole('button', { name: 'Pause' }));
  await user.click(button('Pause monitor'));
  await screen.findByText('Admin pause');
  await user.click(button('Resume'));
  await user.click(button('Resume monitor'));
  await screen.findByText('UP', { selector: 'span' });
  await user.click(button('Delete'));
  await user.click(button('Cancel'));
  expect(writes).toHaveLength(2);
  await user.click(button('Delete'));
  await user.click(button('Delete monitor'));
  expect(await screen.findByText('No monitors found.')).toBeVisible();
  expect(writes).toHaveLength(3);
});

it('loads persisted switches, waits for confirmation and reconciles a failed update', async () => {
  const respond = api.defaults.adapter;
  const settings = { registrationEnabled: true, monitoringEnabled: false, incidentEmailsEnabled: true };
  const pending = Promise.withResolvers();
  let writes = 0;
  api.defaults.adapter = async (config) => {
    if (config.url !== '/admin/settings') return respond(config);
    if (config.method === 'patch') {
      writes++;
      if (writes > 1) throw new Error('failed');
      await pending.promise;
      Object.assign(settings, JSON.parse(config.data));
    }
    return { config, status: 200, headers: { 'X-WolfSense-Account': admin.id },
      data: { success: true, message: 'OK', data: { ...settings } } };
  };
  open(admin, '/admin/settings');
  const toggle = (name) => screen.getByRole('switch', { name });
  await screen.findByRole('switch', { name: 'Monitoring services' });
  expect(toggle('Monitoring services')).not.toBeChecked();
  await user.click(toggle('Monitoring services'));
  await waitFor(() => expect(writes).toBe(1));
  expect(toggle('User registration')).toBeDisabled();
  expect(toggle('Monitoring services')).not.toBeChecked();
  pending.resolve();
  await waitFor(() => expect(toggle('Monitoring services')).toBeChecked());
  await user.click(toggle('Incident email notifications'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(await screen.findByRole('switch', { name: 'Incident email notifications' })).toBeChecked();
});
