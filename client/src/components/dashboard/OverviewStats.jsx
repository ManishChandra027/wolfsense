import { Activity, Clock3, ListChecks, Monitor } from 'lucide-react';
import { formatCount, formatMetric } from '../../lib/dashboardDisplay.js';
import MetricCards from '../common/MetricCards.jsx';

export default function OverviewStats({ summary }) {
  const stats = [
    ['Total monitors', formatCount(summary.totalMonitors), formatCount(summary.activeMonitors) + ' active · ' + formatCount(summary.pausedMonitors) + ' paused', Monitor],
    ['Observed uptime', formatMetric(summary.uptimePercentage, '%'), summary.uptimePercentage === null ? 'No conclusive checks in this range' : 'Based on UP and DOWN samples', Activity],
    ['Average response time', formatMetric(summary.averageResponseTimeMs, ' ms'), summary.responseSampleCount === 0 ? 'No HTTP response samples in this range' : formatCount(summary.responseSampleCount) + ' response samples', Clock3],
    ['Total checks', formatCount(summary.totalChecks), formatCount(summary.manualChecks) + ' manual · ' + formatCount(summary.scheduledChecks) + ' scheduled', ListChecks],
  ];
  return <MetricCards label="Monitoring summary" metrics={stats} />;
}
