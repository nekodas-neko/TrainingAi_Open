import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { ZodType } from 'zod';
import { claimDraft, draftAccount } from './draft-claims';
import { useWorkoutResources } from './WorkoutDataProvider';
import { accountWipeCount } from '../../../core/account-caches.ts';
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
  // The same spelling Log Food checks its discard under (#4463), so the two meet on one count.
  const identity = draftAccount(resources?.connection);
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
    identity: string;
    value: T;
    cleared: number;
    wipes: number;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scopeNow = useRef(scopeKey);
  scopeNow.current = scopeKey;
  // Writes the waiting change, if any. Safe to call at any time and more than once.
  // `claim` is false when the editor is closing or its key is changing: that save is the last of a
  // sheet on its way out, and must not make a closing Log Food's own discard stand down (#4458).
  const flush = useCallback((claim = true) => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const save = pending.current;
    pending.current = null;
    if (!save) {
      return;
    }
    // The account was wiped after this was typed (#4964): it belongs to an account that is gone.
    if (accountWipeCount() !== save.wipes) {
      return;
    }
    // clearDraft ran after this value was typed: the draft was discarded, so the value is stale.
    if (save.resources.draftClearCount(save.key) !== save.cleared) {
      return;
    }
    // A save from a sheet still open is a write to the key like any other: a closed sheet's late
    // discard (#4457) must not remove it, so it takes the key's count first (#4463).
    if (claim) claimDraft(save.key, save.identity);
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
        identity,
        value,
        cleared: cur.resources.draftClearCount(key),
        wipes: accountWipeCount(),
      };
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(() => flush(), DRAFT_SAVE_DELAY_MS);
    }
  }, [activeReady, value, scopeKey, key, identity, flush]);
  // A key or account change and unmount write what is waiting, under the key it was typed for.
  useEffect(() => () => flush(false), [scopeKey, flush]);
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
