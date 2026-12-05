import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { register } from '../services/authService.js';
import { signupSchema } from '../validations/auth.validation.js';

export default function Signup() {
  const navigate = useNavigate();
  const form = useAuthForm(signupSchema, async (values) => {
    await register(values);
    toast.success('Account created. Sign in to continue.');
    navigate('/login', { replace: true, state: { email: values.email } });
  }, { fullName: '', email: '', password: '', confirmPassword: '' });

  return (
    <AuthFormShell title="Create an account">
      <form noValidate onSubmit={form.submit} className="grid gap-4">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="fullName" label="Full name" type="text" autoComplete="name" />
        <AuthField form={form} name="email" label="Email address" type="email" autoComplete="username" />
        <AuthField form={form} name="password" label="Password" type="password" autoComplete="new-password"
          description="Use at least 15 characters." />
        <AuthField form={form} name="confirmPassword" label="Confirm password" type="password"
          autoComplete="new-password" visibilityLabel="confirmation password" />
        <Button type="submit" size="lg" loading={form.formState.isSubmitting} loadingText="Creating account…">Create account</Button>
      </form>
      <p className="mt-5 text-secondary-foreground">Already have an account? <AuthLink to="/login">Sign in</AuthLink></p>
    </AuthFormShell>
  );
}
