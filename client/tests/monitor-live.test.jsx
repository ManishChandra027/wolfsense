import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { io } from 'socket.io-client';
import { restoreSession } from '../src/features/auth/sessionCoordinator.js';
import { useMonitorData } from '../src/hooks/useMonitorData.js';
import { MonitorLive, useMonitorLive } from '../src/hooks/useMonitorLive.js';

vi.mock('socket.io-client', () => ({ io: vi.fn() }));
vi.mock('../src/features/auth/sessionCoordinator.js', () => ({ restoreSession: vi.fn() }));

const overview = vi.fn();
const details = vi.fn();
let socket, events;
function Data() {
  useMonitorData(overview, { autoRefresh: true });
  useMonitorData(details, { autoRefresh: true, monitorId: 'current' });
  return null;
}

function Dashboard({ id }) {
  const updates = useMonitorLive(id);
  return <MonitorLive.Provider value={updates}>{updates.live ? 'Live' : 'Reconnecting'}<Data /></MonitorLive.Provider>;
}

const advance = (ms) => act(async () => vi.advanceTimersByTimeAsync(ms));
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  overview.mockResolvedValue({});
  details.mockResolvedValue({});
  events = new Map();
  socket = {
    active: true, connect: vi.fn(), disconnect: vi.fn(),
    on: (name, fn) => events.set(name, fn),
    off: (name, fn) => { if (events.get(name) === fn) events.delete(name); },
  };
  io.mockReturnValue(socket);
});
afterEach(() => vi.useRealTimers());

it('shares one connection, filters updates, coalesces bursts and cleans up on logout', async () => {
  const view = render(<Dashboard id="owner" />);
  view.rerender(<Dashboard id="owner" />);
  expect(io).toHaveBeenCalledOnce();
  expect(io).toHaveBeenCalledWith(expect.objectContaining({ transports: ['websocket'] }));
  expect(screen.getByText('Reconnecting')).toBeVisible();
  act(() => events.get('connect')());
  await advance(60000);
  expect(screen.getByText('Live')).toBeVisible();
  expect(overview).toHaveBeenCalledTimes(1);
  const update = events.get('monitor:updated');
  update({ monitorId: 'other' });
  update({ monitorId: 'other' });
  await advance(500);
  expect(overview).toHaveBeenCalledTimes(2);
  expect(details).toHaveBeenCalledTimes(1);
  update({ monitorId: 'current' });
  await advance(500);
  expect(details).toHaveBeenCalledTimes(2);
  view.rerender(<Dashboard id={null} />);
  expect(socket.disconnect).toHaveBeenCalledOnce();
  expect(events.size).toBe(0);
});

it('polls offline and immediately reconciles on reconnect', async () => {
  render(<Dashboard id="owner" />);
  await advance(0);
  act(() => events.get('connect')());
  act(() => events.get('disconnect')());
  await advance(60000);
  expect(overview).toHaveBeenCalledTimes(2);
  await act(async () => events.get('connect')());
  expect(overview).toHaveBeenCalledTimes(3);
  expect(details).toHaveBeenCalledTimes(3);
  await advance(60000);
  expect(overview).toHaveBeenCalledTimes(3);
});

it('does not reconnect a stale account after REST confirms a different user', async () => {
  restoreSession.mockResolvedValue({ id: 'other', isEmailVerified: true });
  render(<Dashboard id="owner" />);
  socket.active = false;
  events.get('connect_error')();
  await advance(3000);
  expect(restoreSession).toHaveBeenCalledOnce();
  expect(socket.connect).toHaveBeenCalledOnce();
});

it('uses REST session restoration for server disconnects and cancels retries on unmount', async () => {
  restoreSession.mockResolvedValue({ id: 'owner', isEmailVerified: true });
  const view = render(<Dashboard id="owner" />);
  socket.active = false;
  events.get('disconnect')();
  await advance(3000);
  expect(restoreSession).toHaveBeenCalledOnce();
  expect(socket.connect).toHaveBeenCalledTimes(2);
  events.get('connect_error')();
  view.unmount();
  await advance(3000);
  expect(restoreSession).toHaveBeenCalledOnce();
});

it('rechecks the account and refreshes all monitors for a suspension change', async () => {
  render(<Dashboard id="owner" />);
  await advance(0);
  await act(async () => events.get('monitor:updated')({ monitorId: null }));
  expect(restoreSession).toHaveBeenCalledOnce();
  expect(details).toHaveBeenCalledTimes(2);
  expect(overview).toHaveBeenCalledTimes(2);
});
