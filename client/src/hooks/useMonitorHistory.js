import { useCallback, useState } from 'react';
import { normalizeApiError } from '../lib/apiHandler.js';
import { listMonitorChecks } from '../services/monitorService.js';
import { useMonitorData } from './useMonitorData.js';

export function useMonitorHistory(userId, monitorId, reloadMonitor, active) {
  const [filters, setFilters] = useState({ range: '24h', outcome: '', source: '', revision: 'current' });
  const [cursors, setCursors] = useState([undefined]);
  const [notice, setNotice] = useState('');
  const cursor = cursors.at(-1);
  const read = useCallback(async (signal) => {
    const { outcome, source, ...required } = filters;
    try {
      return await listMonitorChecks(userId, monitorId, {
        ...required, outcome: outcome || undefined, source: source || undefined, cursor,
      }, signal);
    } catch (error) {
      if (!signal.aborted) {
        const { code } = normalizeApiError(error);
        if (code === 'MONITOR_NOT_FOUND') reloadMonitor();
        if (code === 'STALE_HISTORY_CURSOR' && cursor) {
          setCursors([undefined]);
          setNotice('The target changed. Check history returned to the first page.');
          reloadMonitor();
        }
      }
      throw error;
    }
  }, [userId, monitorId, filters, cursor, reloadMonitor]);
  const result = useMonitorData(read, { respectRetryAfter: true, autoRefresh: active && !cursor, liveUpdates: !cursor, monitorId });
  const { reload } = result;

  function refreshFirst() {
    setNotice('');
    setCursors([undefined]);
    reload();
  }

  return {
    ...result, filters, notice, refreshFirst, hasPrevious: cursors.length > 1,
    changeFilter: (name, value) => {
      if (result.waiting) return;
      setFilters((current) => ({ ...current, [name]: value }));
      setCursors([undefined]);
      setNotice('');
    },
    previous: () => setCursors((items) => items.slice(0, -1)),
    next: () => setCursors((items) => [...items, result.data.pagination.nextCursor]),
  };
}
