import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError, AuthFormShell } from '../components/auth/AuthFormShell.jsx';
import SignOutButton from '../components/auth/SignOutButton.jsx';
import Button from '../components/common/Button.jsx';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { confirmEmailCode, requestEmailCode } from '../features/auth/sessionCoordinator.js';
import { useAuthAction } from '../hooks/useAuthAction.js';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { useCountdown } from '../hooks/useCountdown.js';
import { useOtpCooldown } from '../hooks/useOtpCooldown.js';
import { normalizeApiError } from '../lib/apiHandler.js';
import { verifyEmailSchema } from '../validations/auth.validation.js';

export default function VerifyEmail() {
  const user = useSelector(selectAuthUser);
  const navigate = useNavigate();
  const send = useAuthAction();
  const resend = useOtpCooldown('verification', user.id);
  const expiry = useCountdown();
  const form = useAuthForm(verifyEmailSchema, async (values) => {
    await confirmEmailCode(values);
    toast.success('Email verified.');
    navigate('/dashboard', { replace: true });
  }, { otp: '' });

  async function sendCode() {
    try {
      const result = await requestEmailCode();
      if (result.alreadyVerified) return;
      resend.start(result.resendAfter);
      expiry.start(result.expiresIn);
      toast.success(result.message || 'Verification code sent.');
    } catch (error) {
      const { retryAfterSeconds } = normalizeApiError(error);
      if (retryAfterSeconds > 0) resend.start(retryAfterSeconds);
      throw error;
    }
  }

  const verifying = form.formState.isSubmitting;
  return (
    <AuthFormShell title="Verify your email" description={`Request a six-digit code for ${user.email}.`}>
      <div className="grid gap-4">
        <AuthError failure={send.failure} />
        <Button variant="secondary" disabled={resend.disabled || verifying} loading={send.pending}
          loadingText="Requesting code…" onClick={() => send.run(sendCode)}>
          {resend.seconds > 0 ? `Resend in ${resend.seconds}s` : 'Send verification code'}
        </Button>
        {expiry.seconds > 0 && <p className="text-xs text-muted-foreground">Code expires in {expiry.seconds} seconds.</p>}
        <form noValidate onSubmit={form.submit}>
          <fieldset disabled={send.pending} className="grid gap-4">
            <AuthError failure={form.failure} />
            <AuthField form={form} name="otp" label="Verification code" type="text"
              inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
            <Button type="submit" size="lg" loading={verifying} loadingText="Verifying…">Verify email</Button>
          </fieldset>
        </form>
        <SignOutButton disabled={send.pending || verifying} />
      </div>
    </AuthFormShell>
  );
}
