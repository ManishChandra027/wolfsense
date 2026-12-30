import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { findActiveSession } from '../src/repositories/auth-session.repository.js';
import { monitorUpdated, startMonitorLive, stopMonitorLive } from '../src/services/monitor-live.service.js';
import { signAccessToken } from '../src/utils/token.js';

vi.mock('../src/config/env.js', () => ({ env: {
  AUTH_TRUSTED_ORIGINS: ['https://app.example.test'], ACCESS_TOKEN_SECRET: '23'.repeat(32),
} }));
vi.mock('../src/repositories/auth-session.repository.js', () => ({ findActiveSession: vi.fn() }));

const { io } = createRequire(new URL('../../client/package.json', import.meta.url))('socket.io-client');
const clients = [];
let server;
const owner = randomUUID();
const token = (id = owner) => signAccessToken(id, randomUUID());

function open(cookie, origin = 'https://app.example.test') {
  const socket = io('http://127.0.0.1:' + server.address().port, {
    path: '/api/v1/live', transports: ['websocket'], reconnection: false, forceNew: true,
    extraHeaders: { Origin: origin, Cookie: 'accessToken=' + cookie },
    auth: { userId: owner, room: 'owner:' + owner },
  });
  clients.push(socket);
  return socket;
}

beforeEach(async () => {
  findActiveSession.mockReset().mockResolvedValue({ isEmailVerified: true });
  server = createServer();
  startMonitorLive(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  await stopMonitorLive();
});

it('rejects missing, invalid, expired, unverified and revoked credentials and foreign origins', async () => {
  for (const cookie of ['', 'invalid', signAccessToken(owner, randomUUID(), {
    issuedAt: Math.floor(Date.now() / 1000) - 120, expiresIn: 60,
  })]) await once(open(cookie), 'connect_error');
  await once(open(token(), 'https://foreign.example.test'), 'connect_error');
  expect(findActiveSession).not.toHaveBeenCalled();
  findActiveSession.mockResolvedValueOnce({ isEmailVerified: false }).mockResolvedValueOnce(null);
  await once(open(token()), 'connect_error');
  await once(open(token()), 'connect_error');
});

it('isolates owner rooms, checks revocation and closes the listener on shutdown', async () => {
  const other = randomUUID();
  const first = open(token());
  const second = open(token(other));
  await Promise.all([once(first, 'connect'), once(second, 'connect')]);
  const received = vi.fn();
  second.on('monitor:updated', received);
  const event = once(first, 'monitor:updated');
  const monitorId = randomUUID();
  monitorUpdated(owner, monitorId);
  expect(await event).toEqual([{ monitorId }]);
  const revoked = once(first, 'disconnect');
  findActiveSession.mockResolvedValue(null);
  monitorUpdated(owner, monitorId);
  await revoked;
  const closed = once(second, 'disconnect');
  await stopMonitorLive();
  await closed;
  expect(received).not.toHaveBeenCalled();
  expect(server.listening).toBe(false);
});

it('bounds connections by owner and releases capacity on disconnect', async () => {
  for (let i = 0; i < 8; i++) await once(open(token()), 'connect');
  await once(open(token()), 'connect_error');
  await once(open(token(randomUUID())), 'connect');
  clients[0].disconnect();
  await once(open(token()), 'connect');
});

it('ends a live socket at access expiry without a refresh token', async () => {
  const client = open(signAccessToken(owner, randomUUID(), { expiresIn: 2 }));
  await once(client, 'connect');
  const [reason] = await once(client, 'disconnect');
  expect(reason).toBe('io server disconnect');
});

it('only synchronizes account changes for suspended owners', async () => {
  findActiveSession.mockResolvedValue({ isEmailVerified: true, isSuspended: true });
  const socket = open(token());
  await once(socket, 'connect');
  const event = once(socket, 'monitor:updated');
  monitorUpdated(owner, randomUUID());
  monitorUpdated(owner, null);
  expect(await event).toEqual([{ monitorId: null }]);
  expect(socket.connected).toBe(true);
});
