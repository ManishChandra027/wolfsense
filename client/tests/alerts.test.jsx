import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { beforeEach, expect, it, vi } from 'vitest';
import { store } from '../src/app/store.js';
import { sessionAuthenticated } from '../src/features/auth/authSlice.js';
import { PublicApiError } from '../src/lib/apiHandler.js';
import Alerts from '../src/pages/Alerts.jsx';
import { alertPreferences } from '../src/services/alertService.js';

vi.mock('../src/services/alertService.js', () => ({ alertPreferences: vi.fn() }));
const user = { id: 'first', email: 'first@example.test', fullName: 'First User', isEmailVerified: true };
const off = { emailEnabled: false, deliveryConfigured: false };
const on = { emailEnabled: true, deliveryConfigured: true };
const visit = () => render(<Provider store={store}><Alerts /></Provider>);
const save = () => screen.getByRole('button', { name: 'Save changes' });

beforeEach(() => {
  store.dispatch(sessionAuthenticated(user));
  alertPreferences.mockReset().mockResolvedValue(off);
});

it('shows saved state, a draft and a single confirmed save', async () => {
  const pending = Promise.withResolvers();
  alertPreferences.mockResolvedValueOnce(off).mockReturnValueOnce(pending.promise);
  visit();
  expect(screen.getByText('Loading preferences…')).toBeVisible();
  const toggle = await screen.findByRole('switch', { name: 'Email alerts' });
  expect(toggle).not.toBeChecked();
  expect(screen.getByText(user.email)).toBeVisible();
  expect(screen.getByText(/delivery is unavailable/)).toBeVisible();
  expect(save()).toBeDisabled();
  fireEvent.click(toggle);
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  fireEvent.click(save());
  fireEvent.submit(toggle.closest('form'));
  expect(alertPreferences).toHaveBeenCalledTimes(2);
  expect(alertPreferences).toHaveBeenLastCalledWith(user.id, expect.anything(), true);
  expect(screen.getByText('Saving…')).toBeDisabled();
  await act(async () => pending.resolve(on));
  expect(screen.getByText('Preference saved.')).toBeVisible();
  expect(save()).toBeDisabled();
});

it('reconciles an uncertain write and blocks editing until a read succeeds', async () => {
  alertPreferences.mockResolvedValueOnce(off).mockRejectedValueOnce(new Error())
    .mockRejectedValueOnce(new Error()).mockResolvedValueOnce(on);
  visit();
  fireEvent.click(await screen.findByRole('switch'));
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toHaveTextContent('Save unconfirmed');
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(screen.getByText('Reload preference'));
  expect(await screen.findByRole('switch')).toBeChecked();
  expect(alertPreferences.mock.calls.map((args) => args[2])).toEqual([undefined, true, undefined, undefined]);
});

it('ignores a stale response after an account change', async () => {
  const pending = Promise.withResolvers();
  alertPreferences.mockReturnValueOnce(pending.promise);
  visit();
  act(() => store.dispatch(sessionAuthenticated({ ...user, id: 'second', email: 'second@example.test' })));
  await screen.findByRole('switch');
  await act(async () => pending.resolve(on));
  expect(screen.getByRole('switch')).not.toBeChecked();
  expect(screen.queryByText(user.email)).toBeNull();
});

it('respects rate limits before another load', async () => {
  alertPreferences.mockRejectedValueOnce(new PublicApiError({ status: 429, retryAfterSeconds: 5 }));
  visit();
  expect(await screen.findByRole('alert')).toHaveTextContent('5 seconds');
  expect(screen.getByText('Reload preference')).toBeDisabled();
});
