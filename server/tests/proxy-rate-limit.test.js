import { lookup } from 'node:dns/promises';
import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { createAuthRateLimits } from '../src/middleware/auth-rate-limit.middleware.js';

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('../src/config/env.js', () => ({ env: {} }));

let app;
beforeEach(() => {
  env.TRUST_COMPOSE_FRONTEND = 'true';
  lookup.mockReset().mockResolvedValue([{ address: '127.0.0.1' }]);
  const limits = createAuthRateLimits({ processLimit: 20, ipLimit: 1, action: 'test' });
  app = express();
  app.get('/', limits.ip, (_req, res) => res.sendStatus(200));
  app.use((error, _req, res, _next) => res.sendStatus(error.statusCode));
});

const send = (ip) => request(app).get('/').set('X-Forwarded-For', ip);

it('separates clients behind the verified frontend and keeps IPv6 subnet grouping', async () => {
  await send('192.0.2.1').expect(200);
  await send('192.0.2.2').expect(200);
  await send('192.0.2.1').expect(429);
  await send('2001:db8::1').expect(200);
  await send('2001:db8::2').expect(429);
  expect(lookup).toHaveBeenCalledWith('frontend', { all: true });
});

it('ignores forged headers from direct peers, including other containers', async () => {
  lookup.mockResolvedValue([{ address: '172.18.0.3' }]);
  await send('192.0.2.1').expect(200);
  await send('192.0.2.2').set('Forwarded', 'for=192.0.2.3').set('X-Real-IP', '192.0.2.4').expect(429);
});

it('does not consult proxy DNS in direct development', async () => {
  delete env.TRUST_COMPOSE_FRONTEND;
  await send('192.0.2.1').expect(200);
  await send('192.0.2.2').expect(429);
  expect(lookup).not.toHaveBeenCalled();
});

it('falls back to the peer for missing, malformed, chained and unverifiable addresses', async () => {
  await request(app).get('/').expect(200);
  for (const value of ['invalid', '192.0.2.1, 192.0.2.2', 'fe80::1%eth0']) {
    await send(value).expect(429);
  }
  lookup.mockRejectedValue(new Error('DNS unavailable'));
  await send('192.0.2.1').expect(429);
});
