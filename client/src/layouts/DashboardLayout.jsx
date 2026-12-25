import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { MonitorLive, useMonitorLive } from '../hooks/useMonitorLive.js';
import { Outlet, useLocation } from 'react-router-dom';
import Loader from '../components/common/Loader.jsx';
import DashboardHeader from '../components/layout/DashboardHeader.jsx';
import MobileSidebar from '../components/layout/MobileSidebar.jsx';
import Sidebar from '../components/layout/Sidebar.jsx';

export default function DashboardLayout() {
  const user = useSelector(selectAuthUser);
  const updates = useMonitorLive(user?.isEmailVerified ? user.id : null);
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const drawerId = useId();
  const dialogRef = useRef(null);
  const menuButtonRef = useRef(null);
  const mainRef = useRef(null);

  useEffect(() => {
    if (dialogRef.current.open) dialogRef.current.close();
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 64rem)');
    function closeOnDesktop(event) {
      if (event.matches && dialogRef.current?.open) dialogRef.current.close();
    }
    desktop?.addEventListener('change', closeOnDesktop);
    return () => desktop?.removeEventListener('change', closeOnDesktop);
  }, []);

  function restoreDrawerFocus() {
    // If the viewport switched to desktop, the mobile toggle is hidden.
    const target = window.matchMedia?.('(min-width: 64rem)').matches ? mainRef.current : menuButtonRef.current;
    target?.focus();
  }

  return (
    <MonitorLive.Provider value={updates}>
      <div className="flex min-h-dvh">
        <a href="#dashboard-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-20 focus:rounded-md focus:bg-surface focus:p-3">
          Skip to content
        </a>
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((value) => !value)} />
        <div className="min-w-0 flex-1">
          <DashboardHeader pathname={pathname} drawerId={drawerId} menuButtonRef={menuButtonRef}
            onOpenNavigation={() => dialogRef.current.showModal()} />
          <main ref={mainRef} id="dashboard-content" tabIndex={-1}
            className="mx-auto max-w-7xl scroll-mt-20 px-4 py-5 sm:px-6 sm:py-6">
            {user?.monitoringEnabled === false && (
              <p role="status" className="mb-5 rounded-md bg-warning-surface p-4 text-warning-foreground">
                Monitoring services are temporarily disabled. You can still view saved monitors and history.
              </p>
            )}
            {user?.isSuspended && (
              <div role="status" className="mb-5 rounded-lg border border-border bg-surface p-4">
                <p className="font-semibold text-error-foreground">Monitoring suspended</p>
                <p className="mt-1 text-secondary-foreground">
                  An administrator suspended monitoring for your account. You can still view history and delete monitors.
                  After reactivation, resume each monitor manually.
                </p>
              </div>
            )}
            <Suspense key={Boolean(user?.isSuspended)} fallback={<Loader label="Loading page" />}>
              <Outlet />
            </Suspense>
          </main>
        </div>
        <MobileSidebar id={drawerId} dialogRef={dialogRef} onClose={restoreDrawerFocus} />
      </div>
    </MonitorLive.Provider>
  );
}
