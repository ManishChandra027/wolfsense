import { RefreshCw } from 'lucide-react';
import { dashboardRanges } from '../../validations/monitorStats.validation.js';
import { AuthError } from '../auth/AuthFormShell.jsx';
import Button from '../common/Button.jsx';

export default function StatsControls({ range, setRange, loading, waiting, failure, reload, label = '' }) {
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm font-medium">
          Time range
          <select value={range} disabled={waiting} onChange={(event) => setRange(event.target.value)}
            className="min-h-11 rounded-md border border-control-border bg-surface px-3 text-foreground disabled:text-secondary-foreground">
            {Object.entries(dashboardRanges).map(([value, { label }]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <Button size="lg" variant="outline" icon={<RefreshCw />} disabled={loading || waiting} onClick={reload}>
          {failure ? 'Retry' + label : 'Refresh' + label}
        </Button>
      </div>
      {failure && <AuthError failure={waiting ? failure : { ...failure, retryAfterSeconds: null }} />}
    </>
  );
}
