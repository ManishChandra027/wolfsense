import { ArrowRight } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';
import { monitorsPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';

export default function Dashboard() {
  const user = useSelector(selectAuthUser);
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Overview</h1>
        <p className="mt-2 text-base wrap-anywhere text-secondary-foreground">Welcome, {user.fullName}.</p>
        <p className="mt-1 max-w-prose text-secondary-foreground">
          WolfSense helps you track whether your applications are reachable and how quickly they respond.
        </p>
      </div>
      <Card className="max-w-2xl">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-lg font-semibold">Monitors</h2>
        </div>
        <p className="mt-2 max-w-prose text-secondary-foreground">
          Add and manage the endpoints you want WolfSense to monitor.
        </p>
        <Link to={monitorsPath}
          className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-md border border-control-border px-3 font-medium hover:bg-control-hover">
          Open Monitors <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </Card>
    </div>
  );
}
