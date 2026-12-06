import { useCallback } from 'react';
import { Activity } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import MonitorCheckResult from '../components/monitors/MonitorCheckResult.jsx';
import { MonitorButtons, MonitorDialogs, MonitorStatus } from '../components/monitors/MonitorControls.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorActions } from '../hooks/useMonitorActions.js';
import { useManualMonitorCheck } from '../hooks/useManualMonitorCheck.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { normalizeApiError } from '../lib/apiHandler.js';
import { intervalLabel, monitorDate } from '../lib/monitorDisplay.js';
import { getMonitor } from '../services/monitorService.js';

function MonitorDetail({ userId, monitorId }) {
  const navigate = useNavigate();
  const read = useCallback((signal) => getMonitor(userId, monitorId, signal), [userId, monitorId]);
  const { data, failure, loading, reload } = useMonitorData(read);
  const manual = useManualMonitorCheck(userId, monitorId);
  const actions = useMonitorActions(userId, (deleted) => {
    manual.clearResult();
    if (deleted) navigate(monitorsPath, { replace: true });
    else reload();
  }, async (signal) => {
    try { await read(signal); } catch (error) {
      if (normalizeApiError(error).code !== 'MONITOR_NOT_FOUND') throw error;
    }
  });
  const monitor = data?.monitor;
  const checkLabel = manual.uncertainAttempt ? 'Start new check' : 'Check Now';

  return (
    <section className="grid min-w-0 gap-5">
      <Link className="w-fit text-primary underline underline-offset-4" to={monitorsPath}>Back to Monitors</Link>
      <h1 data-monitor-heading tabIndex={-1} className="text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{monitor?.name ?? 'Monitor details'}</h1>
      <MonitorDialogs actions={actions} />
      {loading && <Loader label="Loading monitor details" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} /><Button variant="outline" onClick={reload}>Retry loading monitor</Button></Card>}
      {monitor && (
        <Card className="grid min-w-0 gap-5">
          <div className="flex flex-wrap gap-3">
            {monitor.isActive && <Button size="sm" icon={<Activity />} loading={manual.pending === 'run'} loadingText="Checking…"
              disabled={!!manual.pending || !!actions.dialog || actions.busy || actions.uncertain || manual.secondsLeft > 0}
              onClick={manual.run}>{manual.secondsLeft > 0 ? 'Check again in ' + manual.secondsLeft + 's' : checkLabel}</Button>}
            <MonitorButtons monitor={monitor} actions={actions} disabled={!!manual.pending} />
          </div>
          <dl className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2"><dt className="font-medium">Target URL</dt><dd className="mt-1 wrap-anywhere">{monitor.targetUrl}</dd></div>
            <div><dt className="font-medium">Check interval</dt><dd className="mt-1">{intervalLabel(monitor.intervalSeconds)}</dd></div>
            <div><dt className="font-medium">Configuration state</dt><dd className="mt-1"><MonitorStatus active={monitor.isActive} /></dd></div>
            <div><dt className="font-medium">Created</dt><dd className="mt-1"><time dateTime={monitor.createdAt}>{monitorDate(monitor.createdAt)}</time></dd></div>
            <div><dt className="font-medium">Last updated</dt><dd className="mt-1"><time dateTime={monitor.updatedAt}>{monitorDate(monitor.updatedAt)}</time></dd></div>
          </dl>
          {manual.failure && <AuthError failure={manual.failure} />}
          {manual.uncertainAttempt && <Button variant="outline" className="w-fit"
            loading={manual.pending === 'read'} loadingText="Looking up result…"
            disabled={!!manual.pending || !!actions.dialog || actions.busy || actions.uncertain}
            onClick={manual.reconcile}>Check result</Button>}
        </Card>
      )}
      <div aria-live="polite">{manual.check && <MonitorCheckResult check={manual.check} />}</div>
    </section>
  );
}

export default function MonitorDetails() {
  const { id } = useSelector(selectAuthUser);
  const { monitorId } = useParams();
  return <MonitorDetail key={`${id}/${monitorId}`} userId={id} monitorId={monitorId} />;
}
