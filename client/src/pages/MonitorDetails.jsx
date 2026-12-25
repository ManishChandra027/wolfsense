import { useCallback, useState } from 'react';
import { Activity } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import MonitorCheckHistory from '../components/monitors/MonitorCheckHistory.jsx';
import MonitorCheckResult from '../components/monitors/MonitorCheckResult.jsx';
import { MonitorButtons, MonitorDeleteButton, MonitorDialogs, MonitorStatus } from '../components/monitors/MonitorControls.jsx';
import MonitorPerformance, { LatestObservation } from '../components/monitors/MonitorPerformance.jsx';
import { incidentsPath, monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorActions } from '../hooks/useMonitorActions.js';
import { useManualMonitorCheck } from '../hooks/useManualMonitorCheck.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { useMonitorHistory } from '../hooks/useMonitorHistory.js';
import { normalizeApiError } from '../lib/apiHandler.js';
import { formatLocalDateTime } from '../lib/dateTime.js';
import { intervalLabel } from '../lib/monitorDisplay.js';
import { getMonitor, getMonitorStats } from '../services/monitorService.js';

function monitoringLabel(monitor, status) {
  if (!monitor.isActive) return 'Monitoring paused';
  if (status === 'available') return 'Automatic monitoring enabled · Every ' + intervalLabel(monitor.intervalSeconds);
  return status === 'unavailable' ? 'Scheduler unavailable' : 'Scheduler status unknown';
}

function MonitorDetail({ userId, monitorId }) {
  const navigate = useNavigate();
  const [range, setRange] = useState('24h');
  const read = useCallback((signal) => getMonitor(userId, monitorId, signal), [userId, monitorId]);
  const { data, failure, loading, reload } = useMonitorData(read, { liveUpdates: true, monitorId });
  const readStats = useCallback(async (signal) => {
    try {
      return await getMonitorStats(userId, monitorId, range, signal);
    } catch (error) {
      if (!signal.aborted && normalizeApiError(error).code === 'MONITOR_NOT_FOUND') reload();
      throw error;
    }
  }, [userId, monitorId, range, reload]);
  const active = data?.monitor.isActive;
  const stats = useMonitorData(readStats, { respectRetryAfter: true, autoRefresh: active, liveUpdates: true, monitorId });
  const history = useMonitorHistory(userId, monitorId, reload, active);
  const manual = useManualMonitorCheck(userId, monitorId, () => {
    stats.reload();
    history.refreshFirst();
  });
  function refreshDetails() {
    reload();
    stats.reload();
    history.refreshFirst();
  }
  const { isSuspended, monitoringEnabled } = useSelector(selectAuthUser);
  const actions = useMonitorActions(userId, (deleted) => {
    manual.clearResult();
    if (deleted) navigate(monitorsPath, { replace: true });
    else refreshDetails();
  }, async (signal) => {
    try { await read(signal); } catch (error) {
      if (normalizeApiError(error).code !== 'MONITOR_NOT_FOUND') throw error;
    }
  });
  const monitor = data?.monitor;
  const observed = stats.data?.monitor;
  const mismatch = monitor && observed &&
    (monitor.targetRevision !== observed.targetRevision || monitor.name !== observed.name || monitor.isActive !== observed.isActive);
  const historyMismatch = monitor && history.data && monitor.targetRevision !== history.data.targetRevision;
  const checkLabel = manual.uncertainAttempt ? 'Start new check' : 'Check Now';

  return (
    <section className="grid min-w-0 gap-4 sm:gap-5">
      <header className="grid min-w-0 gap-2">
        <Link className="inline-flex min-h-9 w-fit items-center text-primary underline underline-offset-4" to={monitorsPath}>Back to Monitors</Link>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 data-monitor-heading tabIndex={-1} className="min-w-0 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{monitor?.name ?? 'Monitor details'}</h1>
          {monitor && <MonitorStatus active={monitor.isActive} />}
        </div>
      </header>
      <MonitorDialogs actions={actions} />
      {loading && <Loader label="Loading monitor details" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} /><Button variant="outline" onClick={refreshDetails}>Retry loading monitor</Button></Card>}
      {monitor && (
        <>
          <div className="flex flex-wrap gap-2">
            {monitoringEnabled !== false && !isSuspended && monitor.isActive && <Button icon={<Activity />} loading={manual.pending === 'run'} loadingText="Checking…"
              disabled={!!manual.pending || !!actions.dialog || actions.busy || actions.uncertain || manual.secondsLeft > 0}
              onClick={manual.run}>{manual.secondsLeft > 0 ? 'Check again in ' + manual.secondsLeft + 's' : checkLabel}</Button>}
            <MonitorButtons monitor={monitor} actions={actions} disabled={!!manual.pending} hideDelete />
            <Link to={`${incidentsPath}?monitorId=${monitor.id}`}
              className="inline-flex min-h-10 items-center px-2 text-sm font-medium text-primary underline underline-offset-4">View Incidents</Link>
          </div>
          <p className="text-sm text-secondary-foreground">
            {monitoringEnabled === false ? 'Monitoring services temporarily disabled'
              : monitoringLabel(monitor, stats.warning || mismatch ? undefined : stats.data?.schedulerStatus)}
          </p>
          {observed && !mismatch && <LatestObservation monitor={observed} summary={stats.data.summary} />}
          {manual.failure && <AuthError failure={manual.failure} />}
          {manual.uncertainAttempt && <Button variant="outline" className="w-fit"
            loading={manual.pending === 'read'} loadingText="Looking up result…"
            disabled={!!manual.pending || !!actions.dialog || actions.busy || actions.uncertain}
            onClick={manual.reconcile}>Check result</Button>}
        </>
      )}
      <div aria-live="polite" className="empty:absolute">{manual.check && <MonitorCheckResult check={manual.check} />}</div>
      {monitor && <MonitorPerformance {...{ stats, range, setRange, mismatch }}
        reload={mismatch || stats.failure?.code === 'MONITOR_NOT_FOUND' ? refreshDetails : stats.reload} />}
      {monitor && <MonitorCheckHistory history={historyMismatch ? { ...history, data: undefined, refreshFirst: refreshDetails } : history}
        mismatch={historyMismatch} />}
      {monitor && (
        <Card compact className="grid min-w-0 gap-3">
          <h2 className="text-lg font-semibold">Saved configuration</h2>
          <dl className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2"><dt className="font-medium">Target URL</dt><dd className="mt-1 wrap-anywhere">{monitor.targetUrl}</dd></div>
            <div><dt className="font-medium">Check interval</dt><dd className="mt-1">{intervalLabel(monitor.intervalSeconds)}</dd></div>
            <div><dt className="font-medium">Created</dt><dd className="mt-1"><time dateTime={monitor.createdAt}>{formatLocalDateTime(monitor.createdAt)}</time></dd></div>
            <div><dt className="font-medium">Last updated</dt><dd className="mt-1"><time dateTime={monitor.updatedAt}>{formatLocalDateTime(monitor.updatedAt)}</time></dd></div>
          </dl>
          <div className="border-t border-border pt-3">
            <MonitorDeleteButton monitor={monitor} actions={actions} disabled={!!manual.pending} />
          </div>
        </Card>
      )}
    </section>
  );
}

export default function MonitorDetails() {
  const { id } = useSelector(selectAuthUser);
  const { monitorId } = useParams();
  return <MonitorDetail key={`${id}/${monitorId}`} userId={id} monitorId={monitorId} />;
}
