import { useRef, useState } from 'react';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useAuthAction() {
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(null);

  async function run(action) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(normalizeApiError(error));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return { pending, failure, run };
}
