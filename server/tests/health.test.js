import { Server } from 'node:http';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyDatabaseConnection } from '../src/db/index.js';

vi.mock('../src/config/env.js', () => ({ env: { LOG_LEVEL: 'silent' } }));
vi.mock('../src/db/index.js', () => ({
  verifyDatabaseConnection: vi.fn(),
}));

let app;

beforeAll(async () => {
  const listen = vi.spyOn(Server.prototype, 'listen');

  try {
    ({ default: app } = await import('../src/app.js'));
    expect(listen).not.toHaveBeenCalled();
    expect(verifyDatabaseConnection).not.toHaveBeenCalled();
  } finally {
    listen.mockRestore();
  }
});

describe('WolfSense API', () => {
  it('returns JSON liveness with a UTC timestamp', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .expect(200)
      .expect('Content-Type', /json/);

    expect(response.headers).not.toHaveProperty('x-powered-by');
    expect(response.headers).toMatchObject({
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    });
    expect(response.body).toEqual({
      success: true,
      message: 'WolfSense API is healthy',
      data: {
        status: 'UP',
        timestamp: expect.any(String),
      },
    });
    const { timestamp } = response.body.data;
    expect(new Date(timestamp).toISOString()).toBe(timestamp);
  });

  it('returns JSON 404 for unknown routes', async () => {
    const response = await request(app)
      .get('/api/v1/unknown')
      .expect(404)
      .expect('Content-Type', /json/);

    expect(response.body).toEqual({
      success: false,
      message: 'Route not found',
      code: 'ROUTE_NOT_FOUND',
      requestId: response.headers['x-request-id'],
    });
  });

  it('reports readiness when PostgreSQL responds', async () => {
    verifyDatabaseConnection.mockResolvedValueOnce(undefined);
    const response = await request(app).get('/api/v1/ready').expect(200);

    expect(response.body).toEqual({
      success: true,
      message: 'WolfSense API is ready',
      data: { status: 'UP', database: 'UP', timestamp: expect.any(String) },
    });
    const { timestamp } = response.body.data;
    expect(new Date(timestamp).toISOString()).toBe(timestamp);
  });

  it('reports a safe readiness failure and keeps liveness available', async () => {
    verifyDatabaseConnection.mockClear();
    verifyDatabaseConnection.mockRejectedValueOnce(new Error('internal database detail'));
    const response = await request(app).get('/api/v1/ready').expect(503);

    expect(response.body).toEqual({
      success: false,
      message: 'WolfSense API is not ready',
      data: { status: 'DOWN', database: 'DOWN', timestamp: expect.any(String) },
    });
    const { timestamp } = response.body.data;
    expect(new Date(timestamp).toISOString()).toBe(timestamp);

    const liveness = await request(app).get('/api/v1/health').expect(200);
    expect(liveness.body.data.status).toBe('UP');
    expect(verifyDatabaseConnection).toHaveBeenCalledTimes(1);
  });
});
