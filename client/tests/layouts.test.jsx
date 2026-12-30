import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import ThemeProvider from '../src/context/ThemeProvider.jsx';
import { sessionAuthenticated, sessionChecking, sessionEnded, sessionUnavailable } from '../src/features/auth/authSlice.js';

const account = {
  role: 'USER',
  id: 'layout-test-user',
  fullName: 'Layout Test User',
  email: 'layout@example.test',
  isEmailVerified: true,
};
const heading = (name) => screen.findByRole('heading', { name, level: 1 });
const sidebar = () => screen.getByRole('complementary', { name: 'Sidebar' });
const dashboardNav = () => within(sidebar()).getByRole('navigation', { name: 'Dashboard' });

function renderRoute(path, action = sessionChecking()) {
  store.dispatch(action);
  const result = render(
    <Provider store={store}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </ThemeProvider>
    </Provider>,
  );
  return { user: userEvent.setup(), ...result };
}

function renderDashboard(path = '/dashboard') {
  return renderRoute(path, sessionAuthenticated(account));
}

function mockNativeDialog() {
  const opener = screen.getByRole('button', { name: 'Open navigation' });
  const dialog = document.getElementById(opener.getAttribute('aria-controls'));
  // jsdom lacks the native modal methods. Chromium verifies focus containment.
  dialog.showModal = () => {
    dialog.open = true;
    within(dialog).getByRole('button', { name: 'Close navigation' }).focus();
  };
  dialog.close = () => {
    dialog.open = false;
    fireEvent(dialog, new Event('close'));
  };
  return { opener, dialog };
}

afterEach(() => localStorage.removeItem('wolfsense-theme'));

it('loads a planned module lazily while leaving the dashboard shell rendered', async () => {
  renderDashboard('/dashboard/status-pages');
  expect(screen.getByRole('status')).toHaveTextContent('Loading page');
  const navigation = dashboardNav();
  expect(within(navigation).getByRole('link', { name: 'Status Pages, planned' })).toHaveAttribute('aria-current', 'page');
  expect(await heading('Status Pages')).toBeVisible();
  expect(dashboardNav()).toBe(navigation);
  expect(screen.getByRole('heading', { name: 'Coming soon' })).toBeVisible();
  expect(screen.getByText('Planned for V3')).toBeVisible();
});

