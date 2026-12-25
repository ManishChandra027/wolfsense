import { lazy, Suspense } from 'react';
import { formatLocalDateTime } from '../../lib/dateTime.js';
import { formatCount, formatMetric } from '../../lib/dashboardDisplay.js';
import { monitorFailureLabel } from '../../lib/monitorDisplay.js';
import StatsControls from '../charts/StatsControls.jsx';
import Card from '../common/Card.jsx';
import Loader from '../common/Loader.jsx';
import MetricCards from '../common/MetricCards.jsx';
import RecentChecks from './RecentChecks.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const PerformanceCharts = lazy(() => import('../charts/PerformanceCharts.jsx'));
const outcomeVariants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };

export function LatestObservation({ monitor, summary }) {
  const { latestOutcome, latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode } = monitor;
  return (
    <Card compact className="grid min-w-0 gap-3" role="region" aria-labelledby="latest-observation-title">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="latest-observation-title" className="text-lg font-semibold">Latest observed availability</h2>
        <StatusBadge variant={outcomeVariants[latestOutcome]}>{latestOutcome ?? 'Pending'}</StatusBadge>
      </div>
      {latestCheckAt ? (
        <>
          <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="font-medium">Checked at</dt><dd><time dateTime={latestCheckAt}>{formatLocalDateTime(latestCheckAt)}</time></dd></div>
            <div><dt className="font-medium">HTTP status</dt><dd className="tabular-nums">{latestStatusCode ?? '—'}</dd></div>
            <div><dt className="font-medium">Response time</dt><dd className="tabular-nums">{formatMetric(latestResponseTimeMs, ' ms')}</dd></div>
          </dl>
          {latestFailureCode && <p className="text-sm text-secondary-foreground">{monitorFailureLabel(latestFailureCode)}</p>}
          <p className="text-sm text-secondary-foreground">Latest retained check for the current target across all time ranges.</p>
          {monitor.recentChecks.length > 0 && <RecentChecks monitor={monitor} summary={summary} />}
        </>
      ) : <p className="text-sm text-secondary-foreground">No retained checks for the current target yet.</p>}
    </Card>
  );
}

function PerformanceSummary({ summary }) {
  const metrics = [
    ['Observed uptime', formatMetric(summary.uptimePercentage, '%'), 'Based on UP and DOWN checks'],
    ['Average response time', formatMetric(summary.averageResponseTimeMs, ' ms'), formatCount(summary.responseSampleCount) + ' response samples'],
    ['Total checks', formatCount(summary.totalChecks), formatCount(summary.manualChecks) + ' manual · ' + formatCount(summary.scheduledChecks) + ' scheduled'],
    ['DOWN checks', formatCount(summary.downChecks), formatCount(summary.upChecks) + ' UP · ' + formatCount(summary.unknownChecks) + ' UNKNOWN'],
  ];
  return <MetricCards label="Performance summary" metrics={metrics} />;
}

export default function MonitorPerformance({ stats, range, setRange, mismatch, reload }) {
  const { data, loading, waiting, failure } = stats;
  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="monitor-performance-title">
      <h2 id="monitor-performance-title" className="text-lg font-semibold">Performance</h2>
      <StatsControls {...{ range, setRange, loading, waiting, failure, reload }} label=" statistics" />
      {stats.warning && <p role="status" className="text-sm text-secondary-foreground">{stats.warning}</p>}
      {loading && <Loader label="Loading monitor statistics" />}
      {mismatch && <Card compact role="status">The saved configuration and statistics disagree. Refresh statistics to reload both snapshots.</Card>}
      {data && !mismatch && (
        <>
          <p className="text-sm text-secondary-foreground">
            {formatLocalDateTime(data.from)} – {formatLocalDateTime(data.to)}. First and last buckets can be partial.
          </p>
          <PerformanceSummary summary={data.summary} />
          <p className="text-sm text-secondary-foreground">
            {data.summary.totalChecks === 0
              ? 'No checks were recorded in this range.'
              : 'Observed uptime is based on conclusive check samples. Downtime duration is unavailable.'}
          </p>
          <Suspense fallback={<Loader label="Loading performance charts" />}>
            <PerformanceCharts series={data.series} interval={data.bucketInterval} />
          </Suspense>
          <p className="text-sm text-secondary-foreground">
            Data snapshot <time dateTime={data.to}>{formatLocalDateTime(data.to)}</time>
          </p>
        </>
      )}
    </section>
  );
}
