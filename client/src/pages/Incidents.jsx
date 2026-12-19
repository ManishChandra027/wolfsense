import { useCallback, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import { incidentsPath, monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { formatLocalWithSeconds, timeZone } from '../lib/dateTime.js';
import { incidentDuration } from '../lib/incidentDisplay.js';
import { listIncidents } from '../services/incidentService.js';
import { incidentMonitorId } from '../validations/incident.validation.js';

const states = {
  OPEN: ['Open', 'danger'],
  RESOLVED: ['Resolved', 'success'],
  CANCELLED: ['Cancelled', 'neutral'],
};
const reasons = { RECOVERED: 'Recovered', TARGET_CHANGED: 'Target changed', MONITOR_PAUSED: 'Monitor paused' };
const linkStyle = 'font-medium text-primary underline underline-offset-4 wrap-anywhere';
const columns = 'xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)]';

function IncidentRows({ incidents }) {
  return (
    <div className="min-w-0">
      <div aria-hidden="true" className={`hidden gap-4 border-b border-border pb-3 text-xs font-medium text-secondary-foreground xl:grid ${columns}`}>
        <span>Monitor</span><span>Started</span><span>Ended</span><span>Duration</span><span>Status</span>
      </div>
      <ul aria-label="Incident history" className="divide-y divide-border">
        {incidents.map((row) => (
          <li key={row.id} className={`grid min-w-0 grid-cols-2 items-start gap-x-4 gap-y-3 py-4 text-sm last:pb-1 ${columns}`}>
            <div className="grid min-w-0 justify-items-start gap-1">
              <Link className={linkStyle} to={`${monitorsPath}/${row.monitorId}`}>{row.monitorName}</Link>
              {row.isHistorical && <StatusBadge variant="info">Previous target</StatusBadge>}
            </div>
            {[['Started', row.startedAt], ['Ended', row.endedAt]].map(([label, value]) => (
              <div key={label} className="min-w-0 tabular-nums">
                <span className="block text-xs text-secondary-foreground xl:sr-only">{label}</span>
                {value ? <time dateTime={value}>{formatLocalWithSeconds(value)}</time> : '—'}
              </div>
            ))}
            <div className="col-span-2 flex items-baseline gap-2 tabular-nums xl:col-span-1">
              <span className="text-xs text-secondary-foreground xl:sr-only">Duration</span>
              {incidentDuration(row)}
            </div>
            <div className="col-start-2 row-start-1 grid justify-items-start gap-1 xl:col-start-5">
              <StatusBadge variant={states[row.status][1]}>{states[row.status][0]}</StatusBadge>
              {row.endReason && <span className="text-xs text-secondary-foreground">{reasons[row.endReason]}</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function IncidentHistory({ userId, monitorId }) {
  const [status, setStatus] = useState();
  const [cursors, setCursors] = useState([undefined]);
  const [snapshot, setSnapshot] = useState(null);
  const cursor = cursors.at(-1);
  const read = useCallback((signal) => listIncidents(userId, { status, monitorId, cursor }, signal),
    [userId, status, monitorId, cursor]);
  const { data, loading, waiting, failure, reload } = useMonitorData(read, { respectRetryAfter: true, autoRefresh: !cursor, monitorId });
  const recoverable = failure && (['network', 'timeout'].includes(failure.kind) ||
    failure.status === 429 || failure.status >= 500);
  const page = data ?? (loading || recoverable ? snapshot : null);
  const blocked = loading || waiting;
  const missing = failure?.code === 'MONITOR_NOT_FOUND';

  function navigatePage(stack) {
    setSnapshot(null);
    setCursors(stack);
  }

  return (
    <>
      {monitorId && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {!missing && <span className="min-w-0 wrap-anywhere">Monitor · <Link className={linkStyle}
            to={`${monitorsPath}/${monitorId}`}>{page?.incidents[0]?.monitorName ?? monitorId}</Link></span>}
          <Link className={linkStyle} to={incidentsPath}>All incidents</Link>
        </div>
      )}
      {!missing && <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Incident status" className="grid grid-cols-2 gap-2 sm:flex">
          {[undefined, ...Object.keys(states)].map((value) => (
            <Button key={value ?? 'all'} variant={status === value ? 'primary' : 'outline'}
              aria-pressed={status === value} disabled={waiting}
              onClick={() => { setStatus(value); navigatePage([undefined]); }}>
              {value ? states[value][0] : 'All'}
            </Button>
          ))}
        </div>
        <Button variant="outline" icon={<RefreshCw />} disabled={blocked}
          onClick={() => { setSnapshot(page); reload(); }}>{failure ? 'Retry' : 'Refresh'}</Button>
      </div>}
      {loading && <Loader label={page ? 'Refreshing incidents' : 'Loading incidents'} />}
      {failure && <AuthError failure={{ ...failure, retryAfterSeconds: waiting ? failure.retryAfterSeconds : null }} />}
      {failure && page && <p role="status" className="text-sm text-secondary-foreground">Showing the last available incident history.</p>}
      {page && (
        <Card compact className="grid min-w-0 gap-3">
          {page.incidents.length ? <IncidentRows incidents={page.incidents} /> : (
            <p role="status" className="py-4 text-sm text-secondary-foreground">
              {cursor ? 'No more incidents on this page.' : status ? 'No incidents match this status.' :
                monitorId ? 'No incidents for this monitor yet.' : 'No incidents recorded yet.'}
            </p>
          )}
        </Card>
      )}
      {!missing && (cursor || page?.pagination.hasMore) && (
        <nav aria-label="Incident pages" className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="outline" disabled={blocked || !cursor}
            onClick={() => navigatePage(cursors.slice(0, -1))}>Previous</Button>
          <span aria-live="polite" className="text-sm text-secondary-foreground">Page {cursors.length}</span>
          <Button variant="outline" disabled={blocked || !page?.pagination.hasMore}
            onClick={() => navigatePage([...cursors, page.pagination.nextCursor])}>Next</Button>
        </nav>
      )}
    </>
  );
}

export default function Incidents() {
  const { id } = useSelector(selectAuthUser);
  const [params] = useSearchParams();
  const ids = params.getAll('monitorId');
  const monitor = incidentMonitorId.optional().safeParse(ids[0]);
  return (
    <section className="grid min-w-0 gap-4 sm:gap-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Incidents</h1>
        <p className="mt-1 text-secondary-foreground">Review outages, recoveries and cancellations. Times shown in {timeZone}.</p>
      </header>
      {!monitor.success || ids.length > 1 ? (
        <Card className="grid justify-items-start gap-3">
          <p role="alert">This monitor link is invalid.</p>
          <Link className={linkStyle} to={incidentsPath}>All incidents</Link>
        </Card>
      ) : <IncidentHistory key={`${id}/${monitor.data ?? 'all'}`} userId={id} monitorId={monitor.data} />}
    </section>
  );
}
