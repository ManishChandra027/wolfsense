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
import { intervalLabel } from '../lib/monitorDisplay.js';
import { getAdminMonitors, manageMonitor } from '../services/adminService.js';

const labels = { pause: 'Pause', resume: 'Resume', delete: 'Delete' };
const descriptions = {
  pause: 'Checks will stop and open incidents will be cancelled. Only an administrator can resume this monitor.',
  resume: 'The monitor will become active and the owner will regain control of its pause state.',
  delete: 'This permanently removes the monitor, its checks and its incidents. This cannot be undone.',
};

function ConfirmMonitor({ adminId, selection, close, saved }) {
  const { action, monitor } = selection;
  const { pending, failure, run } = useAuthAction();
  function confirm() {
    return run(async () => {
      await manageMonitor(adminId, monitor.id, action);
      toast.success({ pause: 'Monitor paused.', resume: 'Monitor resumed.', delete: 'Monitor deleted.' }[action]);
      saved();
    });
  }
  return (
    <MonitorDialog title={labels[action] + ' monitor?'} busy={pending} onCancel={close}>
      <div className="grid gap-4">
        <p className="break-all"><strong>{monitor.name}</strong> · {monitor.ownerEmail}</p>
        <p className="text-sm text-secondary-foreground">{descriptions[action]}</p>
        <AuthError failure={failure} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={close}>Cancel</Button>
          <Button variant={action === 'delete' ? 'danger' : 'primary'} onClick={confirm}
            loading={pending} loadingText="Saving…">{labels[action]} monitor</Button>
        </div>
      </div>
    </MonitorDialog>
  );
}

export default function AdminMonitors() {
  const { adminId, reloadStats } = useOutletContext();
  const [filters, setFilters] = useState({});
  const [cursors, setCursors] = useState([undefined]);
  const [selection, setSelection] = useState(null);
  const cursor = cursors.at(-1);
  const read = useCallback((signal) => getAdminMonitors(adminId, { ...filters, cursor }, signal),
    [adminId, filters, cursor]);
  const { data, loading, failure, reload } = useMonitorData(read);

  function saved() {
    setSelection(null);
    setCursors([undefined]);
    reload();
    reloadStats();
  }

  return (
    <section className="grid min-w-0 gap-4">
      <h2 className="text-xl font-semibold">Monitor management</h2>
      <form role="search" className="flex flex-wrap gap-2" onSubmit={(event) => {
        event.preventDefault();
        setFilters(Object.fromEntries(new FormData(event.currentTarget)));
        setCursors([undefined]);
      }}>
        <Input className="flex-1 basis-48" name="search" type="search" maxLength={254}
          aria-label="Monitor name or URL" placeholder="Monitor name or URL" />
        <Input className="flex-1 basis-48" name="owner" type="search" maxLength={254}
          aria-label="Owner name or email" placeholder="Owner name or email" />
        <select aria-label="Monitor status" name="status" className="h-10 rounded-md border border-control-border bg-surface px-3 text-sm">
          <option value="all">All monitors</option>
          {['active', 'paused', 'admin-paused', 'up', 'down', 'unknown', 'pending'].map((status) =>
            <option key={status} value={status}>{status.toUpperCase()}</option>)}
        </select>
        <Button type="submit" variant="outline">Search</Button>
      </form>
      {loading && <Loader label="Loading monitors" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} />
        <Button variant="outline" onClick={reload}>Retry monitors</Button></Card>}
      {data?.monitors.length === 0 && <Card>No monitors found.</Card>}
      {data?.monitors.length > 0 && (
        <Card compact>
          <ul aria-label="Monitors" className="divide-y divide-border">
            {data.monitors.map((monitor) => (
              <li key={monitor.id} className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                <div className="grid min-w-0 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="break-all">{monitor.name}</strong>
                    <StatusBadge variant={monitor.status === 'up' ? 'success' : monitor.status === 'down' ? 'danger' : 'neutral'}>
                      {monitor.status.toUpperCase()}
                    </StatusBadge>
                    {monitor.pausedByAdmin && <StatusBadge variant="warning">Admin pause</StatusBadge>}
                    {monitor.ownerSuspended && <StatusBadge variant="danger">Owner suspended</StatusBadge>}
                  </div>
                  <p className="break-all text-sm">{monitor.targetUrl}</p>
                  <p className="break-all text-sm">{monitor.ownerName} · {monitor.ownerEmail}</p>
                  <p className="text-xs text-secondary-foreground">{monitor.isActive ? 'Active' : 'Paused'} · Every {intervalLabel(monitor.intervalSeconds)} · Created {formatLocalDateTime(monitor.createdAt)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!monitor.pausedByAdmin && <Button variant="outline" onClick={() => setSelection({ monitor, action: 'pause' })}>
                    {monitor.isActive ? 'Pause' : 'Enforce pause'}
                  </Button>}
                  {!monitor.isActive && <Button variant="outline" disabled={monitor.ownerSuspended}
                    onClick={() => setSelection({ monitor, action: 'resume' })}>Resume</Button>}
                  <Button variant="ghost" className="text-error-foreground" onClick={() => setSelection({ monitor, action: 'delete' })}>Delete</Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" disabled={loading || cursors.length === 1}
          onClick={() => setCursors(cursors.slice(0, -1))}>Previous</Button>
        <span className="text-sm">Page {cursors.length}</span>
        <Button variant="outline" disabled={!data?.pagination.hasMore}
          onClick={() => setCursors([...cursors, data.pagination.nextCursor])}>Next</Button>
      </div>
      {selection && <ConfirmMonitor adminId={adminId} selection={selection} close={() => setSelection(null)} saved={saved} />}
    </section>
  );
}
