import { useCallback } from 'react';
import { useSelector } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import { MonitorButtons, MonitorDialogs, MonitorStatus } from '../components/monitors/MonitorControls.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorActions } from '../hooks/useMonitorActions.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { normalizeApiError } from '../lib/apiHandler.js';
import { intervalLabel, monitorDate } from '../lib/monitorDisplay.js';
import { getMonitor } from '../services/monitorService.js';

function MonitorDetail({ userId, monitorId }) {
  const navigate = useNavigate();
  const read = useCallback((signal) => getMonitor(userId, monitorId, signal), [userId, monitorId]);
  const { data, failure, loading, reload } = useMonitorData(read);
  const actions = useMonitorActions(userId, (deleted) => {
    if (deleted) navigate(monitorsPath, { replace: true });
    else reload();
  }, async (signal) => {
    try { await read(signal); } catch (error) {
      if (normalizeApiError(error).code !== 'MONITOR_NOT_FOUND') throw error;
    }
  });
  const monitor = data?.monitor;

  return (
    <section className="grid min-w-0 gap-5">
      <Link className="w-fit text-primary underline underline-offset-4" to={monitorsPath}>Back to Monitors</Link>
      <h1 data-monitor-heading tabIndex={-1} className="text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{monitor?.name ?? 'Monitor details'}</h1>
      <MonitorDialogs actions={actions} />
      {loading && <Loader label="Loading monitor details" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} /><Button variant="outline" onClick={reload}>Retry loading monitor</Button></Card>}
      {monitor && (
        <Card className="grid min-w-0 gap-5">
          <MonitorButtons monitor={monitor} actions={actions} />
          <dl className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2"><dt className="font-medium">Target URL</dt><dd className="mt-1 wrap-anywhere">{monitor.targetUrl}</dd></div>
            <div><dt className="font-medium">Check interval</dt><dd className="mt-1">{intervalLabel(monitor.intervalSeconds)}</dd></div>
            <div><dt className="font-medium">Configuration state</dt><dd className="mt-1"><MonitorStatus active={monitor.isActive} /></dd></div>
            <div><dt className="font-medium">Created</dt><dd className="mt-1"><time dateTime={monitor.createdAt}>{monitorDate(monitor.createdAt)}</time></dd></div>
            <div><dt className="font-medium">Last updated</dt><dd className="mt-1"><time dateTime={monitor.updatedAt}>{monitorDate(monitor.updatedAt)}</time></dd></div>
          </dl>
          <p className="border-t border-border pt-4 text-secondary-foreground">Availability history will appear when the health-check engine records results.</p>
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
