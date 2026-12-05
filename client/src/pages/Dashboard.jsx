import { useSelector } from 'react-redux';
import { AuthFormShell } from '../components/auth/AuthFormShell.jsx';
import SignOutButton from '../components/auth/SignOutButton.jsx';
import { selectAuthUser } from '../features/auth/authSelector.js';

export default function Dashboard() {
  const user = useSelector(selectAuthUser);
  return (
    <AuthFormShell title="Dashboard" description={`Welcome, ${user.fullName}.`}>
      <SignOutButton />
    </AuthFormShell>
  );
}
