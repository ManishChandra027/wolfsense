import { formatCount } from '../../lib/dashboardDisplay.js';
import Card from '../common/Card.jsx';

const states = [
  ['UP', 'upMonitors', 'bg-primary'],
  ['DOWN', 'downMonitors', 'bg-danger'],
  ['UNKNOWN', 'unknownMonitors', 'bg-warning'],
  ['PENDING', 'pendingMonitors', 'bg-accent'],
  ['Paused', 'pausedMonitors', 'bg-secondary-foreground'],
];

export default function AvailabilityBreakdown({ summary }) {
  return (
    <Card compact className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Latest observed availability</h2>
        <p className="mt-1 text-sm text-secondary-foreground">Latest results in this range for active monitors. Paused monitors are counted separately.</p>
      </div>
      {summary.totalMonitors > 0 && (
        <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-elevated">
          {states.map(([label, key, color]) => summary[key] > 0 &&
            <span key={label} className={color} style={{ flexGrow: summary[key], flexBasis: 0 }} />)}
        </div>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {states.map(([label, key, color]) => (
          <li key={label} className="flex items-center gap-2">
            <span aria-hidden="true" className={'size-2 shrink-0 rounded-full ' + color} />
            <span className="text-secondary-foreground">{label}</span>
            <strong className="tabular-nums">{formatCount(summary[key])}</strong>
          </li>
        ))}
      </ul>
    </Card>
  );
}
