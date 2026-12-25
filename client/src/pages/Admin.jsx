import { useSelector } from 'react-redux';
import { selectAuthUser } from '../features/auth/authSelector.js';

export default function Admin() {
  const user = useSelector(selectAuthUser);
  return (
    <section className="rounded-xl border border-border bg-surface p-5 sm:p-6">
      <h1 className="text-lg font-semibold">Administrator access</h1>
      <p className="mt-2 text-secondary-foreground">
        Signed in as <span className="break-all">{user.email}</span>
      </p>
    </section>
  );
}
