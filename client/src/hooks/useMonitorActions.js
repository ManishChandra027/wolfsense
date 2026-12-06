import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import * as service from '../services/monitorService.js';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useMonitorActions(userId, onChanged, reconcile) {
  const scope = useRef(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [failure, setFailure] = useState(null);
  const uncertain = failure?.code === 'MONITOR_OUTCOME_UNKNOWN';
  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);

  function open(kind, monitor) {
    if (running.current || uncertain) return;
    setFailure(null);
    setDialog({ kind, monitor });
  }

  function close() {
    if (running.current) return;
    setDialog(null);
    if (!uncertain) setFailure(null);
  }

  async function perform(work, onSuccess, inlineForm = false) {
    if (running.current) return;
    const signal = scope.current.signal;
    running.current = true;
    setBusy(true);
    try {
      await work(signal);
      if (!signal.aborted) onSuccess();
    } catch (error) {
      if (signal.aborted) return;
      const safe = normalizeApiError(error);
      if (!inlineForm || safe.code === 'MONITOR_OUTCOME_UNKNOWN') setFailure(safe);
      if (inlineForm) throw error;
    } finally {
      running.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  function mutate(work, message, deleted = false, inlineForm = false) {
    if (uncertain) return;
    setFailure(null);
    return perform(work, () => {
      setDialog(null);
      toast.success(message);
      onChanged(deleted);
    }, inlineForm);
  }

  return {
    busy, dialog, failure, uncertain, open, close,
    save: (values) => dialog.kind === 'create'
      ? mutate((signal) => service.createMonitor(userId, values, signal), 'Monitor created.', false, true)
      : mutate((signal) => service.updateMonitor(userId, dialog.monitor.id, values, signal), 'Monitor updated.', false, true),
    remove: () => mutate((signal) => service.deleteMonitor(userId, dialog.monitor.id, signal), 'Monitor deleted.', true),
    setActive: (monitor) => mutate((signal) => service.updateMonitor(userId, monitor.id, { isActive: !monitor.isActive }, signal),
      monitor.isActive ? 'Monitor paused.' : 'Monitor resumed.'),
    review: () => perform(reconcile, () => { setFailure(null); setDialog(null); onChanged(false); }, true).catch((error) => {
      if (scope.current.signal.aborted) return;
      setFailure({ ...normalizeApiError(error), code: 'MONITOR_OUTCOME_UNKNOWN',
        message: 'The change may have been saved. WolfSense could not refresh the saved state. Try refreshing again.' });
    }),
  };
}
