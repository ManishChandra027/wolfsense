import { Activity, ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthStatus, selectEmailVerified } from '../features/auth/authSelector.js';

const steps = [
  ['Add your endpoint', 'Open Monitors and select Add monitor. Give it a name, enter a public HTTP or HTTPS URL and choose how often to check it.'],
  ['Run the first check', 'Open the monitor and select Check Now. When scheduling is enabled, WolfSense also checks active monitors at the interval you chose.'],
  ['Investigate a failure', 'Filter Check History by DOWN. Compare the HTTP status and response time with the checks just before and after the failure.'],
];

const checks = [
  { code: 200, ms: 110 }, { code: 200, ms: 115 }, { code: 200, ms: 122 }, { code: 503, ms: 210 },
  { code: 200, ms: 130 }, { code: 200, ms: 118 }, { code: 200, ms: 112 }, { code: 200, ms: 107 },
];

function CheckExample() {
  const [selected, setSelected] = useState(3);
  const { code, ms } = checks[selected];
  return (
    <Card className="min-w-0" aria-labelledby="example-title">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <h2 id="example-title" className="flex items-center gap-2 text-lg font-bold">
          <Activity size={20} aria-hidden="true" className="text-primary" />Public API
        </h2>
        <StatusBadge>Example data</StatusBadge>
      </div>
      <p className="mt-4 text-sm text-secondary-foreground">api.example.com/health</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight">87.5% uptime</p>
      <p className="mt-2 text-sm text-secondary-foreground">7 up · 1 down · 1 minute between checks</p>
      <p className="mt-6 text-sm font-medium">Select a check to inspect its result</p>
      <div className="mt-2 grid grid-cols-8 gap-1" role="group" aria-label="Example checks">
        {checks.map((check, index) => (
          <button key={index} type="button" aria-pressed={selected === index}
            aria-label={'Check ' + (index + 1) + (check.code === 200 ? ' UP' : ' DOWN')}
            onClick={() => setSelected(index)}
            className="grid min-h-14 cursor-pointer place-items-center gap-1 rounded-md p-1 text-xs tabular-nums text-secondary-foreground hover:bg-control-hover aria-pressed:bg-elevated aria-pressed:font-bold aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-foreground">
            <span className={'h-4 w-full rounded-sm ' + (check.code === 200 ? 'bg-primary' : 'border-2 border-dashed border-danger')} />
            {index + 1}
          </button>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="true" className="mt-4 rounded-md bg-elevated p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          Check {selected + 1}
          <StatusBadge variant={code === 200 ? 'success' : 'danger'}>{code === 200 ? 'UP' : 'DOWN'}</StatusBadge>
          <span className="ml-auto tabular-nums">HTTP {code} · {ms} ms</span>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-secondary-foreground">
          {code === 503 ? 'The service was unavailable. Select check 5 to see what happened a minute later.'
            : selected === 4 ? 'The endpoint responded successfully again. The checks don’t tell us exactly when it recovered.'
              : 'The endpoint returned HTTP 200. This check counts toward observed uptime.'}
        </p>
      </div>
    </Card>
  );
}

export default function MonitoringWorkflow() {
  const status = useSelector(selectAuthStatus);
  const verified = useSelector(selectEmailVerified);
  const signedIn = status === 'authenticated';
  useEffect(() => { window.scrollTo(0, 0); }, []);

  return (
    <>
      <Link to="/" className="inline-flex min-h-11 items-center gap-2 text-sm text-primary hover:underline">
        <ArrowLeft size={16} aria-hidden="true" />Back to home
      </Link>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">Monitoring workflow</h1>
      <p className="mt-4 text-lg text-secondary-foreground">Follow a public API through eight checks, one failure and a recovery.</p>
      <div className="mt-8 grid items-start gap-8 border-t border-border pt-8 lg:grid-cols-2 lg:gap-16">
        <div>
          <ol>
            {steps.map(([title, description], index) => (
              <li key={title} className="relative flex gap-4 pb-7 last:pb-0">
                {index < steps.length - 1 && <span aria-hidden="true" className="absolute top-10 bottom-0 left-5 border-l border-border" />}
                <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-success-surface font-semibold text-success-foreground">{index + 1}</span>
                <div>
                  <h2 className="mt-1 text-xl font-semibold tracking-tight">{title}</h2>
                  <p className="mt-2 leading-relaxed text-secondary-foreground">{description}</p>
                </div>
              </li>
            ))}
          </ol>
          {status !== 'unknown' && (
            <Link to={signedIn ? (verified ? monitorsPath : '/verify-email') : '/signup'}
              className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover sm:ml-14">
              {signedIn ? (verified ? 'Open Monitors' : 'Verify your email') : 'Get started'}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
        </div>
        <CheckExample />
      </div>
    </>
  );
}
