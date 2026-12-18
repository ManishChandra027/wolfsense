import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { useLocation, useNavigate } from 'react-router-dom';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell, AuthLink } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import { exchangeResetOtp } from '../features/auth/sessionCoordinator.js';
import { useAuthAction } from '../hooks/useAuthAction.js';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { useOtpCooldown } from '../hooks/useOtpCooldown.js';
import { forgotPassword } from '../services/authService.js';
import { emailSchema, verifyResetSchema } from '../validations/auth.validation.js';

export default function VerifyResetOtp() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [notice, setNotice] = useState(state?.message ?? '');
  const resend = useAuthAction();
  const form = useAuthForm(verifyResetSchema, async (values) => {
    const { expiresIn } = await exchangeResetOtp(values);
    navigate('/reset-password', {
      replace: true,
      state: { deadline: Number.isFinite(expiresIn) ? Date.now() + expiresIn * 1_000 : null },
    });
  }, { email: state?.email ?? '', otp: '' });
  const email = useWatch({ control: form.control, name: 'email' });
  const cooldown = useOtpCooldown('recovery', email, email.trim().toLowerCase() === state?.email ? state.deadline : 0);

  function resendCode() {
    const result = emailSchema.safeParse({ email: form.getValues('email') });
    if (!result.success) {
      form.setError('email', { message: 'Enter a valid email address.' }, { shouldFocus: true });
      return;
    }
    void resend.run(async () => {
      const { message } = await forgotPassword(result.data);
      cooldown.start(60);
      setNotice(message);
    });
  }

  return (
    <AuthFormShell title="Verify reset code">
      {notice && <p role="status" className="mb-4 rounded-md bg-info-surface p-3 text-info-foreground">{notice}</p>}
      <form noValidate onSubmit={form.submit}>
        <fieldset disabled={resend.pending} className="grid gap-4">
          <AuthError failure={form.failure} />
          <AuthError failure={resend.failure} />
          <AuthField form={form} name="email" label="Email address" type="email" autoComplete="username" />
          <AuthField form={form} name="otp" label="Reset code" type="text" inputMode="numeric"
            autoComplete="one-time-code" maxLength={6} />
          <Button type="submit" size="lg" loading={form.formState.isSubmitting} loadingText="Checking code…">Verify code</Button>
        </fieldset>
      </form>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={cooldown.disabled || form.formState.isSubmitting} loading={resend.pending}
          loadingText="Requesting code…" onClick={resendCode}>
          {cooldown.seconds ? `Resend in ${cooldown.seconds}s` : 'Resend code'}
        </Button>
        <AuthLink to="/forgot-password">Restart recovery</AuthLink>
      </div>
    </AuthFormShell>
  );
}
