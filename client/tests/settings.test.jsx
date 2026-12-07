import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { sessionAuthenticated, sessionEnded } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';

const account = { id: 'settings-first-user', fullName: 'Original Owner', email: 'owner@example.test', isEmailVerified: true };
const other = { id: 'settings-second-user', fullName: 'Different Owner', email: 'other@example.test', isEmailVerified: true };
const originalAdapter = api.defaults.adapter;
const currentPassword = 'old secret';
const newPassword = '  a different long password  ';
let calls, cookieUser, profileHandler, passwordHandler, queue;

function reject(config, status, code, message, headers = {}) {
  throw new AxiosError('Private test diagnostics', 'ERR_BAD_REQUEST', config, {}, {
    status, headers, data: { success: false, code, message },
  });
}

function open(action = sessionAuthenticated(account)) {
  store.dispatch(action);
  return render(<Provider store={store}><ThemeProvider>
    <MemoryRouter initialEntries={['/dashboard/settings']}><App /></MemoryRouter>
  </ThemeProvider></Provider>);
}
const field = (label) => screen.getByLabelText(new RegExp('^' + label + '\\s*\\*?$'));
const button = (name) => screen.getByRole('button', { name });
const writeProfile = (name) => fireEvent.change(field('Full name'), { target: { value: name } });
const mutations = () => calls.filter(({ method }) => ['patch', 'post'].includes(method));
const settings = () => screen.findByRole('heading', { name: 'Settings', level: 1 });
function fillPasswords(confirmation = newPassword) {
  fireEvent.change(field('Current password'), { target: { value: currentPassword } });
  fireEvent.change(field('New password'), { target: { value: newPassword } });
  fireEvent.change(field('Confirm new password'), { target: { value: confirmation } });
}

beforeEach(() => {
  calls = [];
  cookieUser = account;
  profileHandler = (_config, data) => {
    cookieUser = { ...cookieUser, fullName: data.fullName };
    return { user: cookieUser };
  };
  passwordHandler = () => { cookieUser = null; };
  queue = Promise.resolve();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_name, _options, work) => {
      const next = queue.then(work);
      queue = next.catch(() => {});
      return next;
    },
  } });
  api.defaults.adapter = async (config) => {
    const { method, url } = config;
    const data = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    calls.push({ method, url, data, csrf: config.headers.get('X-CSRF-Protection') });
    let result;
    if (url === '/auth/me') {
      if (!cookieUser) reject(config, 401, 'AUTH_REQUIRED', 'Authentication is required.');
      result = { user: cookieUser };
    } else if (url === '/auth/profile') result = await profileHandler(config, data);
    else if (url === '/auth/change-password') result = await passwordHandler(config, data);
    else throw new Error('Unexpected API call');
    return { status: 200, headers: {}, config, data: { success: true, message: 'Saved.', data: result } };
  };
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('wolfsense-theme');
  api.defaults.adapter = originalAdapter;
  Reflect.deleteProperty(navigator, 'locks');
});

it.each([
  [sessionEnded(), 'Sign in'], [sessionAuthenticated({ ...account, isEmailVerified: false }), 'Verify your email'],
])('keeps settings behind the verified route guard (%#)', async (action, heading) => {
  open(action);
  expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeVisible();
  expect(screen.queryByLabelText(/^Full name/)).not.toBeInTheDocument();
});

it('validates profile changes and updates the saved name and header after confirmation', async () => {
  open();
  await settings();
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('Verified email')).toBeVisible();
  expect(button('Save profile')).toBeDisabled();
  writeProfile('a');
  fireEvent.click(button('Save profile'));
  expect(await screen.findByText('Enter a name with 2 to 80 characters.')).toBeVisible();
  expect(mutations()).toHaveLength(0);
  writeProfile('  Updated Owner  ');
  fireEvent.click(button('Save profile'));
  await waitFor(() => expect(field('Full name')).toHaveValue('Updated Owner'));
  expect(within(screen.getByLabelText('Account menu')).getByText('Updated Owner')).toBeVisible();
  expect(store.getState().auth.user.fullName).toBe('Updated Owner');
  expect(mutations()).toEqual([{ method: 'patch', url: '/auth/profile', data: { fullName: 'Updated Owner' }, csrf: '1' }]);
  expect(calls.map(({ url }) => url)).toEqual(['/auth/me', '/auth/profile']);
});

