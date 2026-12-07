import { formatMetric, formatUtcWithSeconds } from '../../lib/dashboardDisplay.js';
import { monitorFailureLabels } from '../../lib/monitorDisplay.js';
import { dashboardRanges } from '../../validations/monitorStats.validation.js';
import { AuthError } from '../auth/AuthFormShell.jsx';
import Button from '../common/Button.jsx';
import Card from '../common/Card.jsx';
import Loader from '../common/Loader.jsx';
import StatusBadge from '../common/StatusBadge.jsx';

const filters = [
  ['range', 'History range', Object.entries(dashboardRanges).map(([value, { label }]) => [value, label])],
  ['outcome', 'Outcome', [['', 'All outcomes'], ['UP', 'UP'], ['DOWN', 'DOWN'], ['UNKNOWN', 'UNKNOWN']]],
  ['source', 'Source', [['', 'All sources'], ['MANUAL', 'Manual'], ['SCHEDULED', 'Scheduled']]],
  ['revision', 'Target revision', [['current', 'Current target'], ['all', 'All targets']]],
];
const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };
const columns = ['Checked at', 'Outcome', 'HTTP status', 'Response time', 'Duration', 'Source', 'Failure reason'];

function checkCells(check) {
  return [
    <div className="grid gap-1">
      <time dateTime={check.checkedAt}>{formatUtcWithSeconds(check.checkedAt)}</time>
      {check.isHistorical && <StatusBadge variant="info" className="w-fit">Previous target</StatusBadge>}
    </div>,
    <StatusBadge variant={variants[check.outcome]}>{check.outcome}</StatusBadge>,
    check.statusCode ?? '—',
    formatMetric(check.responseTimeMs, ' ms'),
    formatMetric(check.durationMs, ' ms'),
    check.source === 'MANUAL' ? 'Manual' : 'Scheduled',
    check.failureCode ? monitorFailureLabels[check.failureCode] : '—',
  ];
}

export default function MonitorCheckHistory({ history, mismatch }) {
  const { data, loading, waiting, failure, notice, hasPrevious } = history;
  const blocked = waiting || loading;
  return (
    <Card className="grid min-w-0 gap-4" role="region" aria-labelledby="check-history-title">
      <h2 id="check-history-title" className="text-lg font-semibold">Check History</h2>
      <div className="flex flex-wrap items-end gap-2">
        {filters.map(([name, label, options]) => (
          <label key={name} className="grid gap-1 text-sm font-medium">
            {label}
            <select value={history.filters[name]} disabled={waiting}
              onChange={(event) => history.changeFilter(name, event.target.value)}
              className="min-h-10 rounded-md border border-control-border bg-surface px-3 text-foreground disabled:text-secondary-foreground">
              {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
        ))}
        <Button variant="outline" disabled={blocked} onClick={history.refreshFirst}>{failure ? 'Retry history' : 'Refresh history'}</Button>
      </div>
      {mismatch && <p role="status" className="text-sm text-secondary-foreground">The saved target and history disagree. Refresh history to reload the snapshots.</p>}
      {notice && <p role="status" className="text-sm text-secondary-foreground">{notice}</p>}
      {loading && <Loader label="Loading check history" />}
      {failure && <AuthError failure={waiting ? failure : { ...failure, retryAfterSeconds: null }} />}
      {data?.checks.length === 0 && <p className="text-sm text-secondary-foreground">No checks match these filters on this page.</p>}
      {data?.checks.length > 0 && (
        <>
          <table className="hidden w-full table-fixed text-left text-sm xl:table" aria-label="Monitor check history">
            <thead><tr className="border-b border-border">{columns.map((column) => (
              <th scope="col" key={column} className="p-2 first:w-[21%] last:w-[25%]">{column}</th>
            ))}</tr></thead>
            <tbody className="divide-y divide-border">
              {data.checks.map((check) => <tr key={check.id}>{checkCells(check).map((value, index) => (
                <td key={columns[index]} className="p-2 align-top wrap-anywhere">{value}</td>
              ))}</tr>)}
            </tbody>
          </table>
          <ul className="grid gap-3 sm:grid-cols-2 xl:hidden" aria-label="Monitor check history">
            {data.checks.map((check) => (
              <li key={check.id} className="rounded-md border border-border p-3">
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  {checkCells(check).map((value, index) => (
                    <div key={columns[index]} className="first:col-span-2 last:col-span-2">
                      <dt className="font-medium">{columns[index]}</dt>
                      <dd className="wrap-anywhere text-secondary-foreground">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
      <nav aria-label="Check history pages" className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={blocked || mismatch || !hasPrevious} onClick={history.previous}>Previous</Button>
        <Button variant="outline" disabled={blocked || !data?.pagination.hasMore} onClick={history.next}>Next</Button>
      </nav>
    </Card>
  );
}
