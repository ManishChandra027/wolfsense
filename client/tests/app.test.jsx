import ThemeSwitcher from '../src/components/common/ThemeSwitcher.jsx';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider, useSelector } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { expect, it, vi } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import { selectAuth } from '../src/features/auth/authSelector.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';

function renderRoute(path, controls = null) {
  return render(
    <Provider store={store}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <App />
          {controls}
        </MemoryRouter>
      </ThemeProvider>
    </Provider>,
  );
}

it('renders the WolfSense home route', () => {
  renderRoute('/');
  expect(screen.queryByRole('radio', { name: 'Dark' })).toBeNull();
  expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { name: /Monitor the endpoints/, level: 1 }));
  expect(screen.getByText(/Track HTTP uptime and response times/)).toBeVisible();
  expect(screen.getByText('Example data')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Investigate changes' })).toBeVisible();
});

it('opens the workflow from the footer and lets visitors inspect a failure and recovery', async () => {
  const user = userEvent.setup();
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    renderRoute('/');
    await user.click(screen.getByRole('link', { name: 'Monitoring workflow' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Monitoring workflow' })).toBeVisible();
    expect(scroll).toHaveBeenCalledWith(0, 0);
    expect(screen.getByRole('button', { name: 'Check 4 DOWN', pressed: true })).toBeVisible();
    expect(screen.getByText(/HTTP 503/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Check 5 UP' }));
    expect(screen.getByText(/HTTP 200 · 130 ms/)).toBeVisible();
    expect(screen.queryByText(/HTTP 503/)).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Back to home' }));
    expect(screen.getByRole('heading', { name: /Monitor the endpoints/ })).toBeVisible();
  } finally {
    scroll.mockRestore();
  }
});

it('uses one themed notification region while theme changes leave auth and networking alone', async () => {
  const auth = selectAuth(store.getState());
  const open = vi.spyOn(XMLHttpRequest.prototype, 'open');
  const fetch = vi.spyOn(window, 'fetch');
  const priorPreference = window.localStorage.getItem('wolfsense-theme');
  const user = userEvent.setup();
  try {
    renderRoute('/', <ThemeSwitcher />);
    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getAllByRole('region', { name: /notifications/i })).toHaveLength(1);
    act(() => { toast.success('Saved', { duration: Infinity }); });
    expect(await screen.findByText('Saved')).toBeVisible();
    expect(document.querySelector('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', 'dark');
    expect(screen.getByRole('button', { name: 'Close toast' })).toBeEnabled();
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.querySelector('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', 'light');
    screen.getByRole('button', { name: 'Close toast' }).focus();
    await user.keyboard('{Enter}');
    expect(selectAuth(store.getState())).toBe(auth);
    expect(open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    act(() => { toast.dismiss(); });
    if (priorPreference === null) window.localStorage.removeItem('wolfsense-theme');
    else window.localStorage.setItem('wolfsense-theme', priorPreference);
    open.mockRestore();
    fetch.mockRestore();
  }
});

it('renders a fallback for unknown routes and lets a keyboard user return home', async () => {
  const user = userEvent.setup();
  renderRoute('/unknown/page');
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const back = screen.getByRole('link', { name: 'Back to WolfSense' });
  await user.tab();
  expect(screen.getByRole('link', { name: 'WolfSense home' })).toHaveFocus();
  await user.tab();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('heading', { name: /Monitor the endpoints/ })).toBeVisible();
});

it('initializes the shared auth state without assuming the user is signed out', () => {
  function ReadAuthState() {
    const auth = useSelector(selectAuth);
    return <output>{auth.status}</output>;
  }

  render(<Provider store={store}><ReadAuthState /></Provider>);
  expect(screen.getByText('unknown')).toBeVisible();
  expect(selectAuth(store.getState())).toEqual({ status: 'unknown', user: null });
});
