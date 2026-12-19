import { env } from './config/env.js';
import { logger } from './config/logger.js';
import app from './app.js';
import { closeDatabasePool, verifyDatabaseConnection } from './db/index.js';
import { stopMonitorExecutions } from './services/monitor-execution.service.js';
import { startMonitorScheduler, stopMonitorScheduler } from './services/monitor-scheduler.service.js';
import { startMonitorRetention, stopMonitorRetention } from './services/monitor-retention.service.js';
import { stopIncidentEmails } from './services/incident-email.service.js';
import { drainPasswordResetDeliveries } from './services/password-reset.service.js';

const shutdownTimeoutMs = 10_000;
let server;
let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const emails = stopIncidentEmails();
  const scheduler = stopMonitorScheduler();
  const checks = stopMonitorExecutions();
  const retention = env.MONITOR_SCHEDULER_ENABLED ? undefined : stopMonitorRetention();

  const timeout = setTimeout(() => {
    logger.fatal({ event: 'shutdown_timeout', timeoutMs: shutdownTimeoutMs }, 'WolfSense shutdown timed out');
    process.exit(1);
  }, shutdownTimeoutMs);

  try {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  } catch {
    logger.error({ event: 'shutdown_failed', resource: 'http' }, 'Could not close the HTTP server');
    process.exitCode = 1;
  }

  try {
    await Promise.all([emails, scheduler, checks, retention, drainPasswordResetDeliveries()]);
    await closeDatabasePool();
  } catch {
    logger.error({ event: 'shutdown_failed', resource: 'database' }, 'Could not close the PostgreSQL connection pool');
    process.exitCode = 1;
  } finally {
    clearTimeout(timeout);
  }

  logger.info({ event: 'shutdown_complete', exitCode: process.exitCode ?? 0 }, 'WolfSense shutdown complete');
}

function handleSignal(signal) {
  if (shuttingDown) return;
  logger.info({ event: 'shutdown_started', signal }, 'Shutting down WolfSense');
  void shutdown();
}

process.on('SIGINT', handleSignal);
process.on('SIGTERM', handleSignal);

async function start() {
  try {
    await verifyDatabaseConnection();
  } catch {
    if (shuttingDown) return;
    logger.error(
      { event: 'startup_failed', resource: 'database' },
      'Could not verify PostgreSQL connectivity. Check DATABASE_URL and the database server.',
    );
    process.exitCode = 1;
    await shutdown();
    return;
  }

  if (shuttingDown) return;

  logger.info({ event: 'database_connected' }, 'PostgreSQL connectivity verified');
  server = app.listen(env.PORT);
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.once('listening', () => {
    logger.info({ event: 'http_listening', port: env.PORT }, 'WolfSense API listening');
    if (shuttingDown || !env.MONITOR_EXECUTION_ENABLED) return;
    if (env.MONITOR_SCHEDULER_ENABLED) startMonitorScheduler();
    else startMonitorRetention({ standalone: true });
  });
  server.on('error', (error) => {
    const message = error.code === 'EADDRINUSE'
      ? `Port ${env.PORT} is already in use.`
      : 'Could not start or run the HTTP server.';
    logger.error({ event: 'http_server_error', port: env.PORT }, message);
    process.exitCode = 1;
    void shutdown();
  });
}

await start();
