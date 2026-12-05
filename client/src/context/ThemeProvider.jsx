import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { ThemeContext } from './ThemeContext.js';

const storageKey = 'wolfsense-theme';
const colorSchemeQuery = '(prefers-color-scheme: dark)';
const preferences = ['light', 'dark', 'system'];

function readPreference() {
  try {
    const stored = window.localStorage.getItem(storageKey);
    return preferences.includes(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

function readSystemTheme() {
  return window.matchMedia?.(colorSchemeQuery).matches ? 'dark' : 'light';
}

function subscribeToSystemTheme(onChange) {
  const query = window.matchMedia?.(colorSchemeQuery);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

export default function ThemeProvider({ children }) {
  const [preference, updatePreference] = useState(readPreference);
  const systemTheme = useSyncExternalStore(subscribeToSystemTheme, readSystemTheme);
  const resolvedTheme = preference === 'system' ? systemTheme : preference;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  function setPreference(next) {
    if (!preferences.includes(next)) return;
    updatePreference(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // The choice still applies for the current page when storage is blocked.
    }
  }

  return (
    <ThemeContext.Provider value={{ preference, resolvedTheme, setPreference }}>
      {children}
    </ThemeContext.Provider>
  );
}
