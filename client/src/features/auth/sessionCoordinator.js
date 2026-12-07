import { store } from '../../app/store.js';
import { installSessionRecovery } from '../../lib/axios.js';
import { normalizeApiError, PublicApiError } from '../../lib/apiHandler.js';
import * as auth from '../../services/authService.js';
import { selectAuthStatus, selectAuthUser } from './authSelector.js';
import { sessionAuthenticated, sessionChecking, sessionEnded, sessionUnavailable } from './authSlice.js';

const lockName = 'wolfsense-session';
const rotationMarker = 'wolfsense-refresh-interlock';
const waitMs = 25_000;
const missingAccess = new Set(['AUTH_REQUIRED', 'ACCESS_TOKEN_EXPIRED']);
const rejectedSession = new Set([
  ...missingAccess, 'INVALID_ACCESS_TOKEN', 'SESSION_INVALID', 'REFRESH_REQUIRED',
  'INVALID_REFRESH_TOKEN', 'REFRESH_TOKEN_REUSED', 'SESSION_SIGN_IN_REQUIRED',
]);

let generation = 0;
let pendingMutations = 0;
let notificationPending = false;
let check;
let channel;
let queue = Promise.resolve();

const failure = (code, message, status = null) =>
  new PublicApiError({ ...normalizeApiError(), code, message, status });

const signInAgain = () => failure('SESSION_SIGN_IN_REQUIRED', 'Sign in again to continue.', 401);
const stale = () => failure('SESSION_CHANGED', 'Your session changed. Try this action again.');
const busy = () => failure('SESSION_BUSY', 'Another session action is still running. Try again.');
const currentUser = () => selectAuthUser(store.getState());
const isRejection = ({ code, status }) => status === 401 && rejectedSession.has(code);
const canRecover = ({ code, status }) => status === 401 && missingAccess.has(code);
const locks = () => globalThis.navigator?.locks;

function withSessionLock(work) {
  const signal = AbortSignal.timeout(waitMs);
  const manager = locks();
  if (manager?.request) {
    let acquired = false;
    return Promise.resolve().then(() => manager.request(lockName, { signal }, () => {
      acquired = true;
      return work();
    })).catch((error) => { throw acquired ? error : busy(); });
  }

  // This fallback serializes explicit actions within this tab only.
  return new Promise((resolve, reject) => {
    const abort = () => reject(busy());
    signal.addEventListener('abort', abort, { once: true });
    const waiting = queue.then(() => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) throw busy();
      return work();
    });
    queue = waiting.catch(() => {});
    waiting.then(resolve, reject);
  });
}

function clearRotationMarker() {
  try { globalThis.localStorage.removeItem(rotationMarker); } catch { /* Storage is optional for explicit actions. */ }
}

function markRotation() {
  // The interlock has no account/session data. Write it before the request so
  // even a closed tab or lost response cannot allow another tab to replay it.
  try {
    if (globalThis.localStorage.getItem(rotationMarker) !== null) return false;
    globalThis.localStorage.setItem(rotationMarker, '1');
    return globalThis.localStorage.getItem(rotationMarker) === '1';
  } catch {
    return false;
  }
}

function notifyTabs() {
  try { channel?.postMessage('session-changed'); } catch { /* Tabs still verify cookies with the API. */ }
}

function applyFailure(error) {
  store.dispatch(isRejection(normalizeApiError(error)) ? sessionEnded() : sessionUnavailable());
}

// Call while holding the origin lock. Every attempted rotation starts with
// /me, including a tab that was waiting for a different tab to finish.
async function readOrRefresh(allowRefresh, checkCurrent) {
  try {
    return (await auth.getMe()).user;
  } catch (error) {
    if (!canRecover(normalizeApiError(error)) || !allowRefresh) throw error;
  }

  checkCurrent();
  if (!locks()?.request || !markRotation()) throw signInAgain();
  try {
    const { user } = await auth.refresh();
    clearRotationMarker();
    notifyTabs();
    return user;
  } catch (error) {
    const normalized = normalizeApiError(error);
    if (isRejection(normalized) || normalized.status === 429) {
      clearRotationMarker();
      if (isRejection(normalized)) notifyTabs();
      throw error;
    }
    // A failed response proves nothing about rotation. Only recheck access;
    // leave the interlock in place until an explicit session change.
    try { return (await auth.getMe()).user; } catch { throw error; }
  }
}

