import { useSelector } from 'react-redux';
import { Navigate, Outlet } from 'react-router-dom';
import { AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Loader from '../components/common/Loader.jsx';
import { selectAuthStatus, selectEmailVerified } from '../features/auth/authSelector.js';
import { restoreSession } from '../features/auth/sessionCoordinator.js';
import { useAuthAction } from '../hooks/useAuthAction.js';
import AuthLayout from '../layouts/AuthLayout.jsx';

function SessionUnavailable() {
  const { pending, run } = useAuthAction();
  return (
    <AuthFormShell title="Session unavailable" description="WolfSense could not check your session. Try again or sign in.">
      <div className="flex flex-wrap items-center gap-3">
        <Button loading={pending} loadingText="Checking…" onClick={() => run(restoreSession)}>Retry session check</Button>
        <AuthLink to="/login">Sign in</AuthLink>
      </div>
    </AuthFormShell>
  );
}

export default function AuthGuard({ access }) {
  const status = useSelector(selectAuthStatus);
  const verified = useSelector(selectEmailVerified);
  if (status === 'unknown' || (status === 'unavailable' && access !== 'guest')) {
    const fallback = status === 'unknown' ? (
      <AuthFormShell title="Checking your session">
        <Loader label="Checking your session" />
      </AuthFormShell>
    ) : <SessionUnavailable />;
    return access === 'verified' ? <AuthLayout>{fallback}</AuthLayout> : fallback;
  }

  if (access === 'guest') {
    if (status === 'authenticated') return <Navigate to={verified ? '/dashboard' : '/verify-email'} replace />;
    return <Outlet />;
  }
  if (status === 'unauthenticated') return <Navigate to="/login" replace />;
  if (access === 'verified' && !verified) return <Navigate to="/verify-email" replace />;
  if (access === 'unverified' && verified) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