it.each(['profile', 'password'])('confirms shared cookies and never writes to a different account (%s)', async (form) => {
  cookieUser = other;
  open();
  await settings();
  if (form === 'profile') writeProfile('Wrong Account Name');
  else fillPasswords();
  fireEvent.click(button(form === 'profile' ? 'Save profile' : 'Change password'));
  await waitFor(() => expect(store.getState().auth.user.id).toBe(other.id));
  expect(mutations()).toHaveLength(0);
});

it('requires a Web Lock for account writes', async () => {
  Reflect.deleteProperty(navigator, 'locks');
  open();
  await settings();
  writeProfile('Rejected Change');
  fireEvent.click(button('Save profile'));
  expect(await screen.findByText(/Account changes require a browser with Web Locks/)).toBeVisible();
  expect(calls).toHaveLength(0);
});

it('validates confirmation and sends only the two unmodified password fields before signing out', async () => {
  open();
  await settings();
  fillPasswords('different confirmation');
  fireEvent.click(button('Change password'));
  expect(await screen.findByText('Passwords must match.')).toBeVisible();
  expect(mutations()).toHaveLength(0);
  fillPasswords();
  fireEvent.click(button('Change password'));
  expect(await screen.findByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  expect(store.getState().auth.user).toBeNull();
  expect(mutations()).toEqual([{
    method: 'post', url: '/auth/change-password', data: { currentPassword, newPassword }, csrf: '1',
  }]);
});

it('preserves authentication and typed values on incorrect current password and blocks Retry-After submissions', async () => {
  passwordHandler = (config) => {
    if (mutations().length === 1) reject(config, 400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
    reject(config, 429, 'RATE_LIMITED', 'Too many attempts.', { 'retry-after': '1' });
  };
  open();
  await settings();
  fillPasswords();
  fireEvent.click(button('Change password'));
  expect(await screen.findByText('Current password is incorrect.')).toBeVisible();
  expect(store.getState().auth.user.id).toBe(account.id);
  expect(field('New password')).toHaveValue(newPassword);
  await waitFor(() => expect(button('Change password')).toBeEnabled());
  fireEvent.click(button('Change password'));
  expect(await screen.findByText('Too many attempts.')).toBeVisible();
  expect(button('Change password')).toBeDisabled();
  await waitFor(() => expect(button('Change password')).toBeEnabled(), { timeout: 2500 });
  expect(mutations()).toHaveLength(2);
});

it('reconciles a lost profile response by reading the saved account without replaying the write', async () => {
  profileHandler = (config, data) => {
    cookieUser = { ...cookieUser, fullName: data.fullName };
    reject(config, 503, 'SERVICE_UNAVAILABLE', 'Unavailable.');
  };
  open();
  await settings();
  writeProfile('Confirmed After Read');
  fireEvent.click(button('Save profile'));
  await waitFor(() => expect(store.getState().auth.user.fullName).toBe('Confirmed After Read'));
  expect(calls.map(({ url }) => url)).toEqual(['/auth/me', '/auth/profile', '/auth/me']);
});

it.each([false, true])('does not replay an uncertain password change, with session ending %s', async (sessionEndedByServer) => {
  passwordHandler = (config) => {
    if (sessionEndedByServer) cookieUser = null;
    reject(config, 503, 'SERVICE_UNAVAILABLE', 'Unavailable.');
  };
  open();
  await settings();
  fillPasswords();
  fireEvent.click(button('Change password'));
  if (sessionEndedByServer) expect(await screen.findByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  else expect(await screen.findByText(/Could not confirm the password change/)).toBeVisible();
  expect(calls.map(({ url }) => url)).toEqual(['/auth/me', '/auth/change-password', '/auth/me']);
});

it('keeps the settings and header theme controls synchronized', async () => {
  open();
  await settings();
  const appearance = within(screen.getByRole('region', { name: 'Appearance' }));
  const header = within(screen.getByRole('banner'));
  fireEvent.click(appearance.getByRole('radio', { name: 'Dark' }));
  expect(header.getByRole('radio', { name: 'Dark' })).toBeChecked();
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.click(header.getByRole('radio', { name: 'System' }));
  expect(appearance.getByRole('radio', { name: 'System' })).toBeChecked();
  expect(localStorage.getItem('wolfsense-theme')).toBe('system');
});
