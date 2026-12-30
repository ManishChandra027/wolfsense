import { useCallback } from 'react';
import { useOutletContext } from 'react-router-dom';
import { toast } from 'sonner';
import { AuthError } from '../components/auth/AuthFormShell.jsx';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import Loader from '../components/common/Loader.jsx';
import { useAuthAction } from '../hooks/useAuthAction.js';
import { useMonitorData } from '../hooks/useMonitorData.js';
import { getSettings, updateSetting } from '../services/adminService.js';

const controls = [
  ['registrationEnabled', 'User registration', 'Allow new accounts. Existing users can still sign in, verify their email and recover passwords when registration is off.'],
  ['monitoringEnabled', 'Monitoring services', 'Allow scheduled and manual checks. Turning this off preserves individual monitor states, history and open incidents.'],
  ['incidentEmailsEnabled', 'Incident email notifications', 'Allow downtime and recovery emails for opted-in users when delivery is configured. Verification and password emails are unaffected.'],
];

export default function AdminSettings() {
  const { adminId } = useOutletContext();
  const read = useCallback((signal) => getSettings(adminId, signal), [adminId]);
  const { data, loading, failure, reload } = useMonitorData(read);
  const change = useAuthAction();

  function toggle(key, label) {
    const enabled = !data[key];
    return change.run(async () => {
      try {
        await updateSetting(adminId, key, enabled);
        toast.success(label + (enabled ? ' enabled.' : ' disabled.'));
      } finally {
        // A lost response may still have committed. Read back before another edit.
        reload();
      }
    });
  }

  return (
    <section className="grid min-w-0 gap-4">
      <h2 className="text-xl font-semibold">Application settings</h2>
      <AuthError failure={change.failure} />
      {loading && <Loader label="Loading settings" />}
      {failure && <Card className="grid gap-3"><AuthError failure={failure} />
        <Button variant="outline" onClick={reload}>Retry settings</Button></Card>}
      {data && (
        <Card className="divide-y divide-border">
          {controls.map(([key, label, description]) => (
            <label key={key} className="flex items-start justify-between gap-4 py-5 first:pt-0 last:pb-0">
              <span className="grid gap-1">
                <span className="font-medium">{label}</span>
                <span id={key} className="text-sm text-secondary-foreground">{description}</span>
              </span>
              <input type="checkbox" role="switch" aria-label={label} aria-describedby={key}
                className="peer sr-only" checked={data[key]} disabled={change.pending} onChange={() => toggle(key, label)} />
              <span aria-hidden="true" className="flex h-6 w-11 shrink-0 rounded-full bg-secondary-foreground p-1 peer-checked:justify-end peer-checked:bg-primary peer-disabled:opacity-50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4">
                <span className="size-4 rounded-full bg-surface" />
              </span>
            </label>
          ))}
        </Card>
      )}
      {change.pending && <Loader label="Saving setting" />}
    </section>
  );
}
