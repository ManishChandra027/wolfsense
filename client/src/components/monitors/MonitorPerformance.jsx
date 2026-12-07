import { lazy, Suspense } from 'react';
import { formatCount, formatMetric, formatUtc } from '../../lib/dashboardDisplay.js';
import { monitorFailureLabels } from '../../lib/monitorDisplay.js';
import StatsControls from '../charts/StatsControls.jsx';
import Card from '../common/Card.jsx';
import Loader from '../common/Loader.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const PerformanceCharts = lazy(() => import('../charts/PerformanceCharts.jsx'));
const outcomeVariants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };

function LatestObservation({ monitor }) {
  const { latestOutcome, latestCheckAt, latestStatusCode, latestResponseTimeMs, latestFailureCode } = monitor;
  return (
    <Card className="grid min-w-0 gap-3" role="region" aria-labelledby="latest-observation-title">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="latest-observation-title" className="text-lg font-semibold">Latest observed availability</h2>
        <StatusBadge variant={outcomeVariants[latestOutcome]}>{latestOutcome ?? 'Pending'}</StatusBadge>
      </div>
      {latestCheckAt ? (
        <>
          <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="font-medium">Checked at</dt><dd><time dateTime={latestCheckAt}>{formatUtc(latestCheckAt)}</time></dd></div>
            <div><dt className="font-medium">HTTP status</dt><dd className="tabular-nums">{latestStatusCode ?? '—'}</dd></div>
            <div><dt className="font-medium">Response time</dt><dd className="tabular-nums">{formatMetric(latestResponseTimeMs, ' ms')}</dd></div>
          </dl>
          {latestFailureCode && <p className="text-sm text-secondary-foreground">{monitorFailureLabels[latestFailureCode]}</p>}
          <p className="text-sm text-secondary-foreground">Latest retained check for the current target across all time ranges.</p>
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
  return (
    <dl aria-label="Performance summary" className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map(([label, value, caption]) => (
        <Card key={label} className="min-w-0">
          <dt className="text-sm font-medium text-secondary-foreground">{label}</dt>
          <dd className="mt-3 text-2xl font-semibold tracking-tight tabular-nums wrap-anywhere">{value}</dd>
          <dd className="mt-1 text-sm text-secondary-foreground">{caption}</dd>
        </Card>
      ))}
    </dl>
  );
}

export default function MonitorPerformance({ stats, range, setRange, mismatch, reload }) {
  const { data, loading, waiting, failure } = stats;
  return (
    <>
      {data && !mismatch && <LatestObservation monitor={data.monitor} />}
      <section className="grid min-w-0 gap-3" aria-labelledby="monitor-performance-title">
        <h2 id="monitor-performance-title" className="text-lg font-semibold">Performance</h2>
        <StatsControls {...{ range, setRange, loading, waiting, failure, reload }} label=" statistics" />
        {loading && <Loader label="Loading monitor statistics" />}
        {mismatch && <Card role="status">The saved configuration and statistics disagree. Refresh statistics to reload both snapshots.</Card>}
        {data && !mismatch && (
          <>
            <p className="text-sm text-secondary-foreground">
              {formatUtc(data.from)} – {formatUtc(data.to)}. First and last UTC buckets can be partial.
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
              Data snapshot <time dateTime={data.to}>{formatUtc(data.to)}</time>
            </p>
          </>
        )}
      </section>
    </>
  );
}
