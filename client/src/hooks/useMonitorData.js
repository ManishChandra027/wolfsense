import { useEffect, useState } from 'react';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useMonitorData(read) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    read(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ read, version, data }); },
      (error) => { if (!controller.signal.aborted) setResult({ read, version, failure: normalizeApiError(error) }); },
    );
    return () => controller.abort();
  }, [read, version]);

  const current = result?.read === read && result.version === version ? result : null;
  return { data: current?.data, failure: current?.failure, loading: !current, reload: () => setVersion((value) => value + 1) };
}
