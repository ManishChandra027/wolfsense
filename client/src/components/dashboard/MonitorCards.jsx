import { Link } from 'react-router-dom';
import { monitorsPath } from '../../config/navigation.js';
import { formatMetric } from '../../lib/dashboardDisplay.js';
import RecentChecks from '../monitors/RecentChecks.jsx';
import Card from '../common/Card.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };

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
