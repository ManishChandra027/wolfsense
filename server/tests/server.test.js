import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import app from '../src/app.js';
import { logger } from '../src/config/logger.js';
import { closeDatabasePool, verifyDatabaseConnection } from '../src/db/index.js';
import { stopMonitorExecutions } from '../src/services/monitor-execution.service.js';
import { startMonitorScheduler, stopMonitorScheduler } from '../src/services/monitor-scheduler.service.js';

vi.mock('../src/config/env.js', () => ({ env: { PORT: 5000, MONITOR_EXECUTION_ENABLED: true, MONITOR_SCHEDULER_ENABLED: true } }));
vi.mock('../src/config/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), fatal: vi.fn() },
}));
vi.mock('../src/app.js', () => ({ default: { listen: vi.fn() } }));
vi.mock('../src/db/index.js', () => ({
  closeDatabasePool: vi.fn(),
  verifyDatabaseConnection: vi.fn(),
}));
vi.mock('../src/services/monitor-live.service.js', () => {
  let listener;
  return {
    startMonitorLive: (server) => { listener = server; },
    stopMonitorLive: () => {
      const server = listener;
      listener = undefined;
      if (server) return new Promise((resolve) => server.close(resolve));
    },
  };
});
vi.mock('../src/services/monitor-execution.service.js', () => ({ stopMonitorExecutions: vi.fn() }));
vi.mock('../src/services/monitor-scheduler.service.js', () => ({
  startMonitorScheduler: vi.fn(), stopMonitorScheduler: vi.fn(),
}));

let signalHandlers;
let initialExitCode;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  initialExitCode = process.exitCode;
  signalHandlers = new Map();
  const originalOn = process.on;
  vi.spyOn(process, 'on').mockImplementation(function (event, listener) {
    if (event === 'SIGINT' || event === 'SIGTERM') {
      signalHandlers.set(event, listener);
      return this;
    }
    return originalOn.call(this, event, listener);
  });
  closeDatabasePool.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = initialExitCode;
});

it('waits for PostgreSQL before listening and drains HTTP before closing the pool', async () => {
  const databaseCheck = Promise.withResolvers();
  const started = Promise.withResolvers();
  verifyDatabaseConnection.mockImplementation(() => {
    started.resolve();
    return databaseCheck.promise;
  });
  const server = Object.assign(new EventEmitter(), { listening: true, close: vi.fn() });
  app.listen.mockReturnValue(server);

  const startup = import('../src/server.js');
  await started.promise;
  expect(verifyDatabaseConnection).toHaveBeenCalledOnce();
  expect(app.listen).not.toHaveBeenCalled();

  databaseCheck.resolve();
  await startup;
  expect(app.listen).toHaveBeenCalledExactlyOnceWith(5000);

  signalHandlers.get('SIGINT')('SIGINT');
  signalHandlers.get('SIGTERM')('SIGTERM');
  expect(server.close).toHaveBeenCalledTimes(1);
  expect(closeDatabasePool).not.toHaveBeenCalled();

  const [finishDrain] = server.close.mock.calls[0];
  finishDrain();
  await vi.waitFor(() => expect(closeDatabasePool).toHaveBeenCalledTimes(1));
});

it('closes the pool and sets a failure exit code without listening on startup failure', async () => {
  verifyDatabaseConnection.mockRejectedValue(new Error('sensitive database error'));

  await import('../src/server.js');

  expect(app.listen).not.toHaveBeenCalled();
  expect(closeDatabasePool).toHaveBeenCalledTimes(1);
  expect(process.exitCode).toBe(1);
  expect(logger.error).toHaveBeenCalledExactlyOnceWith(
    { event: 'startup_failed', resource: 'database' },
    'Could not verify PostgreSQL connectivity. Check DATABASE_URL and the database server.',
  );
});

it('starts scheduling after listening and waits for both drains before ending the pool', async () => {
  const server = Object.assign(new EventEmitter(), { listening: true, close: vi.fn((done) => done()) });
  app.listen.mockReturnValue(server);
  const scheduler = Promise.withResolvers();
  const checks = Promise.withResolvers();
  stopMonitorScheduler.mockReturnValue(scheduler.promise);
  stopMonitorExecutions.mockReturnValue(checks.promise);

  await import('../src/server.js');
  expect(startMonitorScheduler).not.toHaveBeenCalled();
  server.emit('listening');
  expect(startMonitorScheduler).toHaveBeenCalledOnce();
  signalHandlers.get('SIGTERM')('SIGTERM');
  signalHandlers.get('SIGINT')('SIGINT');
  expect(stopMonitorScheduler).toHaveBeenCalledOnce();
  expect(stopMonitorExecutions).toHaveBeenCalledOnce();
  checks.resolve();
  await Promise.resolve();
  expect(closeDatabasePool).not.toHaveBeenCalled();
  scheduler.resolve();
  await vi.waitFor(() => expect(closeDatabasePool).toHaveBeenCalledOnce());
});
