import { zodResolver } from '@hookform/resolvers/zod';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { normalizeApiError } from '../lib/apiHandler.js';

export function useAuthForm(schema, onValid, defaultValues) {
  const form = useForm({ resolver: zodResolver(schema), defaultValues });
  const inFlight = useRef(false);
  const [failure, setFailure] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setFailure(null);
    try {
      await form.handleSubmit(async (values) => {
        try {
          await onValid(values);
        } catch (error) {
          const publicError = normalizeApiError(error);
          setFailure(publicError);
          for (const { field, message } of publicError.details) {
            if (Object.hasOwn(values, field)) form.setError(field, { type: 'server', message });
          }
        }
      })(event);
    } finally {
      inFlight.current = false;
    }
  }

  return { ...form, submit, failure };
}
