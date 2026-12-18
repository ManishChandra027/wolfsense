import { useCallback, useEffect, useState } from 'react';

export function useCountdown() {
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1_000));

  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1_000, Math.max(0, deadline - Date.now())));
    return () => clearTimeout(timer);
  }, [deadline, now, seconds]);

  const start = useCallback((duration) => {
    const started = Date.now();
    setNow(started);
    setDeadline(started + Math.max(0, duration ?? 0) * 1_000);
  }, []);

  return { seconds, start };
}
