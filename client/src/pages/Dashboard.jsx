import { lazy, Suspense, useCallback, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import StatsControls from '../components/charts/StatsControls.jsx';
import AvailabilityBreakdown from '../components/dashboard/AvailabilityBreakdown.jsx';
import MonitorCards from '../components/dashboard/MonitorCards.jsx';
import OverviewStats from '../components/dashboard/OverviewStats.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { formatLocalDateTime } from '../lib/dateTime.js';
import { getDashboardStats } from '../services/monitorService.js';

const PerformanceCharts = lazy(() => import('../components/charts/PerformanceCharts.jsx'));

function Overview({ user }) {
  const [range, setRange] = useState('24h');
  const read = useCallback((signal) => getDashboardStats(user.id, range, signal), [user.id, range]);
  const { data, failure, loading, reload, waiting, warning } = useMonitorData(read, { respectRetryAfter: true, autoRefresh: true });

  return (
    <section className="grid min-w-0 gap-4 sm:gap-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Overview</h1>
          <p className="mt-1 break-words text-secondary-foreground">Welcome, {user.fullName}.</p>
        </div>
        <Link to={monitorsPath}
          className="inline-flex min-h-11 items-center rounded-md border border-control-border px-3 text-sm font-medium hover:bg-control-hover">Open Monitors</Link>
      </header>
      <StatsControls {...{ range, setRange, loading, failure, reload, waiting }} />
      {warning && <p role="status" className="text-sm text-secondary-foreground">{warning}</p>}
      {loading && <Loader label="Loading monitoring statistics" />}
      {data && (
        <>
          <OverviewStats summary={data.summary} />
          <AvailabilityBreakdown summary={data.summary} />
          {data.monitors.length === 0 ? (
            <Card compact>
              <h2 className="text-lg font-semibold">No monitors yet</h2>
              <p className="mt-1 text-secondary-foreground">Open Monitors and add an endpoint to start recording checks.</p>
            </Card>
          ) : (
            <>
              <section className="grid min-w-0 gap-3" aria-labelledby="performance-title">
                <h2 id="performance-title" className="text-lg font-semibold">Performance</h2>
                <p className="text-sm text-secondary-foreground">
                  {formatLocalDateTime(data.from)} – {formatLocalDateTime(data.to)}. First and last buckets can be partial.
                </p>
                {data.summary.totalChecks === 0 && (
                  <p className="text-sm text-secondary-foreground">Statistics become available when checks are recorded in this range.</p>
                )}
                <Suspense fallback={<Loader label="Loading performance charts" />}>
                  <PerformanceCharts series={data.series} interval={data.bucketInterval} />
                </Suspense>
              </section>
              <section className="grid min-w-0 gap-3" aria-labelledby="monitor-overview-title">
                <h2 id="monitor-overview-title" className="text-lg font-semibold">Monitor overview</h2>
                <p className="text-sm text-secondary-foreground">
                  {formatLocalDateTime(data.from)} – {formatLocalDateTime(data.to)}
                </p>
                <MonitorCards monitors={data.monitors} />
              </section>
            </>
          )}
          <p className="text-sm text-secondary-foreground">
            Data snapshot <time dateTime={data.to}>{formatLocalDateTime(data.to)}</time>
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
