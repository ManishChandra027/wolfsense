import { Activity, ArrowRight, ChartNoAxesCombined, Clock3, Globe } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import { dashboardPath } from '../config/navigation.js';
import { selectAuthStatus, selectEmailVerified } from '../features/auth/authSelector.js';

const workflow = [
  [Globe, 'Add an endpoint', 'Save an HTTP or HTTPS URL and choose a check interval.'],
  [Clock3, 'Run checks', 'Check on demand or let a configured scheduler record observations.'],
  [ChartNoAxesCombined, 'Investigate changes', 'Review uptime, response times and filterable check history in your account dashboard.'],
];

function MonitoringPreview() {
  return (
    <Card className="grid gap-4" aria-labelledby="preview-heading">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <h2 id="preview-heading" className="flex items-center gap-2 font-semibold">
          <Activity size={17} className="text-primary" aria-hidden="true" />
          Monitor overview
        </h2>
        <span className="text-xs text-muted-foreground">Example data</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">Public API</p>
          <p className="text-sm text-secondary-foreground">api.example.com/health</p>
        </div>
        <StatusBadge variant="success">UP</StatusBadge>
      </div>
      <dl className="grid grid-cols-2 divide-x divide-border rounded-md bg-elevated">
        <div className="min-w-0 p-3">
          <dt className="text-xs text-secondary-foreground">Observed uptime</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">87.5%</dd>
        </div>
        <div className="min-w-0 p-3">
          <dt className="text-xs text-secondary-foreground">Average response</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">128 ms</dd>
        </div>
      </dl>
      <div>
        <p className="mb-2 text-xs text-secondary-foreground">Last eight checks · oldest first</p>
        <ol className="grid grid-cols-8 gap-1" aria-label="Example check history">
          {['UP', 'UP', 'UP', 'DOWN', 'UP', 'UP', 'UP', 'UP'].map((outcome, index) => (
            <li key={index} className={'h-3 rounded-sm ' + (outcome === 'UP' ? 'bg-primary' : 'border-2 border-dashed border-danger')}>
              <span className="sr-only">{outcome}</span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-secondary-foreground">7 up · 1 down</p>
      </div>
    </Card>
  );
}

export default function Home() {
  const status = useSelector(selectAuthStatus);
  const verified = useSelector(selectEmailVerified);
  const authenticated = status === 'authenticated';
  const destination = authenticated ? (verified ? dashboardPath : '/verify-email') : '/signup';
  const action = authenticated ? (verified ? 'Open dashboard' : 'Verify your email') : 'Get started';

  return (
    <>
      <section className="grid items-center gap-8 py-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-14 lg:py-8">
        <div className="min-w-0">
          <h1 className="max-w-2xl text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">
            Monitor the endpoints your application depends on.
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-secondary-foreground sm:text-lg">
            Track HTTP uptime and response times. Run an immediate check, then use the history to see what changed.
          </p>
          {status !== 'unknown' && (
            <div className="mt-6 flex flex-wrap gap-2">
              <Link to={destination}
                className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover">
                {action}<ArrowRight size={16} aria-hidden="true" />
              </Link>
              {!authenticated && <Link to="/login" className="inline-flex min-h-11 items-center rounded-md border border-control-border px-4 font-medium hover:bg-control-hover">Sign in</Link>}
            </div>
          )}
        </div>
        <MonitoringPreview />
      </section>
      <section id="how-it-works" className="mt-10 border-t border-border pt-7 sm:mt-12" aria-labelledby="workflow-title">
        <h2 id="workflow-title" className="text-xl font-semibold tracking-tight">From endpoint to observation</h2>
        <ol className="mt-4 grid gap-3 md:grid-cols-3">
          {workflow.map(([Icon, title, description]) => (
            <li key={title}>
              <Card compact className="h-full">
                <Icon aria-hidden="true" size={20} className="text-primary" />
                <h3 className="mt-2 font-semibold">{title}</h3>
                <p className="mt-1 text-sm text-secondary-foreground">{description}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>
      <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 text-sm text-secondary-foreground">
        <span>WolfSense</span>
        <Link to="/monitoring-workflow" className="inline-flex min-h-10 items-center text-primary underline underline-offset-4">Monitoring workflow</Link>
      </footer>
    </>
  );
}
