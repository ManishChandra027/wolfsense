import { useEffect, useId, useRef, useState } from 'react';
import { formatCount, formatMetric } from '../../lib/dashboardDisplay.js';
import { formatLocalDateTime, formatLocalWithSeconds } from '../../lib/dateTime.js';
import { monitorFailureLabel } from '../../lib/monitorDisplay.js';
import StatusBadge from '../common/StatusBadge.jsx';

const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };
const bars = {
  UP: 'bg-primary',
  DOWN: 'border-2 border-dashed border-danger',
  UNKNOWN: 'bg-amber-400',
};

export default function RecentChecks({ monitor, summary }) {
  const { recentChecks, name, latestCheckAt } = monitor;
  const { totalChecks, upChecks, downChecks, unknownChecks } = summary ?? monitor;
  const expanded = Boolean(summary);
  const container = useRef(null);
  const [capacity, setCapacity] = useState(60);
  useEffect(() => {
    if (!expanded || typeof ResizeObserver === 'undefined') return;
    // Allow 12px for each bar plus its 4px grid gap.
    const observer = new ResizeObserver(([entry]) => {
      setCapacity(Math.max(1, Math.min(60, Math.floor((entry.contentRect.width + 4) / 16))));
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [expanded]);
  const checks = expanded ? recentChecks.slice(-capacity) : recentChecks;
  const tooltip = useId();
  const [selected, setSelected] = useState(null);
  const selectedIndex = checks.indexOf(selected);
  const check = checks[selectedIndex];
  const counts = [formatCount(upChecks) + ' up', formatCount(downChecks) + ' down'];
  if (unknownChecks) counts.push(formatCount(unknownChecks) + ' unknown');
  const columns = expanded ? checks.length : 8;
  const missing = columns - checks.length;
  const anchor = columns > 1 ? ((missing + selectedIndex) / (columns - 1)) * 100 : 50;

  return (
    <div ref={container} className="min-w-0 text-xs text-secondary-foreground">
      {!expanded && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 tabular-nums">
        <span title="Last checked">
          <span className="sr-only">Last checked </span>
          {latestCheckAt ? <time dateTime={latestCheckAt}>{formatLocalDateTime(latestCheckAt)}</time> : '—'}
        </span>
        <span className="ml-auto">Total checks <strong className="font-medium text-foreground">{formatCount(totalChecks)}</strong></span>
      </div>}
      <div className="relative" onMouseLeave={() => setSelected(null)}
        onKeyDown={(event) => { if (event.key === 'Escape') setSelected(null); }}>
        {checks.length > 0 && <ol className="grid gap-1"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} aria-label={name + ' recent checks'}>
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
        <span>{expanded && <strong className="font-medium text-foreground">Total checks {formatCount(totalChecks)} · </strong>}
          {totalChecks ? counts.join(' · ') : 'No checks in this range.'}</span>
        {(expanded || totalChecks > checks.length) && <span>Showing latest {checks.length}</span>}
      </p>
    </div>
  );
}
