import { useSelector } from 'react-redux';
import { Link, Outlet } from 'react-router-dom';
import ThemeSwitcher from '../components/common/ThemeSwitcher.jsx';
import Brand from '../components/layout/Brand.jsx';
import { dashboardPath } from '../config/navigation.js';
import { selectAuthStatus, selectEmailVerified } from '../features/auth/authSelector.js';

const primaryLink = 'inline-flex min-h-11 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground hover:bg-primary-hover active:bg-primary-active';
const plainLink = 'inline-flex min-h-11 items-center rounded-md px-3 font-medium hover:bg-control-hover';

export default function MainLayout() {
  const status = useSelector(selectAuthStatus);
  const verified = useSelector(selectEmailVerified);

  return (
    <>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-5 gap-y-1 px-4 py-2 sm:px-6">
          <Brand />
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <ThemeSwitcher compact />
            {status === 'authenticated' && (
              <nav aria-label="Account">
                <Link to={verified ? dashboardPath : '/verify-email'} className={primaryLink}>
                  {verified ? 'Dashboard' : 'Verify email'}
                </Link>
              </nav>
            )}
            {status === 'unauthenticated' && (
              <nav aria-label="Account" className="flex flex-wrap items-center gap-1.5">
                <Link to="/login" className={plainLink}>Sign in</Link>
                <Link to="/signup" className={primaryLink}>Create account</Link>
              </nav>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-20">
        <Outlet />
      </main>
    </>
  );
}
