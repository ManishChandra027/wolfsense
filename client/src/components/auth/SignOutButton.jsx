import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { signOut } from '../../features/auth/sessionCoordinator.js';
import { useAuthAction } from '../../hooks/useAuthAction.js';
import Button from '../common/Button.jsx';
import { AuthError } from './AuthFormShell.jsx';

export default function SignOutButton({ disabled }) {
  const navigate = useNavigate();
  const { pending, failure, run } = useAuthAction();
  return (
    <div className="grid gap-2">
      <AuthError failure={failure} />
      <Button variant="outline" disabled={disabled} loading={pending} loadingText="Signing out…" onClick={() => run(async () => {
        await signOut();
        toast.success('Signed out.');
        navigate('/login', { replace: true });
      })}>
        Sign out
      </Button>
    </div>
  );
}