export function restoreSession({ allowRefresh = true } = {}) {
  if (pendingMutations) return Promise.resolve(null);
  const observed = generation;
  if (check?.generation === observed) return check.promise;

  const promise = withSessionLock(async () => {
    if (observed !== generation) return null;
    const user = await readOrRefresh(allowRefresh, () => {
      if (observed !== generation) throw stale();
    });
    if (observed !== generation) return null;
    store.dispatch(sessionAuthenticated(user));
    return user;
  }).catch((error) => {
    if (observed === generation) applyFailure(error);
    return null;
  }).finally(() => {
    if (check?.promise === promise) check = undefined;
  });
  check = { generation: observed, promise };
  return promise;
}

function confirmOtherTab() {
  if (pendingMutations) {
    notificationPending = true;
    return;
  }
  generation += 1;
  store.dispatch(sessionChecking());
  void restoreSession({ allowRefresh: false });
}

export function startSession() {
  let listener;
  try {
    if (typeof window.BroadcastChannel === 'function') {
      listener = new window.BroadcastChannel(lockName);
      listener.onmessage = ({ data }) => {
        if (data === 'session-changed') confirmOtherTab();
      };
      channel = listener;
    }
  } catch { /* Backend confirmation still works without tab notifications. */ }
  void restoreSession();
  return () => {
    if (channel === listener) channel = undefined;
    listener?.close();
  };
}

async function changeSession(work, action, expectedUser = null) {
  const observed = ++generation;
  pendingMutations += 1;
  try {
    return await withSessionLock(async () => {
      if (observed !== generation) throw stale();
      // An active cookie may have switched accounts before this tab received
      // the notification. Never log out a different confirmed account.
      if (expectedUser) {
        try {
          const { user } = await auth.getMe();
          if (observed !== generation) throw stale();
          if (user.id !== expectedUser.id) {
            store.dispatch(sessionAuthenticated(user));
            throw stale();
          }
        } catch (error) {
          if (isRejection(normalizeApiError(error)) && observed === generation) store.dispatch(sessionEnded());
          throw error;
        }
      }
      if (observed !== generation) throw stale();
      const result = await work();
      clearRotationMarker();
      notifyTabs();
      if (observed !== generation) throw stale();
      store.dispatch(action(result));
      return result;
    });
  } finally {
    pendingMutations -= 1;
    if (!pendingMutations && notificationPending) {
      notificationPending = false;
      confirmOtherTab();
    } else if (!pendingMutations && selectAuthStatus(store.getState()) === 'unknown') {
      void restoreSession({ allowRefresh: false });
    }
  }
}

export const signIn = (values) => changeSession(() => auth.login(values), ({ user }) => sessionAuthenticated(user));
export function signOut() {
  const user = currentUser();
  if (!user) return Promise.reject(stale());
  if (!locks()?.request) {
    return Promise.reject(failure('SESSION_LOCK_UNAVAILABLE', 'Account sign-out requires a browser with Web Locks.'));
  }
  return changeSession(auth.logout, sessionEnded, user);
}
export const submitPasswordReset = (values) => changeSession(() => auth.resetPassword(values), sessionEnded);
export const exchangeResetOtp = (values) => withSessionLock(() => auth.verifyResetOtp(values));

function capture() {
  const user = currentUser();
  return user ? { userId: user.id, generation } : null;
}

function isCurrent(snapshot) {
  if (!snapshot || snapshot.generation !== generation || pendingMutations ||
      currentUser()?.id !== snapshot.userId) throw stale();
}

async function confirmAccount(snapshot, allowRefresh, preserveOnTransient = false) {
  isCurrent(snapshot);
  let user;
  try {
    user = await readOrRefresh(allowRefresh, () => isCurrent(snapshot));
  } catch (error) {
    if (snapshot.generation === generation && (!preserveOnTransient || isRejection(normalizeApiError(error)))) {
      applyFailure(error);
    }
    throw error;
  }
  isCurrent(snapshot);
  store.dispatch(sessionAuthenticated(user));
  isCurrent(snapshot);
}

export function runForMonitorAccount(userId, work, signal) {
  const snapshot = capture();
  if (!snapshot || snapshot.userId !== userId) return Promise.reject(stale());
  if (!locks()?.request) {
    return Promise.reject(failure('SESSION_LOCK_UNAVAILABLE', 'Monitor management requires a browser with Web Locks.'));
  }
  return withSessionLock(async () => {
    if (signal?.aborted) throw stale();
    await confirmAccount(snapshot, true, true);
    if (signal?.aborted) throw stale();
    try {
      const result = await work();
      isCurrent(snapshot);
      return result;
    } catch (error) {
      isCurrent(snapshot);
      if (canRecover(normalizeApiError(error))) {
        await confirmAccount(snapshot, true, true);
        throw failure('SESSION_RESTORED', 'Session restored. Submit your action again if needed.');
      }
      if (isRejection(normalizeApiError(error))) applyFailure(error);
      throw error;
    }
  });
}

