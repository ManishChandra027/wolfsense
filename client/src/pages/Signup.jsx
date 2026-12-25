import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import { signIn } from '../features/auth/sessionCoordinator.js';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { register, registrationAvailable } from '../services/authService.js';
import { signupSchema } from '../validations/auth.validation.js';

export default function Signup() {
  const [enabled, setEnabled] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    // The insert also checks the setting, including when this optional read fails.
    registrationAvailable(controller.signal).catch(() => true).then((value) => {
      if (!controller.signal.aborted) setEnabled(value);
    });
    return () => controller.abort();
  }, []);

  if (enabled === null) return <AuthFormShell title="Checking registration" />;
  if (!enabled) return (
    <AuthFormShell title="Registration is temporarily disabled" description="Please try again later.">
      <AuthLink to="/login">Sign in to an existing account</AuthLink>
    </AuthFormShell>
  );
  return <SignupForm />;
}

function SignupForm() {
  const navigate = useNavigate();
  const form = useAuthForm(signupSchema, async (values) => {
    await register(values);
    try {
      // AuthGuard routes the authenticated account to email verification.
      await signIn({ email: values.email, password: values.password });
      toast.success('Account created.');
    } catch {
      toast.error('Account created, but automatic sign-in failed. Please sign in.');
      navigate('/login', { replace: true, state: { email: values.email } });
    }
  }, { fullName: '', email: '', password: '', confirmPassword: '' });

  return (
    <AuthFormShell title="Create an account">
      <form noValidate onSubmit={form.submit} className="grid gap-4">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="fullName" label="Full name" type="text" autoComplete="name" />
        <AuthField form={form} name="email" label="Email address" type="email" autoComplete="username" />
        <AuthField form={form} name="password" label="Password" type="password" autoComplete="new-password"
          description="Use at least 8 characters." />
        <AuthField form={form} name="confirmPassword" label="Confirm password" type="password"
          autoComplete="new-password" visibilityLabel="confirmation password" />
        <Button type="submit" size="lg" loading={form.formState.isSubmitting} loadingText="Creating account…">Create account</Button>
      </form>
      <p className="mt-5 text-secondary-foreground">Already have an account? <AuthLink to="/login">Sign in</AuthLink></p>
    </AuthFormShell>
  );
}
