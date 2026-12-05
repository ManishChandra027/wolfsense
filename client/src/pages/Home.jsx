import { Activity } from 'lucide-react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import Card from '../components/common/Card.jsx';
import ThemeSwitcher from '../components/common/ThemeSwitcher.jsx';
import { selectAuthStatus } from '../features/auth/authSelector.js';

const primaryLink = 'inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover active:bg-primary-active';

export default function Home() {
  const signedIn = useSelector(selectAuthStatus) === 'authenticated';
  return (
    <main className="mx-auto max-w-3xl px-4 pt-6 pb-16 sm:px-8 sm:pt-8">
      <div className="flex justify-end">
        <ThemeSwitcher />
      </div>
      <Card className="mt-12 sm:mt-20">
        <div className="mb-5 inline-flex size-10 items-center justify-center rounded-md bg-success-surface text-success-foreground">
          <Activity aria-hidden="true" size={20} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">WolfSense</h1>
        <p className="mt-2 text-base text-secondary-foreground">Application monitoring and DevOps platform.</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {signedIn ? <Link to="/dashboard" className={primaryLink}>Dashboard</Link> : (
            <>
              <Link to="/login" className={primaryLink}>Sign in</Link>
              <Link to="/signup" className="inline-flex min-h-11 items-center rounded-md border border-control-border px-4 font-medium hover:bg-control-hover">Create account</Link>
            </>
          )}
        </div>
      </Card>
    </main>
  );
}
