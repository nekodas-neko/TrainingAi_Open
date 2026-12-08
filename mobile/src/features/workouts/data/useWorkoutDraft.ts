import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { ZodType } from 'zod';
import { useWorkoutResources } from './WorkoutDataProvider';
import { failureNotice } from '../../../core/reporting/index.ts';

// A draft is saved this long after the last change, and at once when the editor closes, its key
// changes or the app leaves the foreground (#4340). The draft can carry photos, so writing it on
// every keystroke rewrote the whole string per character.
export const DRAFT_SAVE_DELAY_MS = 400;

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
    const cur = latest.current;
    let current = true;
    setReady(false);
    setLoadedKey(null);
    setError(null);
    setValue(cur.initial);
    if (!cur.resources) {
      return;
    }
    void cur.resources
      .draft(key, cur.schema)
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
  const pending = useRef<{
    resources: NonNullable<typeof resources>;
    key: string;
    scope: string;
    value: T;
    cleared: number;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scopeNow = useRef(scopeKey);
  scopeNow.current = scopeKey;
  // Writes the waiting change, if any. Safe to call at any time and more than once.
  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const save = pending.current;
    pending.current = null;
    if (!save) {
      return;
    }
    // clearDraft ran after this value was typed: the draft was discarded, so the value is stale.
    if ((save.resources.draftClearCount(save.key) ?? 0) !== save.cleared) {
      return;
    }
    void save.resources.saveDraft(save.key, save.value).catch((failure) => {
      if (scopeNow.current === save.scope) {
        setError(failureNotice(
          'Could not save this draft on the phone. Keep the editor open and retry.',
          failure,
        ));
      }
    });
  }, []);
  useEffect(() => {
    const cur = latest.current;
    if (activeReady && cur.resources) {
      pending.current = {
        resources: cur.resources,
        key,
        scope: scopeKey,
        value,
        cleared: cur.resources.draftClearCount(key) ?? 0,
      };
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    }
  }, [activeReady, value, scopeKey, key, flush]);
  // A key or account change and unmount write what is waiting, under the key it was typed for.
  useEffect(() => flush, [scopeKey, flush]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        flush();
      }
    });
    return () => subscription.remove();
  }, [flush]);
  return {
    value: loadedKey === scopeKey ? value : initial,
    setValue,
    ready: activeReady,
    error,
    resources,
  };
}
