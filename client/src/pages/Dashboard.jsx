import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import AvailabilityBreakdown from '../components/dashboard/AvailabilityBreakdown.jsx';
import MonitorOverview from '../components/dashboard/MonitorOverview.jsx';
import OverviewStats from '../components/dashboard/OverviewStats.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { formatUtc } from '../lib/dashboardDisplay.js';
import { getDashboardStats } from '../services/monitorService.js';
import { dashboardRanges } from '../validations/monitorStats.validation.js';

const PerformanceCharts = lazy(() => import('../components/charts/PerformanceCharts.jsx'));

function OverviewControls({ range, setRange, loading, failure, reload }) {
  const retryAfter = failure?.retryAfterSeconds ?? 0;
  const [waiting, setWaiting] = useState(retryAfter > 0);
  useEffect(() => {
    if (!retryAfter) return;
    const timer = setTimeout(() => setWaiting(false), retryAfter * 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm font-medium">
          Time range
          <select value={range} disabled={waiting} onChange={(event) => setRange(event.target.value)}
            className="min-h-10 rounded-md border border-control-border bg-surface px-3 text-foreground disabled:text-secondary-foreground">
            {Object.entries(dashboardRanges).map(([value, { label }]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <Button variant="outline" icon={<RefreshCw />} disabled={loading || waiting} onClick={reload}>
          {failure ? 'Retry' : 'Refresh'}
        </Button>
      </div>
      {failure && <AuthError failure={waiting ? failure : { ...failure, retryAfterSeconds: null }} />}
    </>
  );
}

function Overview({ user }) {
  const [range, setRange] = useState('24h');
  const read = useCallback((signal) => getDashboardStats(user.id, range, signal), [user.id, range]);
  const { data, failure, loading, reload } = useMonitorData(read);

  return (
    <section className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Overview</h1>
          <p className="mt-1 break-words text-secondary-foreground">Welcome, {user.fullName}.</p>
        </div>
        <Link to={monitorsPath}
          className="inline-flex min-h-10 items-center rounded-md border border-control-border px-3 text-sm font-medium hover:bg-control-hover">Open Monitors</Link>
      </header>
      <OverviewControls key={failure ? 'failed' : 'ready'} {...{ range, setRange, loading, failure, reload }} />
      {loading && <Loader label="Loading monitoring statistics" />}
      {data && (
        <>
          <OverviewStats summary={data.summary} />
          <AvailabilityBreakdown summary={data.summary} />
          {data.monitors.length === 0 ? (
            <Card>
              <h2 className="text-lg font-semibold">No monitors yet</h2>
              <p className="mt-1 text-secondary-foreground">Add a monitor to start tracking an endpoint.</p>
            </Card>
          ) : (
            <>
              <section className="grid min-w-0 gap-3" aria-labelledby="performance-title">
                <h2 id="performance-title" className="text-lg font-semibold">Performance</h2>
                <p className="text-sm text-secondary-foreground">
                  {formatUtc(data.from)} – {formatUtc(data.to)}. First and last UTC buckets can be partial.
                </p>
                {data.summary.totalChecks === 0 && (
                  <p className="text-sm text-secondary-foreground">Statistics become available when checks are recorded in this range.</p>
                )}
                <Suspense fallback={<Loader label="Loading performance charts" />}>
                  <PerformanceCharts series={data.series} interval={data.bucketInterval} />
                </Suspense>
              </section>
              <MonitorOverview monitors={data.monitors} />
            </>
          )}
          <p className="text-sm text-secondary-foreground">
            Data snapshot <time dateTime={data.to}>{formatUtc(data.to)}</time>
          </p>
        </>
      )}
    </section>
  );
}

export default function Dashboard() {
  const user = useSelector(selectAuthUser);
  return <Overview key={user.id} user={user} />;
}
