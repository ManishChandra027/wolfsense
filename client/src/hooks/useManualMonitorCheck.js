import { useEffect, useRef, useState } from 'react';
import { normalizeApiError } from '../lib/apiHandler.js';
import { getMonitorCheck, runMonitorCheck } from '../services/monitorService.js';

const cooldownSeconds = 60;

export function useManualMonitorCheck(userId, monitorId, onConfirmed) {
  const scope = useRef(null);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(null);
  const [check, setCheck] = useState(null);
  const [failure, setFailure] = useState(null);
  const [uncertainAttempt, setUncertainAttempt] = useState(null);
  const [deadline, setDeadline] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setSecondsLeft(remaining);
      if (!remaining) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [deadline]);

  function startCooldown(seconds) {
    setDeadline(performance.now() + seconds * 1000);
    setSecondsLeft(seconds);
  }

  async function perform(mode, attemptId) {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || inFlight.current) return;
    const runningCheck = mode === 'run';
    inFlight.current = true;
    setPending(mode);
    setFailure(null);
    if (runningCheck) setCheck(null);

    try {
      const request = runningCheck ? runMonitorCheck : getMonitorCheck;
      const { check: stored } = await request(userId, monitorId, attemptId, signal);
      if (signal.aborted) return;
      setCheck(stored);
      setUncertainAttempt(null);
      if (runningCheck) startCooldown(cooldownSeconds);
    } catch (error) {
      if (signal.aborted) return;
      const safe = normalizeApiError(error);
      if (runningCheck && safe.retryAfterSeconds > 0) startCooldown(safe.retryAfterSeconds);
      if (runningCheck && safe.code === 'MONITOR_CHECK_OUTCOME_UNKNOWN') setUncertainAttempt(attemptId);
      setFailure(!runningCheck && safe.code === 'MONITOR_CHECK_NOT_FOUND' ? {
        ...safe, message: 'This attempt is still unconfirmed. Check the result again later or start a new check when ready.',
      } : safe);
      return;
    } finally {
      inFlight.current = false;
      if (!signal.aborted) setPending(null);
    }
    if (!signal.aborted) onConfirmed();
  }

  return {
    pending, check, failure, uncertainAttempt, secondsLeft,
    clearResult: () => setCheck(null),
    run: () => {
      if (!inFlight.current && performance.now() >= deadline) return perform('run', crypto.randomUUID());
    },
    reconcile: () => {
      if (uncertainAttempt) return perform('read', uncertainAttempt);
    },
  };
}
