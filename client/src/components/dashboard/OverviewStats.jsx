import { Activity, Clock3, ListChecks, Monitor } from 'lucide-react';
import { formatCount, formatMetric } from '../../lib/dashboardDisplay.js';
import Card from '../common/Card.jsx';

export default function OverviewStats({ summary }) {
  const stats = [
    ['Total monitors', formatCount(summary.totalMonitors), formatCount(summary.activeMonitors) + ' active · ' + formatCount(summary.pausedMonitors) + ' paused', Monitor],
    ['Observed uptime', formatMetric(summary.uptimePercentage, '%'), summary.uptimePercentage === null ? 'No conclusive checks in this range' : 'Based on UP and DOWN samples', Activity],
    ['Average response time', formatMetric(summary.averageResponseTimeMs, ' ms'), summary.responseSampleCount === 0 ? 'No HTTP response samples in this range' : formatCount(summary.responseSampleCount) + ' response samples', Clock3],
    ['Total checks', formatCount(summary.totalChecks), formatCount(summary.manualChecks) + ' manual · ' + formatCount(summary.scheduledChecks) + ' scheduled', ListChecks],
  ];
  return (
    <dl aria-label="Monitoring summary" className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {stats.map(([label, value, caption, Icon]) => (
        <Card key={label} className="min-w-0">
          <dt className="flex items-center gap-2 text-sm font-medium text-secondary-foreground">
            <Icon className="size-4 shrink-0" aria-hidden="true" />{label}
          </dt>
          <dd className="mt-3 text-2xl font-semibold tracking-tight tabular-nums wrap-anywhere">{value}</dd>
          <dd className="mt-1 text-sm text-secondary-foreground">{caption}</dd>
        </Card>
      ))}
    </dl>
  );
}
