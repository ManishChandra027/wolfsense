import { normalizeApiError, PublicApiError } from '../../lib/apiHandler.js';

const lockName = 'wolfsense-session';
const rotationMarker = 'wolfsense-refresh-interlock';
const waitMs = 25_000;

let channel;
let queue = Promise.resolve();

const busy = () => new PublicApiError({
  ...normalizeApiError(), code: 'SESSION_BUSY', message: 'Another session action is still running. Try again.',
});
export const hasSessionLocks = () => Boolean(globalThis.navigator?.locks?.request);

export function withSessionLock(work, mode = 'exclusive') {
  const signal = AbortSignal.timeout(waitMs);
  const manager = globalThis.navigator?.locks;
  if (manager?.request) {
    let acquired = false;
    return Promise.resolve().then(() => manager.request(lockName, { signal, mode }, () => {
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

export function clearRotationMarker() {
  try { globalThis.localStorage.removeItem(rotationMarker); } catch { /* Storage is optional for explicit actions. */ }
}

export function markRotation() {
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

export function notifyTabs() {
  try { channel?.postMessage('session-changed'); } catch { /* Tabs still verify cookies with the API. */ }
}

export function listenForSessionChanges(onChange) {
  let listener;
  try {
    if (typeof window.BroadcastChannel === 'function') {
      listener = new window.BroadcastChannel(lockName);
      listener.onmessage = ({ data }) => {
        if (data === 'session-changed') onChange();
      };
      channel = listener;
    }
  } catch { /* Backend confirmation still works without tab notifications. */ }
  return () => {
    if (channel === listener) channel = undefined;
    listener?.close();
  };
}
