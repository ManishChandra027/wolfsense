import { Link } from 'react-router-dom';
import { monitorsPath } from '../../config/navigation.js';
import { formatCount, formatMetric, formatUtc } from '../../lib/dashboardDisplay.js';
import Card from '../common/Card.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };

export default function MonitorOverview({ monitors }) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Monitor overview</h2>
        <Link to={monitorsPath} className="text-sm font-medium text-primary underline underline-offset-4">Manage monitors</Link>
      </div>
      <ul className="mt-3 divide-y divide-border" aria-label="Monitor summaries">
        {monitors.map((monitor) => (
          <li key={monitor.id} className="grid min-w-0 gap-3 py-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="min-w-0">
              <Link to={monitorsPath + '/' + monitor.id}
                className="font-semibold wrap-anywhere text-primary underline underline-offset-4">{monitor.name}</Link>
              <div className="mt-2 flex flex-wrap gap-2" aria-label="Configuration and latest observed result">
                {!monitor.isActive && <StatusBadge>Paused</StatusBadge>}
                <StatusBadge variant={variants[monitor.latestOutcome] ?? 'neutral'}>{monitor.latestOutcome ?? 'Pending'}</StatusBadge>
              </div>
            </div>
            <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
              <div><dt className="text-secondary-foreground">Uptime</dt><dd className="tabular-nums">{formatMetric(monitor.uptimePercentage, '%')}</dd></div>
              <div><dt className="text-secondary-foreground">Response time</dt><dd className="tabular-nums">{formatMetric(monitor.averageResponseTimeMs, ' ms')}</dd></div>
              <div><dt className="text-secondary-foreground">Checks</dt><dd className="tabular-nums">{formatCount(monitor.totalChecks)}</dd></div>
              <div><dt className="text-secondary-foreground">Last checked</dt><dd>{monitor.latestCheckAt ? (
                <time dateTime={monitor.latestCheckAt}>{formatUtc(monitor.latestCheckAt)}</time>
              ) : '—'}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
    </Card>
  );
}
