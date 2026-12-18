import { useEffect, useState } from 'react';
import { useCountdown } from './useCountdown.js';

// Keep addresses and codes out of browser storage.
async function timerKey(scope) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
  return 'wolfsense-otp-' + btoa(String.fromCharCode(...new Uint8Array(hash)));
}

export function useOtpCooldown(purpose, account, initialDeadline = 0) {
  const scope = purpose + ':' + account.trim().toLowerCase();
  const [timer, setTimer] = useState(null);
  const { seconds, start } = useCountdown();

  useEffect(() => {
    let cancelled = false;
    let key;
    function restore(event) {
      if (event && event.key !== key) return;
      let deadline = initialDeadline;
      try {
        const saved = key && Number(localStorage.getItem(key));
        if (saved > deadline) deadline = saved;
        if (key && deadline <= Date.now()) localStorage.removeItem(key);
        else if (key && deadline > saved) localStorage.setItem(key, String(deadline));
      } catch { /* The in-page countdown still works without storage. */ }
      start((deadline - Date.now()) / 1000);
    }
    timerKey(scope).catch(() => null).then((value) => {
      if (cancelled) return;
      key = value;
      restore();
      setTimer({ key, scope });
      window.addEventListener('storage', restore);
    });
    return () => {
      cancelled = true;
      window.removeEventListener('storage', restore);
    };
  }, [scope, initialDeadline, start]);

  function begin(duration = 60) {
    start(duration);
    try {
      if (timer?.key) localStorage.setItem(timer.key, String(Date.now() + duration * 1000));
    } catch { /* Storage is optional. */ }
  }

  return { seconds, disabled: timer?.scope !== scope || seconds > 0, start: begin };
}
