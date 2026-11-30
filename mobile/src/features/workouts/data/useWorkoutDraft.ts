import { useEffect, useRef, useState } from 'react';
import type { ZodType } from 'zod';
import { useWorkoutResources } from './WorkoutDataProvider';
import { failureNotice } from '../../../core/reporting/index.ts';

export function useWorkoutDraft<T>(key: string, schema: ZodType<T>, initial: T) {
  const resources = useWorkoutResources();
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const identity = resources
    ? `${resources.connection.origin}:${resources.connection.userId}`
    : '';
  const scopeKey = JSON.stringify([identity, key]);
  const activeReady = ready && loadedKey === scopeKey;
  // Both effects are scoped to the draft's identity and key, not to the object identities of the
  // resources, schema or initial value, which are rebuilt without changing what the draft is.
  // Re-reading the draft when they change would reset an edit in progress, and re-saving would
  // repeat a write, so they read the latest render through a ref.
  const latest = useRef({ resources, schema, initial });
  latest.current = { resources, schema, initial };
  useEffect(() => {
    const { resources, schema, initial } = latest.current;
    let current = true;
    setReady(false);
    setLoadedKey(null);
    setError(null);
    setValue(initial);
    if (!resources) {
      return;
    }
    void resources
      .draft(key, schema)
      .then((saved) => {
        if (current) {
          if (saved) {
            setValue(saved);
          }
          setReady(true);
          setLoadedKey(scopeKey);
        }
      })
      .catch((failure) => {
        if (current) {
          setError(failureNotice(
            'Could not read the saved draft. Close and reopen this editor to retry.',
            failure,
          ));
        }
      });
    return () => {
      current = false;
    };
  }, [scopeKey, key]);
  useEffect(() => {
    const { resources } = latest.current;
    if (activeReady && resources) {
      let current = true;
      void resources.saveDraft(key, value).catch((failure) => {
        if (current) {
          setError(failureNotice(
            'Could not save this draft on the phone. Keep the editor open and retry.',
            failure,
          ));
        }
      });
      return () => {
        current = false;
      };
    }
  }, [activeReady, value, scopeKey, key]);
  return {
    value: loadedKey === scopeKey ? value : initial,
    setValue,
    ready: activeReady,
    error,
    resources,
  };
}
