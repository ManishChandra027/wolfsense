import Card from '../common/Card.jsx';
import StatusBadge from '../common/StatusBadge.jsx';
import { formatLocalDateTime } from '../../lib/dateTime.js';
import { monitorFailureLabels } from '../../lib/monitorDisplay.js';

const variants = { UP: 'success', DOWN: 'danger', UNKNOWN: 'warning' };
const milliseconds = (value) => value === null ? 'Unavailable' : value + ' ms';

export default function MonitorCheckResult({ check }) {
  return (
    <Card compact className="grid min-w-0 gap-3" role="region" aria-labelledby="manual-result-title">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="manual-result-title" className="text-lg font-semibold">Manual check result</h2>
        <StatusBadge variant={variants[check.outcome]}>{check.outcome}</StatusBadge>
      </div>
      {check.isHistorical && <p className="text-secondary-foreground">This check was for a previous target revision.</p>}
      {check.failureCode && <p className="text-secondary-foreground">{monitorFailureLabels[check.failureCode]}</p>}
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">HTTP status</dt><dd className="tabular-nums">{check.statusCode ?? 'Unavailable'}</dd></div>
        <div><dt className="font-medium">Response time</dt><dd className="tabular-nums">{milliseconds(check.responseTimeMs)}</dd></div>
        <div><dt className="font-medium">Total duration</dt><dd className="tabular-nums">{milliseconds(check.durationMs)}</dd></div>
        <div><dt className="font-medium">Source</dt><dd>Manual</dd></div>
        <div><dt className="font-medium">Checked at</dt><dd><time dateTime={check.checkedAt}>{formatLocalDateTime(check.checkedAt)}</time></dd></div>
      </dl>
    </Card>
  );
}
