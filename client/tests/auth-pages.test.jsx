import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { sessionAuthenticated, sessionChecking, sessionEnded, sessionUnavailable } from '../src/features/auth/authSlice.js';
import { api } from '../src/lib/axios.js';

const verified = { id: 'example-id', fullName: 'Example Developer', email: 'example@example.test', isEmailVerified: true };
const unverified = { ...verified, isEmailVerified: false };
const password = '  sample long password  ';
const recoveryMessage = 'If an account exists for this email, a password reset code will be sent.';
const originalAdapter = api.defaults.adapter;
let calls, handlers, user;

const success = (data, message = 'Completed.') => ({ success: true, data, message });
const rejected = (status, code, message, details) => ({
  status, body: { success: false, code, message, details, requestId: 'a5ec5cc0-11d2-4d71-b05f-70cedc77d159' },
});
const passwordField = (label = 'Password') => screen.getByLabelText(new RegExp(`^${label}\\*?$`));
const heading = (name) => screen.findByRole('heading', { name });

function open(path, action = sessionEnded()) {
  store.dispatch(action);
  return render(<Provider store={store}><ThemeProvider><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></ThemeProvider></Provider>);
}

beforeAll(async () => {
  // Feature assertions should not race the first Vite transform of the lazy route.
  await import('../src/pages/Signup.jsx');
});

beforeEach(() => {
  localStorage.clear();
  calls = [];
  handlers = {
    '/auth/me': () => success({ user: store.getState().auth.user ?? verified }),
  };
  api.defaults.adapter = async (config) => {
    const payload = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    if (config.url === '/auth/registration-status') {
      return { config, status: 200, headers: {}, data: success({ registrationEnabled: !handlers.disabled }) };
    }
    calls.push({ url: config.url, payload });
    if (!handlers[config.url]) throw new Error('Unexpected test API request');
    const result = await handlers[config.url](payload);
    if (result.status) {
      throw new AxiosError('Unsafe Axios details', 'ERR_BAD_REQUEST', config, {}, {
        status: result.status, data: result.body, config, headers: {},
      });
    }
    return { data: result, config, headers: {}, status: 200 };
  };
  user = userEvent.setup();
});

afterEach(() => {
  vi.unstubAllGlobals();
  api.defaults.adapter = originalAdapter;
  localStorage.clear();
});

it('validates confirmation and signs up directly into email verification', async () => {
  handlers['/auth/login'] = () => success({ user: unverified });
  handlers['/auth/register'] = () => success({ user: unverified });
  open('/signup');
  await heading('Create an account');
  await user.type(screen.getByRole('textbox', { name: 'Full name' }), '  Example Developer  ');
  await user.type(screen.getByRole('textbox', { name: 'Email address' }), 'EXAMPLE@EXAMPLE.TEST');
  await user.type(passwordField(), password);
  await user.type(passwordField('Confirm password'), 'not the same');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  expect(await screen.findByText('Passwords must match.')).toBeVisible();
  expect(calls).toHaveLength(0);

  await user.clear(passwordField('Confirm password'));
  await user.type(passwordField('Confirm password'), password);
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await heading('Verify your email');
  expect(calls).toEqual([
    { url: '/auth/register', payload: { fullName: verified.fullName, email: verified.email, password } },
    { url: '/auth/login', payload: { email: verified.email, password } },
  ]);
  expect(store.getState().auth).toEqual({ status: 'authenticated', user: unverified });
  expect(JSON.stringify(store.getState())).not.toContain(password);
});

it('offers manual sign-in without repeating registration when automatic sign-in fails', async () => {
  handlers['/auth/register'] = () => success({ user: unverified });
  handlers['/auth/login'] = () => rejected(429, 'RATE_LIMITED', 'Try again later.');
  open('/signup');
  await heading('Create an account');
  await user.type(screen.getByRole('textbox', { name: 'Full name' }), verified.fullName);
  await user.type(screen.getByRole('textbox', { name: 'Email address' }), verified.email);
  await user.type(passwordField(), password);
  await user.type(passwordField('Confirm password'), password);
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await heading('Sign in');
  expect(calls.map(({ url }) => url)).toEqual(['/auth/register', '/auth/login']);
  expect(passwordField()).toHaveValue('');
  expect(screen.getByRole('textbox', { name: 'Email address' })).toHaveValue(verified.email);
  expect(store.getState().auth).toEqual({ status: 'unauthenticated', user: null });
  expect(localStorage.length).toBe(0);
});

