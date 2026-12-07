import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import AuthField from '../components/auth/AuthField.jsx';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import ThemeSwitcher from '../components/common/ThemeSwitcher.jsx';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { saveProfile, submitPasswordChange } from '../features/auth/sessionCoordinator.js';
import { useAuthForm } from '../hooks/useAuthForm.js';
import { changePasswordSchema, profileSchema } from '../validations/auth.validation.js';

const cooldown = { respectRetryAfter: true };
const emptyPasswords = { currentPassword: '', newPassword: '', confirmPassword: '' };

function Profile({ user }) {
  const form = useAuthForm(profileSchema, async (values) => {
    const { message } = await saveProfile(user.id, values);
    toast.success(message || 'Profile updated successfully.');
  }, { fullName: user.fullName }, cooldown);
  const unchanged = form.watch('fullName').trim() === user.fullName;
  const initials = user.fullName.split(/\s+/u).slice(0, 2).map((part) => [...part][0]).join('').toLocaleUpperCase();
  return (
    <Card compact className="grid min-w-0 gap-4" role="region" aria-labelledby="profile-heading">
      <h2 id="profile-heading" className="text-lg font-semibold">Profile</h2>
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-success-surface text-sm font-semibold text-success-foreground">{initials}</span>
        <div className="min-w-0">
          <p className="font-medium wrap-anywhere">{user.fullName}</p>
          <p className="text-sm wrap-anywhere text-secondary-foreground">{user.email}</p>
          <StatusBadge variant="success">Verified email</StatusBadge>
        </div>
      </div>
      <form noValidate onSubmit={(event) => {
        if (unchanged) event.preventDefault();
        else void form.submit(event);
      }} className="grid max-w-md gap-3">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="fullName" label="Full name" autoComplete="name" />
        <Button type="submit" className="w-fit" disabled={unchanged || form.waiting}
          loading={form.formState.isSubmitting} loadingText="Saving…">Save profile</Button>
      </form>
    </Card>
  );
}

function Security({ userId }) {
  const navigate = useNavigate();
  const form = useAuthForm(changePasswordSchema, async (values, reset) => {
    const { confirmed, message } = await submitPasswordChange(userId, values);
    reset(emptyPasswords);
    if (confirmed) toast.success(message || 'Password changed. Sign in again.');
    else toast.info('The session ended before the change could be confirmed. Sign in to verify your password.');
    navigate('/login', { replace: true });
  }, emptyPasswords, cooldown);
  return (
    <Card compact className="grid min-w-0 gap-4" role="region" aria-labelledby="security-heading">
      <h2 id="security-heading" className="text-lg font-semibold">Security</h2>
      <p className="rounded-md bg-warning-surface p-3 text-sm text-warning-foreground">
        <strong>Changing your password signs you out on all devices.</strong> Use 15 to 128 characters for your new password.
      </p>
      <form noValidate onSubmit={form.submit} className="grid max-w-md gap-3">
        <AuthError failure={form.failure} />
        <AuthField form={form} name="currentPassword" label="Current password" type="password"
          autoComplete="current-password" visibilityLabel="current password" />
        <AuthField form={form} name="newPassword" label="New password" type="password"
          autoComplete="new-password" visibilityLabel="new password" />
        <AuthField form={form} name="confirmPassword" label="Confirm new password" type="password"
          autoComplete="new-password" visibilityLabel="confirmation password" />
        <Button type="submit" className="w-fit" disabled={form.waiting}
          loading={form.formState.isSubmitting} loadingText="Changing password…">Change password</Button>
      </form>
    </Card>
  );
}

export default function Settings() {
  const user = useSelector(selectAuthUser);
  return (
    <section className="grid min-w-0 max-w-3xl gap-4 sm:gap-5">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Settings</h1>
      <Profile key={JSON.stringify([user.id, user.fullName])} user={user} />
      <Security key={user.id} userId={user.id} />
      <Card compact className="grid min-w-0 gap-3" role="region" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading" className="text-lg font-semibold">Appearance</h2>
        <div className="w-fit max-w-full"><ThemeSwitcher /></div>
      </Card>
    </section>
  );
}
