import { Link } from 'react-router-dom';
import Card from '../common/Card.jsx';

export function AuthFormShell({ title, description, children }) {
  return (
    <Card>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description && <p className="mt-2 wrap-anywhere text-secondary-foreground">{description}</p>}
      <div className="mt-4 sm:mt-5">{children}</div>
    </Card>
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
