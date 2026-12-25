import { useCallback, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Input from '../components/common/Input.jsx';
import Loader from '../components/common/Loader.jsx';
import StatusBadge from '../components/common/StatusBadge.jsx';
import MonitorDialog from '../components/monitors/MonitorDialog.jsx';
import { useAuthAction } from '../hooks/useAuthAction.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { formatLocalDateTime } from '../lib/dateTime.js';
import { changeSuspension, getAdminUsers } from '../services/adminService.js';

function ConfirmChange({ user, adminId, close, saved }) {
  const { run, pending, failure } = useAuthAction();
  const action = user.isSuspended ? 'Reactivate' : 'Suspend';
  function confirm() {
    return run(async () => {
      await changeSuspension(adminId, user.id, !user.isSuspended);
      toast.success(user.isSuspended ? 'Account reactivated.' : 'Monitoring suspended.');
      saved();
    });
  }
  return (
    <MonitorDialog title={action + ' account?'} busy={pending} onCancel={close}>
      <div className="grid gap-4">
        <p className="break-all font-medium">{user.email}</p>
        <p className="text-sm text-secondary-foreground">{user.isSuspended
          ? 'Monitoring access will be restored. The user must resume each monitor manually.'
          : 'All active monitors will pause and open incidents will be cancelled. The user can still sign in.'}</p>
        <AuthError failure={failure} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={close}>Cancel</Button>
          <Button variant={user.isSuspended ? 'primary' : 'danger'} onClick={confirm}
            loading={pending} loadingText="Saving…">{action} account</Button>
        </div>
      </div>
    </MonitorDialog>
  );
}

export default function AdminUsers() {
  const { adminId, reloadStats } = useOutletContext();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [cursors, setCursors] = useState([undefined]);
  const [selected, setSelected] = useState(null);
  const cursor = cursors.at(-1);
  const read = useCallback((signal) => getAdminUsers(adminId, { search, status, cursor }, signal),
    [adminId, search, status, cursor]);
  const { data, loading, failure, reload } = useMonitorData(read);

  function saved() {
    setSelected(null);
    setCursors([undefined]);
    reload();
    reloadStats();
  }

  return (
    <section className="grid min-w-0 gap-4">
      <h2 className="text-xl font-semibold">User management</h2>
      <form className="flex flex-wrap items-center gap-2" role="search" onSubmit={(event) => {
        event.preventDefault();
        setSearch(event.currentTarget.elements.query.value.trim());
        setCursors([undefined]);
      }}>
        <Input className="flex-1 basis-56" name="query" type="search" maxLength={254}
          aria-label="Search by name or email" placeholder="Search by name or email" />
        <Button type="submit" variant="outline">Search</Button>
        <select aria-label="Account status" value={status} onChange={(event) => {
          setStatus(event.target.value);
          setCursors([undefined]);
        }} className="h-10 rounded-md border border-control-border bg-surface px-3 text-sm">
          <option value="all">All accounts</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
      </form>
      {loading && <Loader label="Loading users" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} />
        <Button variant="outline" onClick={reload}>Retry users</Button></Card>}
      {data?.users.length === 0 && <Card>No users found.</Card>}
      {data?.users.length > 0 && (
        <Card compact>
          <ul aria-label="Users" className="divide-y divide-border">
            {data.users.map((user) => (
              <li key={user.id} className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_11rem_8rem] md:items-center">
                <div className="min-w-0">
                  <p className="break-words font-semibold">{user.fullName}</p>
                  <p className="break-all text-sm">{user.email}</p>
                  <p className="mt-1 text-xs text-secondary-foreground">Joined {formatLocalDateTime(user.createdAt)}</p>
                </div>
                <div className="grid gap-1.5">
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge>{user.role}</StatusBadge>
                    <StatusBadge variant={user.isSuspended ? 'danger' : 'success'}>
                      {user.isSuspended ? 'Suspended' : 'Active'}
                    </StatusBadge>
                  </div>
                  <p className="text-xs">{user.isEmailVerified ? 'Email verified' : 'Email unverified'}</p>
                  <p className="text-xs">{user.activeMonitors} active / {user.totalMonitors} total monitors</p>
                </div>
                {user.role === 'USER' && <Button className="justify-self-start md:justify-self-end"
                  variant="outline" onClick={() => setSelected(user)}>
                  {user.isSuspended ? 'Reactivate' : 'Suspend'}
                </Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" disabled={loading || cursors.length === 1}
          onClick={() => setCursors(cursors.slice(0, -1))}>Previous</Button>
        <span className="text-sm">Page {cursors.length}</span>
        <Button variant="outline" disabled={!data?.pagination.hasMore}
          onClick={() => setCursors([...cursors, data.pagination.nextCursor])}>Next</Button>
      </div>
      {selected && <ConfirmChange adminId={adminId} user={selected} close={() => setSelected(null)} saved={saved} />}
    </section>
  );
}
