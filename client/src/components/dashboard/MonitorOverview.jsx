import { Link } from 'react-router-dom';
import { monitorsPath } from '../../config/navigation.js';
import { formatCount, formatMetric, formatUtc } from '../../lib/dashboardDisplay.js';
import Card from '../common/Card.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };
const headings = ['Monitor', 'Configuration', 'Latest result', 'Uptime', 'Response time', 'Checks', 'Last checked'];

export default function MonitorOverview({ monitors }) {
  return (
    <Card compact className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Monitor overview</h2>
        <Link to={monitorsPath} className="inline-flex min-h-9 items-center text-sm font-medium text-primary underline underline-offset-4">Manage monitors</Link>
      </div>
      <table role="table" aria-label="Monitor summaries" className="mt-2 block w-full table-fixed text-left xl:table">
        <thead role="rowgroup" className="sr-only xl:not-sr-only xl:table-header-group">
          <tr role="row" className="border-b border-border">
            {headings.map((heading) => <th scope="col" role="columnheader" key={heading}
              className="px-2 py-2 text-xs font-medium text-secondary-foreground first:w-[26%] last:w-[19%]">{heading}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="grid divide-y divide-border xl:table-row-group">
          {monitors.map((monitor) => {
            const values = [
              <Link to={monitorsPath + '/' + monitor.id} className="inline-flex min-h-9 items-center font-semibold wrap-anywhere text-primary underline underline-offset-4">
                {monitor.name}
              </Link>,
              <StatusBadge variant={monitor.isActive ? 'success' : 'neutral'}>{monitor.isActive ? 'Active' : 'Paused'}</StatusBadge>,
              <StatusBadge variant={variants[monitor.latestOutcome]}>{monitor.latestOutcome ?? 'Pending'}</StatusBadge>,
              formatMetric(monitor.uptimePercentage, '%'),
              formatMetric(monitor.averageResponseTimeMs, ' ms'),
              formatCount(monitor.totalChecks),
              monitor.latestCheckAt ? <time dateTime={monitor.latestCheckAt}>{formatUtc(monitor.latestCheckAt)}</time> : '—',
            ];
            return (
              <tr role="row" key={monitor.id} className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 py-3 first:pt-1 sm:grid-cols-3 xl:table-row">
                {values.map((value, index) => <td role="cell" key={headings[index]}
                  className="min-w-0 align-middle tabular-nums wrap-anywhere first:col-span-full xl:px-2 xl:py-2.5">
                  {index > 0 && <span aria-hidden="true" className="mb-0.5 block text-xs text-secondary-foreground xl:hidden">{headings[index]}</span>}
                  {value}
                </td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
