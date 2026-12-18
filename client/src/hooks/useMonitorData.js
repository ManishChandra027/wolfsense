import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useMonitorData(read, { respectRetryAfter = false, autoRefresh = false } = {}) {
  const [version, setVersion] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const [expiredDeadline, setExpiredDeadline] = useState(0);
  const retryAt = useRef(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const run = () => read(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ read, version, data }); },
      (error) => {
        if (controller.signal.aborted) return;
        const failure = normalizeApiError(error);
        const deadline = respectRetryAfter && failure.retryAfterSeconds > 0 ? Date.now() + failure.retryAfterSeconds * 1000 : 0;
        retryAt.current = deadline;
        setResult({ read, version, failure, deadline });
      },
    );
    const delay = retryAt.current - Date.now();
    const timer = delay > 0 ? setTimeout(run, delay) : null;
    if (timer === null) run();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [read, version, respectRetryAfter, refresh]);

  const current = result?.read === read && result.version === version ? result : null;
  // Keep the current snapshot visible while fetching the next one.
  useEffect(() => {
    if (!autoRefresh || !current?.data) return;
    const timer = setInterval(() => {
      if (!document.hidden) setRefresh((value) => value + 1);
    }, 60_000);
    return () => clearInterval(timer);
  }, [autoRefresh, current]);
  const deadline = result?.deadline ?? 0;
  useEffect(() => {
    if (!deadline) return;
    const timer = setTimeout(() => setExpiredDeadline(deadline), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);

  const waiting = deadline > 0 && deadline !== expiredDeadline;
  return { data: current?.data, failure: waiting ? result?.failure : current?.failure, loading: !current && !waiting, reload, waiting };
}
