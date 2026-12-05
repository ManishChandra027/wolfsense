import { useLocation, useNavigate } from 'react-router-dom';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import { signIn } from '../features/auth/sessionCoordinator.js';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { loginSchema } from '../validations/auth.validation.js';

export default function Login() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const form = useAuthForm(loginSchema, async (values) => {
    const { user } = await signIn(values);
    navigate(user.isEmailVerified ? '/dashboard' : '/verify-email', { replace: true });
  }, { email: state?.email ?? '', password: '' });

  return (
    <AuthFormShell title="Sign in" description="Sign in to your WolfSense account.">
      <form noValidate onSubmit={form.submit} className="grid gap-4">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="email" label="Email address" type="email" autoComplete="username" />
        <AuthField form={form} name="password" label="Password" type="password" autoComplete="current-password" />
        <div className="text-right"><AuthLink to="/forgot-password">Forgot password?</AuthLink></div>
        <Button type="submit" size="lg" loading={form.formState.isSubmitting} loadingText="Signing in…">Sign in</Button>
      </form>
      <p className="mt-5 text-secondary-foreground">New to WolfSense? <AuthLink to="/signup">Create an account</AuthLink></p>
    </AuthFormShell>
  );
}
