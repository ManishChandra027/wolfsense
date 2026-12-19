import { render, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  getMe: vi.fn(), refresh: vi.fn(), login: vi.fn(), logout: vi.fn(), resetPassword: vi.fn(),
  verifyResetOtp: vi.fn(), sendVerificationOtp: vi.fn(), verifyEmail: vi.fn(),
}));
vi.mock('../src/services/authService.js', () => auth);

const user = { id: 'a', email: 'a@example.test', fullName: 'Example User', isEmailVerified: true };
const other = { ...user, id: 'b', email: 'b@example.test' };
let session, store, api, PublicApiError, sessionAuthenticated, lock;

function failure(code, status = 401, kind = 'http') {
  return new PublicApiError({ message: 'Safe public message', code, status, kind, details: [] });
}

function rejectedRequest(config, code = 'ACCESS_TOKEN_EXPIRED') {
  throw new AxiosError('Request refused', 'ERR_BAD_REQUEST', config, {}, {
    status: 401, config, data: { success: false, code, message: 'Session error' }, headers: {},
  });
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  localStorage.clear();
  let next = Promise.resolve();
  lock = vi.fn((_name, _options, work) => {
    const pending = next.then(work);
    next = pending.catch(() => {});
    return pending;
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  vi.stubGlobal('BroadcastChannel', undefined);
  ({ store } = await import('../src/app/store.js'));
  ({ api } = await import('../src/lib/axios.js'));
  ({ PublicApiError } = await import('../src/lib/apiHandler.js'));
  ({ sessionAuthenticated } = await import('../src/features/auth/authSlice.js'));
  session = await import('../src/features/auth/sessionCoordinator.js');
  auth.getMe.mockResolvedValue({ user });
  auth.refresh.mockResolvedValue({ user });
  auth.login.mockResolvedValue({ user: other });
  auth.logout.mockResolvedValue({ message: 'Logged out' });
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('restores public account data without putting extra response fields in Redux', async () => {
  auth.getMe.mockResolvedValue({ user: { ...user, accessToken: 'private', password: 'private' } });
  await session.restoreSession();
  expect(store.getState().auth).toEqual({ status: 'authenticated', user });
  expect(auth.refresh).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it.each([
  ['SESSION_INVALID', 401, 'unauthenticated'],
  ['REFRESH_TOKEN_REUSED', 401, 'unauthenticated'],
  [null, null, 'unavailable'],
  ['RATE_LIMITED', 429, 'unavailable'],
  ['INTERNAL_SERVER_ERROR', 500, 'unavailable'],
])('classifies %s correctly without refreshing a non-eligible /me error', async (code, status, expected) => {
  auth.getMe.mockRejectedValue(failure(code, status, status ? 'http' : 'network'));
  await session.restoreSession();
  expect(store.getState().auth).toEqual({ status: expected, user: null });
  expect(auth.refresh).not.toHaveBeenCalled();
});

it('lets concurrent restoration and StrictMode share exactly one rotation', async () => {
  auth.getMe.mockRejectedValueOnce(failure('AUTH_REQUIRED'));
  const { default: AuthBootstrap } = await import('../src/features/auth/AuthBootstrap.jsx');
  render(<StrictMode><AuthBootstrap /></StrictMode>);
  const first = session.restoreSession();
  expect(session.restoreSession()).toBe(first);
  await first;
  expect(auth.refresh).toHaveBeenCalledOnce();
  expect(lock).toHaveBeenCalledOnce();
  expect(store.getState().auth.user).toEqual(user);
});

it('checks /me after acquiring the cross-tab lock and reuses another tab’s access', async () => {
  const blocked = Promise.withResolvers();
  lock.mockImplementationOnce(async (_name, _options, work) => {
    await blocked.promise;
    return work();
  });
  const result = session.restoreSession();
  await waitFor(() => expect(lock).toHaveBeenCalledOnce());
  expect(auth.getMe).not.toHaveBeenCalled();
  blocked.resolve();
  expect(await result).toEqual(user);
  expect(auth.refresh).not.toHaveBeenCalled();
});

it('keeps explicit actions queued after an earlier failure without Web Locks', async () => {
  vi.stubGlobal('navigator', {});
  const pending = Promise.withResolvers();
  auth.verifyResetOtp.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ expiresIn: 60 });
  const first = session.exchangeResetOtp({});
  const second = session.exchangeResetOtp({});
  await waitFor(() => expect(auth.verifyResetOtp).toHaveBeenCalledOnce());
  pending.reject(failure('INVALID_OTP', 400));
  await expect(first).rejects.toMatchObject({ publicError: { code: 'INVALID_OTP' } });
  await expect(second).resolves.toEqual({ expiresIn: 60 });
});

it('does not dispatch a monitor write if lock acquisition fails or confirmation is cancelled', async () => {
  store.dispatch(sessionAuthenticated(user));
  const write = vi.fn();
  lock.mockRejectedValueOnce(new Error('lock failed'));
  await expect(session.runForMonitorAccount(user.id, write)).rejects.toMatchObject({ publicError: { code: 'SESSION_BUSY' } });
  expect(auth.getMe).not.toHaveBeenCalled();
  const controller = new AbortController();
  auth.getMe.mockImplementationOnce(async () => {
    controller.abort();
    return { user };
  });
  await expect(session.runForMonitorAccount(user.id, write, controller.signal)).rejects.toThrow('session changed');
  expect(write).not.toHaveBeenCalled();
});

it('never rotates automatically without Web Locks', async () => {
  vi.stubGlobal('navigator', {});
  auth.getMe.mockRejectedValue(failure('ACCESS_TOKEN_EXPIRED'));
  await session.restoreSession();
  expect(store.getState().auth.status).toBe('unauthenticated');
  expect(auth.refresh).not.toHaveBeenCalled();
  await session.signIn({ email: other.email, password: 'test' });
  expect(store.getState().auth.user).toEqual(other);
});

it('uses only /me after ambiguous refresh and shares the safety interlock on reload', async () => {
  auth.getMe.mockRejectedValue(failure('ACCESS_TOKEN_EXPIRED'));
  auth.refresh.mockRejectedValue(failure(null, null, 'timeout'));
  await session.restoreSession();
  expect(auth.getMe).toHaveBeenCalledTimes(2);
  expect(store.getState().auth.status).toBe('unavailable');
  expect(Object.values(localStorage)).toEqual(['1']);

  vi.resetModules();
  const reloaded = await import('../src/features/auth/sessionCoordinator.js');
  await reloaded.restoreSession();
  expect(auth.refresh).toHaveBeenCalledOnce();
  await reloaded.signIn({ email: other.email, password: 'test' });
  expect(localStorage.length).toBe(0);
});

it('allows parallel monitor reads under shared locks and drops a late result after logout starts', async () => {
  store.dispatch(sessionAuthenticated(user));
  lock.mockImplementation((_name, _options, work) => work());
  const slow = Promise.withResolvers();
  const first = session.runForMonitorAccount(user.id, () => slow.promise, undefined, true);
  const second = session.runForMonitorAccount(user.id, async () => 'history', undefined, true);
  await expect(second).resolves.toBe('history');
  expect(lock.mock.calls.map(([, options]) => options.mode)).toEqual(['shared', 'shared']);
  expect(auth.getMe).not.toHaveBeenCalled();
  const logout = session.signOut();
  slow.resolve('old data');
  await expect(first).rejects.toMatchObject({ publicError: { code: 'SESSION_CHANGED' } });
  await logout;
  expect(store.getState().auth.user).toBeNull();
});

it('releases shared locks, rotates once and replays concurrent expired monitor reads once each', async () => {
  store.dispatch(sessionAuthenticated(user));
  auth.getMe.mockRejectedValueOnce(failure('ACCESS_TOKEN_EXPIRED'));
  const read = () => vi.fn().mockRejectedValueOnce(failure('ACCESS_TOKEN_EXPIRED')).mockResolvedValue('ok');
  const reads = [read(), read()];
  await expect(Promise.all(reads.map((work) => session.runForMonitorAccount(user.id, work, undefined, true))))
    .resolves.toEqual(['ok', 'ok']);
  expect(auth.refresh).toHaveBeenCalledOnce();
  expect(auth.getMe).toHaveBeenCalledOnce();
  expect(lock.mock.calls.map(([, options]) => options.mode)).toEqual(['shared', 'shared', 'exclusive', 'shared', 'shared']);
  for (const work of reads) expect(work).toHaveBeenCalledTimes(2);
});

it('never replays a monitor read after recovery discovers another account', async () => {
  store.dispatch(sessionAuthenticated(user));
  auth.getMe.mockResolvedValue({ user: other });
  const read = vi.fn().mockRejectedValue(failure('ACCESS_TOKEN_EXPIRED'));
  await expect(session.runForMonitorAccount(user.id, read, undefined, true)).rejects.toThrow('session changed');
  expect(read).toHaveBeenCalledOnce();
  expect(store.getState().auth.user).toEqual(other);
});

it('deduplicates refresh for concurrent eligible reads and retries each read at most once', async () => {
  store.dispatch(sessionAuthenticated(user));
  auth.getMe.mockRejectedValueOnce(failure('ACCESS_TOKEN_EXPIRED'));
  const adapter = vi.fn(async (config) => rejectedRequest(config));
  const settled = await Promise.allSettled([
    api.get('/protected/example', { sessionRecovery: true, adapter }),
    api.get('/protected/example', { sessionRecovery: true, adapter }),
  ]);
  expect(settled.every((result) => result.status === 'rejected')).toBe(true);
  // The first failed replay can end the session before a second queued replay.
  expect(adapter.mock.calls.filter(([config]) => config.sessionRetried).length).toBeLessThanOrEqual(2);
  expect(adapter.mock.calls.filter(([config]) => config.sessionRetried).length).toBeGreaterThan(0);
  expect(auth.refresh).toHaveBeenCalledOnce();
});

it.each(['/auth/login', '/auth/verify-reset-otp', '/auth/me'])('excludes %s from intercepted refresh', async (url) => {
  store.dispatch(sessionAuthenticated(user));
  const adapter = vi.fn(async (config) => rejectedRequest(config));
  await expect(api.get(url, { sessionRecovery: true, adapter })).rejects.toThrow('Request refused');
  expect(adapter).toHaveBeenCalledOnce();
  expect(auth.refresh).not.toHaveBeenCalled();
});

it('does not replay a read after the account changed', async () => {
  store.dispatch(sessionAuthenticated(user));
  auth.getMe.mockResolvedValue({ user: other });
  const adapter = vi.fn(async (config) => rejectedRequest(config));
  await expect(api.get('/protected/example', { sessionRecovery: true, adapter })).rejects.toThrow('session changed');
  expect(store.getState().auth.user).toEqual(other);
  expect(adapter).toHaveBeenCalledOnce();
});

it('ignores a stale restoration when logout has started and preserves session on failed logout', async () => {
  store.dispatch(sessionAuthenticated(user));
  const late = Promise.withResolvers();
  auth.getMe.mockReturnValueOnce(late.promise);
  const restoration = session.restoreSession();
  await waitFor(() => expect(auth.getMe).toHaveBeenCalledOnce());
  const logout = session.signOut();
  late.resolve({ user });
  expect(await restoration).toBeNull();
  await logout;
  expect(store.getState().auth.status).toBe('unauthenticated');

  store.dispatch(sessionAuthenticated(user));
  auth.logout.mockRejectedValueOnce(failure('INTERNAL_SERVER_ERROR', 500));
  await expect(session.signOut()).rejects.toThrow('Safe public message');
  expect(store.getState().auth.user).toEqual(user);
});

it.each(['AUTH_REQUIRED', 'ACCESS_TOKEN_EXPIRED', 'SESSION_INVALID'])('requires confirmation before remote sign-out (%s)', async (code) => {
  store.dispatch(sessionAuthenticated(user));
  auth.getMe.mockRejectedValueOnce(failure(code));
  await expect(session.signOut()).rejects.toMatchObject({ publicError: { code } });
  expect(auth.logout).not.toHaveBeenCalled();
  expect(auth.refresh).not.toHaveBeenCalled();
  expect(store.getState().auth.status).toBe('unauthenticated');
});

it('does not send remote sign-out without browser coordination', async () => {
  store.dispatch(sessionAuthenticated(user));
  vi.stubGlobal('navigator', {});
  await expect(session.signOut()).rejects.toMatchObject({ publicError: { code: 'SESSION_LOCK_UNAVAILABLE' } });
  expect(auth.logout).not.toHaveBeenCalled();
});

it('treats a broadcast only as a prompt to confirm the session from the server', async () => {
  const broadcast = { close: vi.fn(), postMessage: vi.fn() };
  vi.stubGlobal('BroadcastChannel', function () { return broadcast; });
  const stop = session.startSession();
  await session.restoreSession();
  broadcast.onmessage({ data: { user: other } });
  expect(auth.getMe).toHaveBeenCalledOnce();
  auth.getMe.mockRejectedValueOnce(failure('AUTH_REQUIRED'));
  broadcast.onmessage({ data: 'session-changed' });
  await waitFor(() => expect(store.getState().auth.status).toBe('unauthenticated'));
  expect(auth.refresh).not.toHaveBeenCalled();
  stop();
  expect(broadcast.close).toHaveBeenCalledOnce();
});