export function requestEmailCode() {
  const snapshot = capture();
  return withSessionLock(async () => {
    await confirmAccount(snapshot, true);
    const result = await auth.sendVerificationOtp();
    if (result.alreadyVerified) await confirmAccount(snapshot, false);
    isCurrent(snapshot);
    return result;
  });
}

export function confirmEmailCode(values) {
  const snapshot = capture();
  return withSessionLock(async () => {
    await confirmAccount(snapshot, true);
    const result = await auth.verifyEmail(values);
    isCurrent(snapshot);
    if (result.user.id !== snapshot.userId) throw stale();
    store.dispatch(sessionAuthenticated(result.user));
    notifyTabs();
    return result;
  });
}

function runAccountSettings(userId, work) {
  const snapshot = capture();
  if (!snapshot || snapshot.userId !== userId) return Promise.reject(stale());
  if (!locks()?.request) {
    return Promise.reject(failure('SESSION_LOCK_UNAVAILABLE', 'Account changes require a browser with Web Locks.'));
  }
  return withSessionLock(async () => {
    await confirmAccount(snapshot, true, true);
    try {
      return await work(snapshot);
    } catch (error) {
      isCurrent(snapshot);
      if (isRejection(normalizeApiError(error))) applyFailure(error);
      throw error;
    }
  });
}

function ambiguous(error) {
  const { status } = normalizeApiError(error);
  return status === null || status >= 500;
}

export function saveProfile(userId, values) {
  return runAccountSettings(userId, async (snapshot) => {
    let result;
    try {
      result = await auth.updateProfile(values);
      if (result.user.id !== userId || !result.user.isEmailVerified) throw stale();
    } catch (error) {
      isCurrent(snapshot);
      if (!ambiguous(error)) throw error;
      const { user } = await auth.getMe().catch((confirmationError) => {
        if (isRejection(normalizeApiError(confirmationError))) throw confirmationError;
        throw failure('PROFILE_UPDATE_UNCONFIRMED', 'Could not confirm the profile update. Review your saved name before trying again.');
      });
      isCurrent(snapshot);
      store.dispatch(sessionAuthenticated(user));
      isCurrent(snapshot);
      if (user.fullName !== values.fullName) {
        throw failure('PROFILE_UPDATE_UNCONFIRMED', 'Could not confirm the profile update. Review your saved name before trying again.');
      }
      result = { user, message: 'Profile updated successfully.' };
    }
    isCurrent(snapshot);
    store.dispatch(sessionAuthenticated(result.user));
    notifyTabs();
    return result;
  });
}

export function submitPasswordChange(userId, values) {
  return runAccountSettings(userId, async (snapshot) => {
    let result;
    let confirmed = true;
    try {
      result = await auth.changePassword(values);
    } catch (error) {
      isCurrent(snapshot);
      if (!ambiguous(error)) throw error;
      const user = await auth.getMe().then((result) => result.user).catch((confirmationError) => {
        if (isRejection(normalizeApiError(confirmationError))) return null;
        throw failure('PASSWORD_CHANGE_UNCONFIRMED', 'Could not confirm the password change. Sign in again to verify which password works.');
      });
      isCurrent(snapshot);
      if (user) {
        store.dispatch(sessionAuthenticated(user));
        isCurrent(snapshot);
        throw failure('PASSWORD_CHANGE_UNCONFIRMED', 'Could not confirm the password change. Sign in again before trying another change.');
      }
      confirmed = false;
    }
    clearRotationMarker();
    notifyTabs();
    isCurrent(snapshot);
    generation += 1;
    store.dispatch(sessionEnded());
    return { ...result, confirmed };
  });
}

installSessionRecovery({
  capture,
  isCurrent,
  reject(snapshot, error) {
    isCurrent(snapshot);
    if (isRejection(normalizeApiError(error))) store.dispatch(sessionEnded());
  },
  async retry(snapshot, replay) {
    isCurrent(snapshot);
    const user = await restoreSession();
    if (!user || user.id !== snapshot.userId) throw stale();
    return withSessionLock(async () => {
      await confirmAccount(snapshot, false);
      return replay();
    });
  },
});