it('redirects the old Analytics route to the real Overview without a planned Analytics entry', async () => {
  // Keep the redirect assertion independent of cold Vite transforms.
  await import('../src/pages/Dashboard.jsx');
  renderDashboard('/dashboard/analytics');
  expect(await heading('Overview')).toBeVisible();
  const navigation = within(dashboardNav());
  expect(navigation.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  expect(navigation.queryByRole('link', { name: /Analytics/ })).not.toBeInTheDocument();
  const plannedModules = navigation.getByLabelText('Planned modules').closest('details');
  expect(plannedModules).not.toHaveAttribute('open');
  expect(navigation.getByRole('link', { name: 'Incidents' })).toHaveAttribute('href', '/dashboard/incidents');
  expect(navigation.getByRole('link', { name: 'Alerts' })).toHaveAttribute('href', '/dashboard/alerts');
  expect(within(plannedModules).queryByText('Incidents')).not.toBeInTheDocument();
});

it('uses the public header and waits for a confirmed session before showing account navigation', () => {
  renderRoute('/');
  const header = screen.getByRole('banner');
  expect(within(header).getByRole('link', { name: 'WolfSense home' })).toHaveAttribute('href', '/');
  expect(within(header).queryByRole('navigation')).not.toBeInTheDocument();

  act(() => { store.dispatch(sessionEnded()); });
  expect(within(header).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  expect(within(header).getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/signup');
  expect(within(screen.getByRole('main')).getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');

  act(() => { store.dispatch(sessionAuthenticated({ ...account, isEmailVerified: false })); });
  expect(within(header).getByRole('link', { name: 'Verify email' })).toHaveAttribute('href', '/verify-email');
  expect(within(screen.getByRole('main')).getByRole('link', { name: 'Verify your email' })).toHaveAttribute('href', '/verify-email');

  act(() => { store.dispatch(sessionAuthenticated(account)); });
  expect(within(header).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
  expect(within(screen.getByRole('main')).getByRole('link', { name: 'Open dashboard' })).toHaveAttribute('href', '/dashboard');
});

it('renders one set of auth layout landmarks and branding on recovery pages', async () => {
  renderRoute('/forgot-password');
  expect(await heading('Forgot password?')).toBeVisible();
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getAllByRole('banner')).toHaveLength(1);
  expect(screen.getAllByRole('link', { name: 'WolfSense home' })).toHaveLength(1);
});

it.each([
  [sessionChecking(), 'Checking your session'],
  [sessionUnavailable(), 'Session unavailable'],
  [sessionEnded(), 'Sign in'],
  [sessionAuthenticated({ ...account, isEmailVerified: false }), 'Verify your email'],
])('guards nested protected pages and shows one auth layout for %s', async (action, title) => {
  renderRoute('/dashboard/monitors', action);
  expect(await heading(title)).toBeVisible();
  expect(screen.queryByRole('navigation', { name: 'Dashboard' })).not.toBeInTheDocument();
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getAllByRole('link', { name: 'WolfSense home' })).toHaveLength(1);
});

it('navigates to Monitors and marks only the active dashboard section', async () => {
  const { user } = renderDashboard();
  expect(await heading('Overview')).toBeVisible();
  const navigation = dashboardNav();
  const overview = within(navigation).getByRole('link', { name: 'Overview' });
  const monitors = within(navigation).getByRole('link', { name: 'Monitors' });
  expect(overview).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('Welcome, Layout Test User.')).toBeVisible();

  await user.click(screen.getByRole('link', { name: 'Open Monitors' }));
  expect(await heading('Monitors')).toBeVisible();
  expect(overview).not.toHaveAttribute('aria-current');
  expect(monitors).toHaveAttribute('aria-current', 'page');
  await user.click(overview);
  expect(await heading('Overview')).toBeVisible();
  expect(dashboardNav()).toBe(navigation);
});

it('retains accessible labels and expanded state across route changes when collapsed', async () => {
  const { user } = renderDashboard();
  await heading('Overview');
  await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
  expect(sidebar()).toHaveClass('w-16');
  expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false');
  await user.click(within(dashboardNav()).getByRole('link', { name: 'Settings' }));
  expect(await heading('Settings')).toBeVisible();
  expect(sidebar()).toHaveClass('w-16');
  await user.click(screen.getByRole('button', { name: 'Expand sidebar' }));
  expect(sidebar()).toHaveClass('w-62');
});

it('opens the mobile drawer and returns focus on close and Escape dismissal', async () => {
  const { user } = renderDashboard();
  await heading('Overview');
  const { opener, dialog } = mockNativeDialog();
  await user.click(opener);
  expect(dialog).toHaveAttribute('open');
  const close = within(dialog).getByRole('button', { name: 'Close navigation' });
  expect(close).toHaveFocus();
  await user.click(close);
  expect(dialog.open).toBe(false);
  expect(opener).toHaveFocus();

  await user.click(opener);
  const escapeDismissal = new Event('cancel', { cancelable: true });
  fireEvent(dialog, escapeDismissal);
  expect(dialog.open).toBe(false);
  expect(opener).toHaveFocus();
});

it('closes the drawer after choosing a module and returns focus to its opener', async () => {
  const { user } = renderDashboard();
  await heading('Overview');
  const { opener, dialog } = mockNativeDialog();
  await user.click(opener);
  await user.click(within(dialog).getByLabelText('Planned modules'));
  await user.click(within(dialog).getByRole('link', { name: 'Integrations, planned' }));
  expect(await heading('Integrations')).toBeVisible();
  expect(dialog.open).toBe(false);
  expect(opener).toHaveFocus();
});

it('keeps unknown dashboard routes inside the protected shell', async () => {
  const { user } = renderDashboard('/dashboard/unknown/more');
  expect(await heading('Page not found')).toBeVisible();
  const navigation = dashboardNav();
  expect(navigation.querySelector('[aria-current]')).toBeNull();
  await user.click(screen.getByRole('link', { name: 'Back to Overview' }));
  expect(await heading('Overview')).toBeVisible();
  expect(dashboardNav()).toBe(navigation);
});

it('uses confirmed account information, account settings, and the saved theme without a header switcher', async () => {
  localStorage.setItem('wolfsense-theme', 'dark');
  const { user } = renderDashboard();
  await heading('Overview');
  expect(screen.queryByRole('radio', { name: 'Dark' })).toBeNull();
  expect(document.documentElement.dataset.theme).toBe('dark');

  const accountMenu = screen.getByLabelText('Account menu');
  await user.click(accountMenu);
  expect(screen.getByText(account.email)).toBeVisible();
  const settings = screen.getByRole('link', { name: 'Account settings' });
  settings.focus();
  await user.keyboard('{Escape}');
  expect(accountMenu).toHaveFocus();
  await user.click(accountMenu);
  await user.click(settings);
  expect(await heading('Settings')).toBeVisible();
  expect(document.documentElement.dataset.theme).toBe('dark');
});

it.each([
  [sessionChecking(), 'Checking your session'],
  [sessionUnavailable(), 'Session unavailable'],
  [sessionEnded(), 'Sign in'],
  [sessionAuthenticated({ ...account, role: 'ADMIN', isEmailVerified: false }), 'Verify your email'],
  [sessionAuthenticated(account), 'Access denied'],
])('protects /admin and hides its navigation for %s', async (action, title) => {
  renderRoute('/admin', action);
  expect(await heading(title)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Admin Panel', hidden: true })).toBeNull();
  expect(screen.queryByText('Administration')).toBeNull();
});

it('shows the access denied page from the dashboard admin shortcut', async () => {
  const { user } = renderRoute('/dashboard/admin', sessionAuthenticated(account));
  expect(await heading('Access denied')).toBeVisible();
  await user.click(screen.getByRole('link', { name: 'Back to dashboard' }));
  expect(await heading('Overview')).toBeVisible();
});

it('opens the admin panel from the sidebar and blocks access on role loss', async () => {
  const { user } = renderRoute('/dashboard', sessionAuthenticated({ ...account, role: 'ADMIN' }));
  await user.click(within(dashboardNav()).getByRole('link', { name: 'Admin Panel' }));
  expect(await heading('Administration')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/admin/users');
  act(() => { store.dispatch(sessionAuthenticated(account)); });
  expect(await heading('Access denied')).toBeVisible();
  expect(screen.queryByText('Administration')).toBeNull();
});
