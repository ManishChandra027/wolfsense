import { useSelector } from 'react-redux';
import { selectAuthUser } from '../../features/auth/authSelector.js';
import { AuthError } from '../auth/AuthFormShell.jsx';
import Button from '../common/Button.jsx';
import StatusBadge from '../common/StatusBadge.jsx';
import MonitorDialog from './MonitorDialog.jsx';
import MonitorForm from './MonitorForm.jsx';

export function MonitorStatus({ active }) {
  return <StatusBadge variant={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Paused'}</StatusBadge>;
}

export function MonitorButtons({ monitor, actions, disabled: blocked, hideDelete = false }) {
  const { isSuspended } = useSelector(selectAuthUser);
  const disabled = blocked || actions.busy || actions.uncertain;
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={disabled || isSuspended} onClick={() => actions.open('edit', monitor)}>Edit</Button>
      <Button variant="outline" disabled={disabled || isSuspended || monitor.pausedByAdmin} onClick={() => actions.setActive(monitor)}>
        {monitor.isActive ? 'Pause' : 'Resume'}
      </Button>
      {monitor.pausedByAdmin && <p className="basis-full text-sm text-warning-foreground">
        Paused by an administrator. Only an administrator can resume this monitor.
      </p>}
      {!hideDelete && <MonitorDeleteButton monitor={monitor} actions={actions} disabled={disabled} />}
    </div>
  );
}

export function MonitorDeleteButton({ monitor, actions, disabled }) {
  return <Button variant="ghost" className="text-error-foreground"
    disabled={disabled || actions.busy || actions.uncertain} onClick={() => actions.open('delete', monitor)}>Delete</Button>;
}

function ActionFailure({ actions }) {
  if (!actions.failure) return null;
  return (
    <div className="grid gap-2">
      <AuthError failure={actions.failure} />
      {actions.uncertain && <Button variant="outline" loading={actions.busy} loadingText="Refreshing…"
        onClick={actions.review}>Refresh saved state</Button>}
    </div>
  );
}

export function MonitorDialogs({ actions }) {
  const { dialog, busy, uncertain } = actions;
  if (!dialog) return <ActionFailure actions={actions} />;
  const { kind, monitor } = dialog;
  const title = { create: 'Add monitor', edit: 'Edit monitor', delete: 'Delete monitor' }[kind];
  return (
    <MonitorDialog title={title} busy={busy} onCancel={actions.close}>
      <div className="grid gap-4">
        <ActionFailure actions={actions} />
        {kind === 'delete' ? (
          <>
            <p className="wrap-anywhere">Permanently delete <strong>{monitor.name}</strong>?</p>
            <p className="text-secondary-foreground">This also permanently deletes its saved check history.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={actions.close}>Cancel</Button>
              <Button variant="danger" disabled={uncertain} loading={busy} loadingText="Deleting…" onClick={actions.remove}>Delete permanently</Button>
            </div>
          </>
        ) : <MonitorForm monitor={monitor} onSave={actions.save} onCancel={actions.close} disabled={busy || uncertain} />}
      </div>
    </MonitorDialog>
  );
}
