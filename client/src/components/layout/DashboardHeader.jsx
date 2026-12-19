import { ChevronDown, Menu, UserRound } from 'lucide-react';
import { useContext } from 'react';
import { MonitorLive } from '../../hooks/useMonitorLive.js';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { getDashboardPageTitle, settingsPath } from '../../config/navigation.js';
import { selectAuthUser } from '../../features/auth/authSelector.js';
import SignOutButton from '../auth/SignOutButton.jsx';
import Button from '../common/Button.jsx';

function closeAccountMenu(details) {
  details.open = false;
  details.querySelector('summary').focus();
}

export default function DashboardHeader({ pathname, menuButtonRef, drawerId, onOpenNavigation }) {
  const { live } = useContext(MonitorLive);
  const user = useSelector(selectAuthUser);
  const title = getDashboardPageTitle(pathname);

  return (
    <header className="sticky top-0 z-10 flex min-h-16 items-center gap-2 border-b border-border bg-surface px-4 py-1 sm:gap-4 sm:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Button ref={menuButtonRef} variant="ghost" size="lg" icon={<Menu />} className="shrink-0 lg:hidden"
          aria-label="Open navigation" aria-haspopup="dialog" aria-controls={drawerId} onClick={onOpenNavigation} />
        <p className="truncate font-semibold" title={title}>{title}</p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-secondary-foreground">
        <span aria-hidden="true" className={`size-2 rounded-full ${live ? 'bg-primary' : 'bg-secondary-foreground'}`} />
        {live ? 'Live' : 'Reconnecting'}
      </span>
      <details key={pathname} className="group relative shrink-0" onKeyDown={(event) => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault();
          closeAccountMenu(event.currentTarget);
        }
      }}>
        <summary aria-label="Account menu" className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center gap-2 rounded-md px-2 font-medium hover:bg-control-hover [&::-webkit-details-marker]:hidden">
          <UserRound size={17} aria-hidden="true" className="shrink-0" />
          <span className="hidden max-w-36 truncate sm:block">{user.fullName}</span>
          <ChevronDown size={14} aria-hidden="true" className="hidden shrink-0 group-open:rotate-180 sm:block" />
        </summary>
        <div className="absolute right-0 z-10 mt-2 grid w-72 max-w-[calc(100vw-2rem)] gap-3 rounded-lg border border-border bg-surface p-3 shadow-sm">
          <div className="border-b border-border px-2 pb-3">
            <p className="font-medium wrap-anywhere">{user.fullName}</p>
            <p className="mt-0.5 text-xs wrap-anywhere text-secondary-foreground">{user.email}</p>
          </div>
          <Link to={settingsPath} onClick={(event) => closeAccountMenu(event.currentTarget.closest('details'))}
            className="flex min-h-10 items-center rounded-md px-2 font-medium hover:bg-control-hover">
            Account settings
          </Link>
          <SignOutButton />
        </div>
      </details>
    </header>
  );
}
