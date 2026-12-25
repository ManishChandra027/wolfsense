import { store } from '../../app/store.js';
import { installSessionRecovery } from '../../lib/axios.js';
import { normalizeApiError, PublicApiError } from '../../lib/apiHandler.js';
import * as auth from '../../services/authService.js';
import { selectAuthStatus, selectAuthUser } from './authSelector.js';
import { sessionAuthenticated, sessionChecking, sessionEnded, sessionUnavailable } from './authSlice.js';
import {
  clearRotationMarker, hasSessionLocks, listenForSessionChanges, markRotation, notifyTabs, withSessionLock,
} from './sessionBrowser.js';

const missingAccess = new Set(['AUTH_REQUIRED', 'ACCESS_TOKEN_EXPIRED']);
const rejectedSession = new Set([
  ...missingAccess, 'INVALID_ACCESS_TOKEN', 'SESSION_INVALID', 'REFRESH_REQUIRED',
  'INVALID_REFRESH_TOKEN', 'REFRESH_TOKEN_REUSED', 'SESSION_SIGN_IN_REQUIRED',
]);

let generation = 0;
let pendingMutations = 0;
let notificationPending = false;
let check;

const failure = (code, message, status = null) =>
  new PublicApiError({ ...normalizeApiError(), code, message, status });

const signInAgain = () => failure('SESSION_SIGN_IN_REQUIRED', 'Sign in again to continue.', 401);
const stale = () => failure('SESSION_CHANGED', 'Your session changed. Try this action again.');
const currentUser = () => selectAuthUser(store.getState());
const isRejection = ({ code, status }) => status === 401 && rejectedSession.has(code);
const canRecover = ({ code, status }) => status === 401 && missingAccess.has(code);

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
  if (!hasSessionLocks() || !markRotation()) throw signInAgain();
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
  const stop = listenForSessionChanges(confirmOtherTab);
  void restoreSession();
  return stop;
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
  if (!hasSessionLocks()) {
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

async function readForAccount(snapshot, work, signal, retried = false) {
  try {
    return await withSessionLock(async () => {
      isCurrent(snapshot);
      if (signal?.aborted) throw stale();
      const result = await work();
      isCurrent(snapshot);
      return result;
    }, 'shared');
  } catch (error) {
    isCurrent(snapshot);
    if (signal?.aborted) throw stale();
    const failure = normalizeApiError(error);
    // Release the shared lock before recovery takes the exclusive rotation lock.
    if (failure.status === 409 && failure.code === 'SESSION_CHANGED') {
      await restoreSession({ allowRefresh: false });
      throw stale();
    }
    if (!retried && canRecover(failure)) {
      await restoreSession();
      isCurrent(snapshot);
      return readForAccount(snapshot, work, signal, true);
    }
    if (isRejection(failure)) applyFailure(error);
    throw error;
  }
}

function withConfirmedWrite(snapshot, work, { signal, restoreOnExpiry = false } = {}) {
  return withSessionLock(async () => {
    if (signal?.aborted) throw stale();
    await confirmAccount(snapshot, true, true);
    if (signal?.aborted) throw stale();
    try {
      return await work(snapshot);
    } catch (error) {
      isCurrent(snapshot);
      const normalized = normalizeApiError(error);
      if (normalized.code === 'MONITORING_DISABLED') {
        store.dispatch(sessionAuthenticated({ ...currentUser(), monitoringEnabled: false }));
      }
      if (normalized.code === 'ACCOUNT_SUSPENDED') {
        store.dispatch(sessionAuthenticated({ ...currentUser(), isSuspended: true }));
      }
      if (restoreOnExpiry && canRecover(normalized)) {
        // Confirm the session, but never replay a mutation.
        await confirmAccount(snapshot, true, true);
        throw failure('SESSION_RESTORED', 'Session restored. Submit your action again if needed.');
      }
      if (isRejection(normalized)) applyFailure(error);
      throw error;
    }
  });
}

export function runForMonitorAccount(userId, work, signal, readOnly = false) {
  const snapshot = capture();
  if (!snapshot || snapshot.userId !== userId) return Promise.reject(stale());
  if (!hasSessionLocks()) {
    return Promise.reject(failure('SESSION_LOCK_UNAVAILABLE', 'Monitor management requires a browser with Web Locks.'));
  }
  if (readOnly) return readForAccount(snapshot, work, signal);
  return withConfirmedWrite(snapshot, async () => {
    const result = await work();
    isCurrent(snapshot);
    return result;
  }, { signal, restoreOnExpiry: true });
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
  if (!hasSessionLocks()) {
    return Promise.reject(failure('SESSION_LOCK_UNAVAILABLE', 'Account changes require a browser with Web Locks.'));
  }
  return withConfirmedWrite(snapshot, work);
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
