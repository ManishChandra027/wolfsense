import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { monitorsPath } from '../../config/navigation.js';
import { formatCount, formatMetric } from '../../lib/dashboardDisplay.js';
import { formatLocalDateTime, formatLocalWithSeconds } from '../../lib/dateTime.js';
import { monitorFailureLabel } from '../../lib/monitorDisplay.js';
import Card from '../common/Card.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };
const bars = {
  UP: 'bg-primary',
  DOWN: 'border-2 border-dashed border-danger',
  UNKNOWN: 'bg-amber-400',
};

function RecentChecks({ monitor }) {
  const { recentChecks: checks, name, latestCheckAt, totalChecks } = monitor;
  const tooltip = useId();
  const [selected, setSelected] = useState(null);
  const selectedIndex = checks.indexOf(selected);
  const check = checks[selectedIndex];
  const counts = [formatCount(monitor.upChecks) + ' up', formatCount(monitor.downChecks) + ' down'];
  if (monitor.unknownChecks) counts.push(formatCount(monitor.unknownChecks) + ' unknown');
  const missing = 8 - checks.length;
  const anchor = ((missing + selectedIndex) / 7) * 100;

  return (
    <div className="text-xs text-secondary-foreground">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 tabular-nums">
        <span title="Last checked">
          <span className="sr-only">Last checked </span>
          {latestCheckAt ? <time dateTime={latestCheckAt}>{formatLocalDateTime(latestCheckAt)}</time> : '—'}
        </span>
        <span className="ml-auto">Total checks <strong className="font-medium text-foreground">{formatCount(totalChecks)}</strong></span>
      </div>
      <div className="relative" onMouseLeave={() => setSelected(null)}
        onKeyDown={(event) => { if (event.key === 'Escape') setSelected(null); }}>
        {checks.length > 0 && <ol className="grid grid-cols-8 gap-1" aria-label={name + ' recent checks'}>
          {Array.from({ length: missing }, (_, i) => (
            <li key={i} aria-hidden="true" className="h-3 self-center rounded-sm bg-control-border opacity-50" />
          ))}
          {checks.map((item, index) => (
            <li key={item.checkedAt + index}>
              <button type="button" className="flex h-8 w-full items-center rounded-sm"
                aria-label={item.outcome + ' at ' + formatLocalWithSeconds(item.checkedAt)}
                aria-describedby={check === item ? tooltip : undefined}
                onMouseEnter={() => setSelected(item)} onFocus={() => setSelected(item)}
                onClick={(event) => { event.currentTarget.focus(); setSelected(item); }} onBlur={() => setSelected(null)}>
                <span className={'h-3 w-full rounded-sm ' + bars[item.outcome] +
                  (check === item ? ' ring-2 ring-foreground ring-offset-2 ring-offset-surface' : '')} />
              </button>
            </li>
          ))}
        </ol>}
        {check && (
          <div id={tooltip} role="tooltip" style={{ left: anchor + '%', transform: `translateX(-${anchor}%)` }}
            className="absolute bottom-full z-10 w-max max-w-[min(100%,17rem)] rounded-lg border border-border bg-surface px-2.5 py-2 text-foreground shadow-lg">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge variant={variants[check.outcome]}>{check.outcome}</StatusBadge>
              <time dateTime={check.checkedAt}>{formatLocalWithSeconds(check.checkedAt)}</time>
            </div>
            <p className="mt-1">{check.source === 'MANUAL' ? 'Manual' : 'Scheduled'} · HTTP {check.statusCode ?? '—'} · {formatMetric(check.responseTimeMs, ' ms')}</p>
            {check.failureCode && <p className="mt-1 text-secondary-foreground">{monitorFailureLabel(check.failureCode)}</p>}
          </div>
        )}
      </div>
      <p className="flex flex-wrap justify-between gap-1">
        {totalChecks ? counts.join(' · ') : 'No checks in this range.'}
        {totalChecks > checks.length && <span>Showing latest {checks.length}</span>}
      </p>
    </div>
  );
}

export default function MonitorCards({ monitors }) {
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      {monitors.map((monitor) => (
        <Card key={monitor.id} className="grid min-w-0 grid-cols-1 grid-rows-[1fr_auto_auto] gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 text-lg font-bold wrap-anywhere">
                  <Link to={monitorsPath + '/' + monitor.id}
                    className="hover:text-primary hover:underline">{monitor.name}</Link>
                </h3>
                {monitor.isActive ? <StatusBadge variant="success">Active</StatusBadge> : (
                  <StatusBadge className="gap-1.5 before:h-2 before:w-4 before:rounded-sm before:border before:border-control-border before:bg-white">Paused</StatusBadge>
                )}
              </div>
              <p className="mt-1 truncate text-sm text-secondary-foreground" title={monitor.endpoint}>{monitor.endpoint}</p>
            </div>
            <StatusBadge variant={variants[monitor.latestOutcome]}>{monitor.latestOutcome ?? 'Pending'}</StatusBadge>
          </div>
          <dl className="grid grid-cols-2 divide-x divide-border rounded-md bg-elevated">
            <div className="min-w-0 p-3">
              <dt className="text-xs text-secondary-foreground">Observed uptime</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">{formatMetric(monitor.uptimePercentage, '%')}</dd>
            </div>
            <div className="min-w-0 p-3">
              <dt className="text-xs text-secondary-foreground">Average response</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">{formatMetric(monitor.averageResponseTimeMs, ' ms')}</dd>
            </div>
          </dl>
          <RecentChecks monitor={monitor} />
        </Card>
      ))}
    </div>
  );
}
