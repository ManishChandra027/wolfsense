import { useNavigate } from 'react-router-dom';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { forgotPassword } from '../services/authService.js';
import { emailSchema } from '../validations/auth.validation.js';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const form = useAuthForm(emailSchema, async ({ email }) => {
    const { message } = await forgotPassword({ email });
    navigate('/verify-reset-otp', { state: { email, message, deadline: Date.now() + 60_000 } });
  }, { email: '' });

  return (
    <AuthFormShell title="Forgot password?" description="Enter the email address for your account.">
      <form noValidate onSubmit={form.submit} className="grid gap-4">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="email" label="Email address" type="email" autoComplete="username" />
        <Button type="submit" size="lg" loading={form.formState.isSubmitting} loadingText="Requesting code…">Request reset code</Button>
      </form>
      <p className="mt-5"><AuthLink to="/login">Back to sign in</AuthLink></p>
    </AuthFormShell>
  );
}
