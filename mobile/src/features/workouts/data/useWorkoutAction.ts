import { useRef, useState, useCallback } from 'react';
import { z } from 'zod';
import { ApiError, aiFailureText } from '../../account/api/client';

export function useWorkoutAction() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<unknown>, success?: string | (() => string)) => {
    if (running.current) {
      return false;
    }
    running.current = true;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
      setMessage(typeof success === 'function' ? success() : (success ?? null));
      return true;
    } catch (error) {
      setError(
        error instanceof ApiError
          ? error.status === 403
            ? 'Your account cannot perform this action.'
            : error.status === 429
              ? 'Please wait a moment before trying again.'
              : error.status === 404
                ? 'This item is no longer available. Refresh and retry.'
                : aiFailureText(
                    error,
                    'Could not save this change. Your draft is kept on this phone; retry when connected.',
                  )
          : // #5324: a schema's message is its issue list as JSON.
            error instanceof Error && !(error instanceof z.ZodError)
            ? error.message
            : 'Could not complete this action.',
      );
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return {
    busy,
    error,
    message,
    run,
    clear: () => {
      setError(null);
      setMessage(null);
    },
  };
}
