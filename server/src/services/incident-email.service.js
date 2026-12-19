import { env } from '../config/env.js';
import { monitorPolicy } from '../config/monitor.js';
import { logger } from '../config/logger.js';
import { findIncidentEmail } from '../repositories/incident.repository.js';
import { isMailConfigured, sendDowntimeEmail, sendRecoveryEmail } from './mail.service.js';

const active = new Set();
const limit = 3;
let stopping = false;

function skipped(reason) {
  logger.warn({ event: 'incident_email_skipped', reason }, 'Incident email skipped');
}

async function deliver({ id, status }, check) {
  const message = await findIncidentEmail(id);
  if (!message) return skipped('no_eligible_owner');
  const send = status === 'OPEN' ? sendDowntimeEmail : sendRecoveryEmail;
  // Opening requires exactly this many consecutive scheduled failures.
  const failures = status === 'OPEN' ? monitorPolicy.incidents.consecutiveDown : undefined;
  if (!await send({ ...message, check, failures })) throw new Error('Delivery failed');
}

export function deliveryConfigured() {
  return env.NODE_ENV !== 'production' && env.INCIDENT_EMAIL_ALERTS_ENABLED && isMailConfigured();
}

export function notifyIncident(transition, check) {
  if (!env.INCIDENT_EMAIL_ALERTS_ENABLED) return;
  if (!deliveryConfigured()) return skipped('unavailable');
  if (stopping) return skipped('shutdown');
  if (active.size >= limit) return skipped('capacity');

  const task = deliver(transition, check)
    .catch(() => logger.warn({ event: 'incident_email_failed' }, 'Incident email failed'))
    .finally(() => active.delete(task));
  active.add(task);
}

export function stopIncidentEmails() {
  stopping = true;
  return Promise.allSettled(active);
}