it.each([[verified, 'Overview'], [unverified, 'Verify your email']])(
  'signs in and routes the returned user to %s', async (account, destination) => {
    handlers['/auth/login'] = () => success({ user: account });
    open('/login');
    await heading('Sign in');
    await user.type(screen.getByRole('textbox', { name: 'Email address' }), account.email);
    await user.type(passwordField(), ' short ');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordField()).toHaveAttribute('type', 'text');
    expect(passwordField()).toHaveValue(' short ');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordField()).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await heading(destination);
    expect(calls).toEqual([{ url: '/auth/login', payload: { email: account.email, password: ' short ' } }]);
    expect(store.getState().auth.user).toEqual(account);
    expect(JSON.stringify(store.getState())).not.toContain(' short ');
  },
);

it('handles invalid login and keeps duplicate submissions from reaching the API', async () => {
  const pending = Promise.withResolvers();
  handlers['/auth/login'] = () => pending.promise;
  open('/login');
  await heading('Sign in');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(calls).toHaveLength(0);
  await user.type(screen.getByRole('textbox', { name: 'Email address' }), verified.email);
  await user.type(passwordField(), 'test pass');
  const form = screen.getByRole('button', { name: 'Sign in' }).closest('form');
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(calls).toHaveLength(1));
  pending.resolve(rejected(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'));
  expect(await screen.findByText('Invalid email or password.')).toBeVisible();
  expect(calls.map(({ url }) => url)).toEqual(['/auth/login']);
  expect(store.getState().auth.status).toBe('unauthenticated');
});

it('maps safe API field errors to the corresponding input', async () => {
  handlers['/auth/login'] = () => rejected(400, 'VALIDATION_ERROR', 'Invalid request body', [
    { field: 'email', message: 'Use a valid address.' },
  ]);
  open('/login');
  await heading('Sign in');
  const email = screen.getByRole('textbox', { name: 'Email address' });
  await user.type(email, verified.email);
  await user.type(passwordField(), 'a password');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Use a valid address.')).toBeVisible();
  expect(email).toHaveAccessibleDescription('Use a valid address.');
});

it.each([
  [sessionChecking(), 'Checking your session'],
  [sessionUnavailable(), 'Session unavailable'],
  [sessionEnded(), 'Sign in'],
  [sessionAuthenticated(unverified), 'Verify your email'],
  [sessionAuthenticated(verified), 'Overview'],
])('guards dashboard for store state %s', async (action, title) => {
  open('/dashboard', action);
  expect(await heading(title)).toBeVisible();
  expect(calls).toHaveLength(0);
});

it('redirects a verified user away from the signup route', async () => {
  open('/signup', sessionAuthenticated(verified));
  expect(await heading('Overview')).toBeVisible();
});

it('sends a verification code explicitly, starts cooldown and verifies a leading-zero OTP', async () => {
  handlers['/auth/send-verification-otp'] = () => success({ expiresIn: 600, resendAfter: 60 });
  handlers['/auth/verify-email'] = () => success({ user: verified });
  open('/verify-email', sessionAuthenticated(unverified));
  await heading('Verify your email');
  expect(calls).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Send verification code' }));
  expect(await screen.findByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();
  expect(screen.getByText(/Code expires in/)).toBeVisible();
  const code = screen.getByRole('textbox', { name: 'Verification code' });
  expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  await user.click(code);
  await user.paste('012345');
  await user.click(screen.getByRole('button', { name: 'Verify email' }));
  await heading('Overview');
  expect(calls.find(({ url }) => url === '/auth/verify-email').payload).toEqual({ otp: '012345' });
  expect(store.getState().auth.user).toEqual(verified);
});

it('shows the generic recovery response and exchanges a reset code without storing credentials', async () => {
  handlers['/auth/forgot-password'] = () => success(undefined, recoveryMessage);
  handlers['/auth/verify-reset-otp'] = () => success({ expiresIn: 599 });
  open('/forgot-password');
  await heading('Forgot password?');
  await user.type(screen.getByRole('textbox', { name: 'Email address' }), 'EXAMPLE@EXAMPLE.TEST');
  await user.click(screen.getByRole('button', { name: 'Request reset code' }));
  await heading('Verify reset code');
  expect(screen.getByRole('status')).toHaveTextContent(recoveryMessage);
  expect(await screen.findByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();
  expect(screen.getByRole('textbox', { name: 'Email address' })).toHaveValue(verified.email);
  const code = screen.getByRole('textbox', { name: 'Reset code' });
  await user.type(code, '04871');
  await user.click(screen.getByRole('button', { name: 'Verify code' }));
  expect(await screen.findByText('Enter the six-digit code.')).toBeVisible();
  await user.type(code, '9');
  await user.click(screen.getByRole('button', { name: 'Verify code' }));
  await heading('Set a new password');
  expect(calls).toEqual([
    { url: '/auth/forgot-password', payload: { email: verified.email } },
    { url: '/auth/verify-reset-otp', payload: { email: verified.email, otp: '048719' } },
  ]);
  expect(JSON.stringify(store.getState())).not.toContain('048719');
  expect(localStorage.length).toBe(1);
  expect(localStorage.key(0)).toMatch(/^wolfsense-otp-[A-Za-z0-9+/]{43}=$/);
  expect(Number(localStorage.getItem(localStorage.key(0)))).toBeGreaterThan(Date.now());
  expect(sessionStorage.length).toBe(0);
});

it('restores verification cooldown after remount and reacts to another tab', async () => {
  handlers['/auth/send-verification-otp'] = () => success({ expiresIn: 600, resendAfter: 48 });
  const first = open('/verify-email', sessionAuthenticated(unverified));
  const send = await screen.findByRole('button', { name: 'Send verification code' });
  await waitFor(() => expect(send).toBeEnabled());
  await user.click(send);
  expect(await screen.findByRole('button', { name: 'Resend in 48s' })).toBeDisabled();
  first.unmount();
  open('/verify-email', sessionAuthenticated(unverified));
  expect(await screen.findByRole('button', { name: /Resend in 4\ds/ })).toBeDisabled();
  const key = localStorage.key(0);
  localStorage.setItem(key, String(Date.now() + 17000));
  act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
  expect(screen.getByRole('button', { name: 'Resend in 17s' })).toBeDisabled();
});

it('blocks duplicate recovery sends, keeps the countdown across reload and unlocks automatically', async () => {
  const pending = Promise.withResolvers();
  handlers['/auth/forgot-password'] = () => pending.promise;
  const page = { pathname: '/verify-reset-otp', state: { email: verified.email } };
  const first = open(page);
  const button = await screen.findByRole('button', { name: 'Resend code' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.click(button);
  expect(button).toBeDisabled();
  await waitFor(() => expect(calls).toHaveLength(1));
  pending.resolve(success(undefined, recoveryMessage));
  expect(await screen.findByRole('button', { name: 'Resend in 60s' })).toBeDisabled();
  first.unmount();
  open(page);
  expect(await screen.findByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();
  const key = localStorage.key(0);
  localStorage.setItem(key, String(Date.now() + 250));
  act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
  expect(await screen.findByRole('button', { name: 'Resend code' })).toBeEnabled();
  handlers['/auth/forgot-password'] = () => success(undefined, recoveryMessage);
  await user.click(screen.getByRole('button', { name: 'Resend code' }));
  expect(await screen.findByRole('button', { name: 'Resend in 60s' })).toBeDisabled();
  expect(calls).toHaveLength(2);
  fireEvent.change(screen.getByLabelText(/Email address/), { target: { value: 'other@example.test' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Resend code' })).toBeEnabled());
});

it.each([true, false])('submits reset directly and handles the backend result, success=%s', async (valid) => {
  handlers['/auth/reset-password'] = () => valid
    ? success(undefined, 'Password reset successfully. Sign in with your new password.')
    : rejected(401, 'INVALID_RESET_CREDENTIAL', 'Reset credential is invalid or expired.');
  open('/reset-password');
  await heading('Set a new password');
  await user.type(passwordField('New password'), password);
  await user.type(passwordField('Confirm new password'), password);
  await user.click(screen.getByRole('button', { name: 'Reset password' }));
  if (valid) {
    await heading('Sign in');
    expect(store.getState().auth.status).toBe('unauthenticated');
  } else {
    expect(await screen.findByText('Reset credential is invalid or expired.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Restart recovery' })).toHaveAttribute('href', '/forgot-password');
  }
  expect(calls).toEqual([{ url: '/auth/reset-password', payload: { newPassword: password } }]);
});

it('leaves the verified page and session available after failed logout, then allows a retry', async () => {
  vi.stubGlobal('navigator', { locks: { request: (_name, _options, work) => Promise.resolve().then(work) } });
  handlers['/auth/logout'] = () => rejected(500, 'INTERNAL_SERVER_ERROR', 'Internal server error');
  open('/dashboard', sessionAuthenticated(verified));
  await heading('Overview');
  await user.click(screen.getByLabelText('Account menu'));
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByText('Internal server error')).toBeVisible();
  expect(store.getState().auth.user).toEqual(verified);
  handlers['/auth/logout'] = () => success();
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  await heading('Sign in');
  expect(store.getState().auth.status).toBe('unauthenticated');
});

it('explains disabled registration and still offers sign-in', async () => {
  handlers.disabled = true;
  open('/signup');
  expect(await heading('Registration is temporarily disabled')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Sign in to an existing account' })).toHaveAttribute('href', '/login');
  expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
});
