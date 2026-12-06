import { AuthError } from '../auth/AuthFormShell.jsx';
import Button from '../common/Button.jsx';
import FormField from '../common/FormField.jsx';
import Input from '../common/Input.jsx';
import { useAuthForm } from '../../hooks/useAuthForm.js';
import { intervals, monitorSchema } from '../../validations/monitor.validation.js';

export default function MonitorForm({ monitor, onSave, onCancel, disabled }) {
  const defaults = { name: monitor?.name ?? '', targetUrl: monitor?.targetUrl ?? '', intervalSeconds: monitor?.intervalSeconds ?? 300 };
  const form = useAuthForm(monitorSchema, async (values) => {
    const payload = monitor ? Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== defaults[key])) : values;
    if (Object.keys(payload).length) await onSave(payload);
  }, defaults);
  const { errors, isSubmitting, isDirty } = form.formState;
  const pending = disabled || isSubmitting;

  return (
    <form noValidate className="grid gap-4" onSubmit={(event) => {
      if (pending) event.preventDefault();
      else void form.submit(event);
    }}>
      {form.failure?.code !== 'MONITOR_OUTCOME_UNKNOWN' && <AuthError failure={form.failure} />}
      <fieldset disabled={pending} className="grid min-w-0 gap-4">
        <FormField label="Monitor name" required error={errors.name?.message}><Input {...form.register('name')} /></FormField>
        <FormField label="Target URL" required description="Use an HTTP or HTTPS URL without credentials or tokens."
          error={errors.targetUrl?.message}><Input type="url" {...form.register('targetUrl')} /></FormField>
        <FormField label="Check interval" required error={errors.intervalSeconds?.message}>
          <select className="min-h-10 w-full rounded-md border border-control-border bg-surface px-3 text-foreground"
            {...form.register('intervalSeconds', { valueAsNumber: true })}>
            {intervals.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}
          </select>
        </FormField>
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={isSubmitting}>Cancel</Button>
        <Button type="submit" loading={isSubmitting} loadingText="Saving…" disabled={pending || (monitor && !isDirty)}>
          {monitor ? 'Save changes' : 'Create monitor'}
        </Button>
      </div>
    </form>
  );
}
