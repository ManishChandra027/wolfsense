import { useCallback } from 'react';
import { useSelector } from 'react-redux';
import { NavLink, Outlet } from 'react-router-dom';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import { adminMonitorsPath, adminPath, adminSettingsPath, adminUsersPath } from '../config/navigation.js';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { getAdminStats } from '../services/adminService.js';

function Summary({ title, total, active, other, otherLabel }) {
  return (
    <Card>
      <h2 className="text-sm font-medium text-secondary-foreground">{title}</h2>
      <p className="mt-2 text-3xl font-semibold tabular-nums">{total}</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
        <div><dt>Active</dt><dd className="font-semibold tabular-nums">{active}</dd></div>
        <div><dt>{otherLabel}</dt><dd className="font-semibold tabular-nums">{other}</dd></div>
      </dl>
    </Card>
  );
}

function tab({ isActive }) {
  return 'rounded-md px-3 py-2 text-sm font-medium ' + (isActive
    ? 'bg-success-surface text-success-foreground' : 'text-secondary-foreground hover:bg-control-hover');
}

export default function Admin() {
  const { id } = useSelector(selectAuthUser);
  const read = useCallback((signal) => getAdminStats(id, signal), [id]);
  const { data, loading, failure, reload } = useMonitorData(read);
  return (
    <section className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Administration</h1>
        <nav aria-label="Administration" className="flex flex-wrap gap-1">
          <NavLink end to={adminPath} className={tab}>Overview</NavLink>
          <NavLink to={adminUsersPath} className={tab}>Users</NavLink>
          <NavLink to={adminMonitorsPath} className={tab}>Monitors</NavLink>
          <NavLink to={adminSettingsPath} className={tab}>Settings</NavLink>
        </nav>
      </div>
      {loading && <Loader label="Loading statistics" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} />
        <Button variant="outline" onClick={reload}>Retry statistics</Button></Card>}
      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Summary title="Registered users" total={data.totalUsers} active={data.activeUsers}
            otherLabel="Suspended" other={data.suspendedUsers} />
          <Summary title="Total monitors" total={data.totalMonitors} active={data.activeMonitors}
            otherLabel="Paused" other={data.pausedMonitors} />
          <Card compact className="grid gap-2 sm:col-span-2">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <h2 className="font-medium">Global capacity</h2>
              <span className="tabular-nums">{data.activeMonitors} / {data.activeMonitorLimit} active monitors</span>
            </div>
            <progress aria-label="Active monitor capacity" value={data.activeMonitors} max={data.activeMonitorLimit}
              className="h-2 w-full overflow-hidden rounded-full accent-primary" />
          </Card>
        </div>
      )}
      <Outlet key={id} context={{ adminId: id, reloadStats: reload }} />
    </section>
  );
}
