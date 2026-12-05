import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider, useSelector } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import App from '../src/App.jsx';
import { store } from '../src/app/store.js';
import { selectAuth } from '../src/features/auth/authSelector.js';

function renderRoute(path) {
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
}

it('renders the WolfSense home route', () => {
  renderRoute('/');
  expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { name: 'WolfSense', level: 1 }));
  expect(screen.getByText('Application monitoring and DevOps platform.')).toBeVisible();
});

it('renders a fallback for unknown routes and lets a keyboard user return home', async () => {
  const user = userEvent.setup();
  renderRoute('/unknown/page');
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const back = screen.getByRole('link', { name: 'Back to WolfSense' });
  await user.tab();
  expect(back).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('heading', { name: 'WolfSense' })).toBeVisible();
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
