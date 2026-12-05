import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import { submitPasswordReset } from '../features/auth/sessionCoordinator.js';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { resetSchema } from '../validations/auth.validation.js';

export default function ResetPassword() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const form = useAuthForm(resetSchema, async (values) => {
    const { message } = await submitPasswordReset(values);
    toast.success(message || 'Password reset. Sign in with your new password.');
    navigate('/login', { replace: true });
  }, { newPassword: '', confirmPassword: '' });

  return (
    <AuthFormShell title="Set a new password" description="Use at least 15 characters for your new password.">
      {Number.isFinite(state?.deadline) && (
        <p className="mb-4 text-xs text-muted-foreground">
          The reset window ends around {new Date(state.deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
        </p>
      )}
      <form noValidate onSubmit={form.submit} className="grid gap-4">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="newPassword" label="New password" type="password" autoComplete="new-password" />
        <AuthField form={form} name="confirmPassword" label="Confirm new password" type="password"
          autoComplete="new-password" visibilityLabel="confirmation password" />
        <Button type="submit" size="lg" loading={form.formState.isSubmitting} loadingText="Resetting password…">Reset password</Button>
      </form>
      <p className="mt-5"><AuthLink to="/forgot-password">Restart recovery</AuthLink></p>
    </AuthFormShell>
  );
}
