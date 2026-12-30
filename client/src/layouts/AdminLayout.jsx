import { useSelector } from 'react-redux';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dashboardPath } from '../config/navigation.js';
import { selectIsAdmin } from '../features/auth/authSelector.js';
import DashboardLayout from './DashboardLayout.jsx';

export default function AdminLayout() {
  const isAdmin = useSelector(selectIsAdmin);
  if (isAdmin) return <DashboardLayout />;

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4 py-12 text-foreground">
      <section className="w-full max-w-md rounded-2xl border border-border bg-surface px-6 py-10 text-center shadow-lg sm:px-10">
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/20">
          <ShieldAlert size={32} aria-hidden="true" />
        </div>
        <p className="mt-6 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
          403 · Admin access required
        </p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight">Access denied</h1>
        <p className="mt-3 text-sm leading-6 text-secondary-foreground">
          Only WolfSense administrators can open this page. Your account still has access to your dashboard.
        </p>
        <Link to={dashboardPath} replace
          className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2">
          <ArrowLeft size={16} aria-hidden="true" />
          Back to dashboard
        </Link>
      </section>
    </main>
  );
}
