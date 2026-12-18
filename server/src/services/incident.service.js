import { monitorPolicy } from '../config/monitor.js';
import {
  cancelIncident, latestIncident, openIncident, recentScheduledChecks, resolveIncident,
} from '../repositories/incident.repository.js';

// Both callers hold the monitor row lock until their transaction commits.
export async function evaluateIncident(client, check) {
  const { monitorId, targetRevision, outcome, checkedAt } = check;
  if (outcome === 'UNKNOWN') return;
  const incident = await latestIncident(client, monitorId, targetRevision);
  const open = incident?.status === 'OPEN';
  if ((open && outcome === 'DOWN') || (!open && outcome === 'UP')) return;

  const threshold = monitorPolicy.incidents.consecutiveDown;
  // Read one extra row so a tie at the streak boundary cannot be decided by random UUID.
  const required = open ? 1 : threshold;
  const recent = await recentScheduledChecks(client, monitorId, targetRevision, required + 1);
  if (recent[0]?.id !== check.id || recent.length < required) return;
  const streak = recent.slice(0, required);
  if (streak.some((row, i) => row.checkedAt === recent[i + 1]?.checkedAt)) return;

  // Fixed-width UTC strings preserve PostgreSQL microseconds.
  if (open) {
    if (checkedAt > incident.boundary) await resolveIncident(client, monitorId, targetRevision, checkedAt);
    return;
  }

  if (streak.some((row) => row.outcome !== 'DOWN')) return;
  const startedAt = streak.at(-1).checkedAt;
  if (incident && startedAt <= incident.boundary) return;
  await openIncident(client, monitorId, targetRevision, startedAt);
}

export async function cancelForMonitorUpdate(client, previous, monitor) {
  if (previous.targetUrl !== monitor.targetUrl) {
    await cancelIncident(client, monitor.id, 'TARGET_CHANGED');
  } else if (previous.isActive && !monitor.isActive) {
    await cancelIncident(client, monitor.id, 'MONITOR_PAUSED');
  }
}
