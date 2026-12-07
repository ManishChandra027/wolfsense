import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useAuthForm(schema, onValid, defaultValues, { respectRetryAfter = false } = {}) {
  const form = useForm({ resolver: zodResolver(schema), defaultValues });
  const inFlight = useRef(false);
  const [failure, setFailure] = useState(null);
  const [retryAt, setRetryAt] = useState(0);
  const retryDeadline = useRef(0);

  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => {
      retryDeadline.current = 0;
      setRetryAt(0);
      setFailure((current) => current && { ...current, retryAfterSeconds: null });
    }, Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || retryDeadline.current > Date.now()) return;
    inFlight.current = true;
    setFailure(null);
    try {
      await form.handleSubmit(async (values) => {
        try {
          await onValid(values, form.reset);
        } catch (error) {
          const publicError = normalizeApiError(error);
          setFailure(publicError);
          if (respectRetryAfter && publicError.retryAfterSeconds > 0) {
            retryDeadline.current = Date.now() + publicError.retryAfterSeconds * 1_000;
            setRetryAt(retryDeadline.current);
          }
          for (const { field, message } of publicError.details) {
            if (Object.hasOwn(values, field)) form.setError(field, { type: 'server', message });
          }
        }
      })(event);
    } finally {
      inFlight.current = false;
    }
  }

  return { ...form, submit, failure, waiting: retryAt > 0 };
}
