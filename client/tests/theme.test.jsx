import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ThemeSwitcher from '../src/components/common/ThemeSwitcher.jsx';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { useTheme } from '../src/hooks/useTheme.js';

const key = 'wolfsense-theme';
const startup = readFileSync('public/theme-init.js', 'utf8');
let media;
let listeners;

function changeSystemTheme(matches) {
  media.matches = matches;
  act(() => listeners.forEach((listener) => listener()));
}

function ThemeExample() {
  const { preference, resolvedTheme } = useTheme();
  return (
    <>
      <output>{preference} resolves to {resolvedTheme}</output>
      <ThemeSwitcher />
    </>
  );
}

function renderTheme() {
  return render(<StrictMode><ThemeProvider><ThemeExample /></ThemeProvider></StrictMode>);
}

function runStartup() {
  runInNewContext(startup, { window, document });
}

beforeEach(() => {
  window.localStorage.removeItem(key);
  listeners = new Set();
  media = {
    matches: false,
    addEventListener: vi.fn((_event, listener) => listeners.add(listener)),
    removeEventListener: vi.fn((_event, listener) => listeners.delete(listener)),
  };
  vi.stubGlobal('matchMedia', vi.fn(() => media));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(key);
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.removeProperty('color-scheme');
});

it.each([
  [null, true, 'system', 'dark'],
  ['light', true, 'light', 'light'],
  ['dark', false, 'dark', 'dark'],
  ['system', false, 'system', 'light'],
  ['broken', true, 'system', 'dark'],
])('matches early startup and React for stored preference %s', (stored, systemDark, preference, resolved) => {
  if (stored !== null) window.localStorage.setItem(key, stored);
  media.matches = systemDark;

  runStartup();
  expect(document.documentElement).toHaveAttribute('data-theme', resolved);
  expect(document.documentElement.style.colorScheme).toBe(resolved);
  renderTheme();
  expect(screen.getByText(`${preference} resolves to ${resolved}`)).toBeVisible();
  expect(document.documentElement).toHaveAttribute('data-theme', resolved);
  expect(window.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
});

it('changes theme from the keyboard and persists the choice across mounts', async () => {
  const user = userEvent.setup();
  const first = renderTheme();
  const system = screen.getByRole('radio', { name: 'System' });
  const dark = screen.getByRole('radio', { name: 'Dark' });
  await user.tab();
  expect(system).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(dark).toBeChecked();
  expect(dark).toHaveFocus();
  expect(window.localStorage.getItem(key)).toBe('dark');
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  first.unmount();
  renderTheme();
  expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
});

it('tracks system changes and honors an explicit preference', async () => {
  const user = userEvent.setup();
  renderTheme();
  changeSystemTheme(true);
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  await user.click(screen.getByRole('radio', { name: 'Light' }));
  changeSystemTheme(false);
  changeSystemTheme(true);
  expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  await user.click(screen.getByRole('radio', { name: 'System' }));
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  expect(window.localStorage.getItem(key)).toBe('system');
});

it('falls back safely and allows page-local changes when storage is blocked', async () => {
  const user = userEvent.setup();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  media.matches = true;
  runStartup();
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  renderTheme();
  expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
  await user.click(screen.getByRole('radio', { name: 'Light' }));
  expect(screen.getByText('light resolves to light')).toBeVisible();
  expect(document.documentElement.style.colorScheme).toBe('light');
});

it('keeps one system listener through StrictMode and releases it on unmount', () => {
  const view = renderTheme();
  expect(listeners.size).toBe(1);
  view.unmount();
  expect(listeners.size).toBe(0);
  expect(media.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
});
