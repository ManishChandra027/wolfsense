import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import { dashboardPath } from '../config/navigation.js';

export default function ComingSoon({ module }) {
  const { label, description, version } = module;

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{label}</h1>
      <Card className="max-w-2xl">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-lg font-semibold">Coming soon</h2>
          {version && <StatusBadge>{`Planned for ${version}`}</StatusBadge>}
        </div>
        <p className="mt-2 max-w-prose text-secondary-foreground">{description}</p>
        <Link to={dashboardPath}
          className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-md border border-control-border px-3 font-medium hover:bg-control-hover">
          <ArrowLeft size={16} aria-hidden="true" /> Back to Overview
        </Link>
      </Card>
    </div>
  );
}
