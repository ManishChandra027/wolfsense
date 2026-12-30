import { useCallback, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import { MonitorButtons, MonitorDialogs, MonitorStatus } from '../components/monitors/MonitorControls.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorActions } from '../hooks/useMonitorActions.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { formatLocalWithSeconds } from '../lib/dateTime.js';
import { intervalLabel } from '../lib/monitorDisplay.js';
import { listMonitors } from '../services/monitorService.js';

function MonitorList({ userId }) {
  const [filter, setFilter] = useState('all');
  const [cursors, setCursors] = useState([undefined]);
  const cursor = cursors.at(-1);
  const isActive = filter === 'all' ? undefined : filter === 'active';
  const read = useCallback((signal) => listMonitors(userId, { limit: 10, cursor, isActive }, signal), [userId, cursor, isActive]);
  const { data, failure, loading, reload } = useMonitorData(read, { liveUpdates: true });

  function refreshFirst() {
    setCursors([undefined]);
    reload();
  }

  const { isSuspended } = useSelector(selectAuthUser);
  const actions = useMonitorActions(userId, refreshFirst, async (signal) => {
    await listMonitors(userId, { limit: 20 }, signal);
    if (!signal.aborted) setFilter('all');
  });
  const { pagination, usage } = data ?? {};
  const full = usage && usage.used >= usage.limit;

  return (
    <section className="grid min-w-0 gap-4 sm:gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 data-monitor-heading tabIndex={-1} className="text-2xl font-semibold tracking-tight sm:text-3xl">Monitors</h1>
          <p className="mt-1 text-secondary-foreground">Manage saved endpoints and their check intervals.</p>
          {usage && <p className="mt-2 text-sm font-medium tabular-nums">
            {usage.used} / {usage.limit} monitors
            {full && <span className="text-secondary-foreground"> · Limit reached. Delete a monitor to free space.</span>}
          </p>}
        </div>
        <Button size="lg" icon={<Plus />} onClick={() => actions.open('create')}
          disabled={isSuspended || full || loading || Boolean(failure) || actions.busy || actions.uncertain}>Add monitor</Button>
      </div>
      <MonitorDialogs actions={actions} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div role="group" aria-label="Monitor state" className="flex flex-wrap gap-1.5">
          {['All', 'Active', 'Paused'].map((label) => (
            <Button key={label} variant={filter === label.toLowerCase() ? 'primary' : 'outline'}
              aria-pressed={filter === label.toLowerCase()} disabled={actions.busy}
              onClick={() => { setFilter(label.toLowerCase()); setCursors([undefined]); }}>{label}</Button>
          ))}
        </div>
        <Button variant="outline" icon={<RefreshCw />} onClick={reload} disabled={actions.busy}>Refresh list</Button>
      </div>
      {loading && <Loader label="Loading monitors" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} /><Button variant="outline" onClick={reload}>Retry loading monitors</Button></Card>}
      {data?.monitors.length === 0 && <Card compact>
        <p className="font-medium">{filter === 'all' ? 'No monitors on this page.' : `No ${filter} monitors on this page.`}</p>
        <p className="mt-1 text-sm text-secondary-foreground">
          {cursor ? 'Go back to a previous page.' : filter !== 'all' ? 'Choose All to see monitors in other states.'
            : isSuspended ? 'You can add monitors after reactivation.' : 'Add a monitor to track an endpoint.'}
        </p>
      </Card>}
      {data?.monitors.length > 0 && (
        <ul className="grid gap-3" aria-label="Saved monitors">
          {data.monitors.map((monitor) => (
            <li key={monitor.id}>
              <Card compact className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-center">
                <div className="min-w-0">
                  <Link to={`${monitorsPath}/${monitor.id}`} className="inline-flex min-h-8 items-center font-semibold wrap-anywhere text-primary underline underline-offset-4">{monitor.name}</Link>
                  <p className="mt-1 wrap-anywhere text-secondary-foreground">{monitor.targetUrl}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-foreground">
                    <MonitorStatus active={monitor.isActive} />
                    <span>{intervalLabel(monitor.intervalSeconds)}</span>
                    <time dateTime={monitor.updatedAt}>Updated {formatLocalWithSeconds(monitor.updatedAt)}</time>
                  </div>
                </div>
                <MonitorButtons monitor={monitor} actions={actions} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      <nav aria-label="Monitor pages" className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={cursors.length < 2 || loading || actions.busy}
          onClick={() => setCursors((items) => items.slice(0, -1))}>Previous</Button>
        <Button variant="outline" disabled={!pagination?.hasMore || actions.busy}
          onClick={() => setCursors((items) => [...items, pagination.nextCursor])}>Next</Button>
      </nav>
    </section>
  );
}

export default function Monitors() {
  const { id } = useSelector(selectAuthUser);
  return <MonitorList key={id} userId={id} />;
}
