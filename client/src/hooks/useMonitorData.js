import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { MonitorLive } from './useMonitorLive.js';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useMonitorData(read, { respectRetryAfter = false, autoRefresh = false, liveUpdates = autoRefresh, monitorId } = {}) {
  const { live, listeners } = useContext(MonitorLive);
  const inFlight = useRef(null);
  const [version, setVersion] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [expiredDeadline, setExpiredDeadline] = useState(0);
  const retryAt = useRef(0);
  const pending = useRef(false);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    pending.current = true;
    const run = () => {
      inFlight.current = read(controller.signal);
      return inFlight.current.then(
        (data) => {
          if (controller.signal.aborted) return;
          pending.current = false;
          setResult({ read, version, data });
        },
        (error) => {
          if (controller.signal.aborted) return;
          pending.current = false;
          const failure = normalizeApiError(error);
          const deadline = respectRetryAfter && failure.retryAfterSeconds > 0 ? Date.now() + failure.retryAfterSeconds * 1000 : 0;
          retryAt.current = deadline;
          const transient = failure.status === 429 || failure.status >= 500 ||
            (failure.status === null && !failure.code?.startsWith('SESSION_'));
          setResult((previous) => {
            if (transient && previous?.data && previous.read === read && previous.version === version) {
              return { ...previous, deadline, warning: 'Refresh failed. Showing the last available data.' };
            }
            return { read, version, failure, deadline };
          });
        },
      );
    };
    const delay = retryAt.current - Date.now();
    const timer = delay > 0 ? setTimeout(run, delay) : null;
    if (timer === null) run();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [read, version, respectRetryAfter, refresh]);

  const current = result?.read === read && result.version === version ? result : null;
  useEffect(() => {
    if (!listeners || !liveUpdates) return;
    let timer;
    let disposed = false;
    let hidden = false;
    let syncing = false;
    async function sync() {
      if (document.hidden) {
        hidden = true;
        timer = undefined;
        return;
      }
      if (syncing) return;
      syncing = true;
      hidden = false;
      // A read begun before the commit may be stale. Finish it before the
      // trailing read. Changing filters or a manual reload cancels this work.
      await inFlight.current?.catch(() => {});
      if (!disposed) setRefresh((value) => value + 1);
      syncing = false;
      timer = undefined;
    }
    function changed(id) {
      if (id && monitorId && id !== monitorId) return;
      if (!id) {
        clearTimeout(timer);
        void sync();
      } else if (!timer) {
        timer = setTimeout(sync, 450);
      }
    }
    function visible() {
      if (!document.hidden && hidden) void sync();
    }
    listeners.add(changed);
    document.addEventListener('visibilitychange', visible);
    return () => {
      disposed = true;
      clearTimeout(timer);
      listeners.delete(changed);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [listeners, liveUpdates, monitorId, read, version]);

  // Keep the current snapshot visible while fetching the next one.
  useEffect(() => {
    if (live || !autoRefresh || !current?.data) return;
    const timer = setInterval(() => {
      if (!document.hidden && !pending.current) setRefresh((value) => value + 1);
    }, 60_000);
    return () => clearInterval(timer);
  }, [autoRefresh, current, live]);
  const deadline = result?.deadline ?? 0;
  useEffect(() => {
    if (!deadline) return;
    const timer = setTimeout(() => setExpiredDeadline(deadline), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);

  const waiting = deadline > 0 && deadline !== expiredDeadline;
  return { data: current?.data, warning: current?.warning, failure: waiting ? result?.failure : current?.failure,
    loading: !current && !waiting, reload, waiting };
}
