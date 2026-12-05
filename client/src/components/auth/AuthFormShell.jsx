import { Activity } from 'lucide-react';
import { Link } from 'react-router-dom';
import Card from '../common/Card.jsx';
import ThemeSwitcher from '../common/ThemeSwitcher.jsx';

export function AuthFormShell({ title, description, children }) {
  return (
    <main className="mx-auto max-w-md px-4 pt-6 pb-14 sm:px-6 sm:pt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/" className="inline-flex min-h-11 items-center gap-2 rounded-md font-semibold">
          <Activity className="text-primary" size={20} aria-hidden="true" />
          WolfSense
        </Link>
        <ThemeSwitcher />
      </div>
      <Card className="mt-6 sm:mt-8">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-2 break-words text-secondary-foreground">{description}</p>}
        <div className="mt-5">{children}</div>
      </Card>
    </main>
  );
}

export function AuthLink(props) {
  return <Link {...props} className="rounded-sm font-medium text-primary underline underline-offset-4 hover:text-foreground" />;
}

export function AuthError({ failure }) {
  if (!failure) return null;
  return (
    <div role="alert" className="rounded-md bg-error-surface p-3 text-sm text-error-foreground">
      <p>{failure.message}</p>
      {failure.retryAfterSeconds > 0 && <p>Try again in {failure.retryAfterSeconds} seconds.</p>}
      {failure.requestId && <p className="mt-1 break-all text-xs">Request ID {failure.requestId}</p>}
    </div>
  );
}
