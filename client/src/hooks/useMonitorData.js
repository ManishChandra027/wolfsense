import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useMonitorData(read, { respectRetryAfter = false } = {}) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState(null);
  const [expiredDeadline, setExpiredDeadline] = useState(0);
  const retryAt = useRef(0);
  const deferredReload = useRef(null);

  const reload = useCallback(() => {
    clearTimeout(deferredReload.current);
    const delay = retryAt.current - Date.now();
    if (delay > 0) {
      deferredReload.current = setTimeout(() => setVersion((value) => value + 1), delay);
    } else {
      setVersion((value) => value + 1);
    }
  }, []);

  useEffect(() => () => clearTimeout(deferredReload.current), []);

  useEffect(() => {
    const controller = new AbortController();
    read(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ read, version, data }); },
      (error) => {
        if (controller.signal.aborted) return;
        const failure = normalizeApiError(error);
        const deadline = respectRetryAfter && failure.retryAfterSeconds > 0 ? Date.now() + failure.retryAfterSeconds * 1000 : 0;
        retryAt.current = deadline;
        setResult({ read, version, failure, deadline });
      },
    );
    return () => controller.abort();
  }, [read, version, respectRetryAfter]);

  const current = result?.read === read && result.version === version ? result : null;
  const deadline = current?.deadline ?? 0;
  useEffect(() => {
    if (!deadline) return;
    const timer = setTimeout(() => setExpiredDeadline(deadline), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);

  return { data: current?.data, failure: current?.failure, loading: !current, reload, waiting: deadline > 0 && deadline !== expiredDeadline };
}
