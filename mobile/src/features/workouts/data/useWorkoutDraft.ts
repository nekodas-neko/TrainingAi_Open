import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { AppState } from 'react-native';
import type { ZodType } from 'zod';
import { claimDraft, draftAccount } from './draft-claims';
import { draftText, type DraftRules } from './draft-rules.ts';
import { useWorkoutResources } from './WorkoutDataProvider';
import { accountWipeCount } from '../../../core/account-caches.ts';
import { failureNotice } from '../../../core/reporting/index.ts';

// A draft holds only what the person changed (#5088): nothing is written for a form that was only
// looked at, and the value it was seeded with is stored beside it, so saved data that has moved on
// since is told apart from an edit.

// A draft is saved this long after the last change, and at once when the editor closes, its key
// changes or the app leaves the foreground (#4340). The draft can carry photos, so writing it on
// every keystroke rewrote the whole string per character.
export const DRAFT_SAVE_DELAY_MS = 400;

type Held<T> = { scope: string; edit: { value: T; seed: T | undefined } | null };

export function useWorkoutDraft<T>(
  key: string,
  schema: ZodType<T>,
  initial: T,
  rules: DraftRules<T> = {},
) {
  const resources = useWorkoutResources();
  const [held, setHeld] = useState<Held<T>>({ scope: '', edit: null });
  const [ready, setReady] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The same spelling Log Food checks its discard under (#4463), so the two meet on one count.
  const identity = draftAccount(resources?.connection);
  const scopeKey = JSON.stringify([identity, key]);
  const activeReady = ready && loadedKey === scopeKey;
  // The effects are scoped to the draft's identity and key, not to the object identities of the
  // resources, schema, initial value or rules, which are rebuilt without changing what the draft is.
  // Re-reading the draft when they change would reset an edit in progress, so they are read here.
  const latest = useRef({ resources, schema, initial, rules, key, scopeKey, identity, activeReady });
  latest.current = { resources, schema, initial, rules, key, scopeKey, identity, activeReady };
  const heldRef = useRef(held);
  const hold = useCallback((next: Held<T>) => {
    heldRef.current = next;
    setHeld(next);
  }, []);
  // Whether the phone may hold a draft under this key, so that undoing an edit removes it.
  const stored = useRef(false);
  // Both sides of a comparison go through the schema, as a stored draft has.
  const parsed = useCallback((value: T): T => {
    try {
      return latest.current.schema.parse(value);
    } catch {
      return value;
    }
  }, []);
  const isClean = useCallback(
    (value: T, seed: T) =>
      !!latest.current.rules.untouched?.(value) || draftText(parsed(value)) === draftText(seed),
    [parsed],
  );
  const shown = (edit: Held<T>['edit']): T => {
    const { initial: now, rules: current } = latest.current;
    if (!edit) return now;
    if (edit.seed === undefined) return edit.value;
    const saved = parsed(now);
    if (draftText(saved) === draftText(edit.seed)) return edit.value;
    if (isClean(edit.value, edit.seed)) return now;
    return current.rebase ? current.rebase(edit.seed, parsed(edit.value), saved) : edit.value;
  };
  const show = useRef(shown);
  show.current = shown;

  useEffect(() => {
    const cur = latest.current;
    let current = true;
    setReady(false);
    setLoadedKey(null);
    setError(null);
    hold({ scope: scopeKey, edit: null });
    stored.current = false;
    if (!cur.resources) {
      return;
    }
    let seed: unknown;
    void cur.resources
      .draft(key, cur.schema, (value) => {
        seed = value;
      })
      .then((saved) => {
        if (!current) return;
        if (saved) {
          const { initial: now, rules: asked } = latest.current;
          let edit: Held<T>['edit'] = null;
          if (seed !== undefined) {
            const from = parsed(seed as T);
            if (!isClean(saved, from)) edit = { value: saved, seed: from };
          } else if (!asked.untouched?.(saved) && draftText(saved) !== draftText(parsed(now))) {
            const blank = asked.unseededSeed?.(saved);
            if (blank !== undefined) edit = { value: saved, seed: parsed(blank) };
            else if (asked.keepUnseeded?.(saved, parsed(now)) ?? true) {
              edit = { value: saved, seed: undefined };
            }
          }
          stored.current = !!edit;
          if (edit) {
            hold({ scope: scopeKey, edit });
          } else {
            // Left on the phone it would read as something typed once the saved data moved on. It
            // goes before the form is ready, so every later write is queued after the removal.
            void Promise.resolve(cur.resources!.clearDraft(key)).catch(() => {
              stored.current = true;
            });
          }
        }
        setReady(true);
        setLoadedKey(scopeKey);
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
  }, [scopeKey, key, hold, parsed, isClean]);

  // Saved data that now reads as the edit does (a save that landed) is what the form was seeded
  // with from here on, so a later change to it is followed.
  const savedText = held.edit ? draftText(parsed(initial)) : null;
  useEffect(() => {
    const { scope, edit } = heldRef.current;
    if (edit && edit.seed !== undefined && draftText(parsed(edit.value)) === savedText) {
      hold({ scope, edit: { value: edit.value, seed: parsed(edit.value) } });
    }
  }, [savedText, hold, parsed]);

  const pending = useRef<{
    resources: NonNullable<typeof resources>;
    key: string;
    scope: string;
    identity: string;
    value: T;
    seed: T;
    remove: boolean;
    cleared: number;
    wipes: number;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  // Writes the waiting change, if any. Safe to call at any time and more than once.
  // `claim` is false when the editor is closing or its key is changing: that save is the last of a
  // sheet on its way out, and must not make a closing Log Food's own discard stand down (#4458).
  const flush = useCallback((claim = true): Promise<unknown> => {
    cancel();
    const save = pending.current;
    pending.current = null;
    if (!save) {
      return Promise.resolve();
    }
    // The account was wiped after this was typed (#4964): it belongs to an account that is gone.
    if (accountWipeCount() !== save.wipes) {
      return Promise.resolve();
    }
    // clearDraft ran after this value was typed: the draft was discarded, so the value is stale.
    if (save.resources.draftClearCount(save.key) !== save.cleared) {
      return Promise.resolve();
    }
    // A save from a sheet still open is a write to the key like any other: a closed sheet's late
    // discard (#4457) must not remove it, so it takes the key's count first (#4463).
    if (claim) claimDraft(save.key, save.identity);
    stored.current = !save.remove;
    const written = Promise.resolve(
      save.remove
        ? save.resources.clearDraft(save.key)
        : save.resources.saveDraft(save.key, save.value, save.seed),
    );
    written.catch((failure) => {
      if (latest.current.scopeKey === save.scope) {
        setError(failureNotice(
          'Could not save this draft on the phone. Keep the editor open and retry.',
          failure,
        ));
      }
    });
    return written;
  }, [cancel]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // `store` is false for a change the screen made itself: shown, and not the person's to keep.
  const setValue = useCallback(
    (next: SetStateAction<T>, store = true) => {
      // An answer that lands after the form is gone changes nothing, as with any component state.
      if (!mounted.current) return;
      const cur = latest.current;
      const edit = heldRef.current.scope === cur.scopeKey ? heldRef.current.edit : null;
      const base = show.current(edit);
      const value = typeof next === 'function' ? (next as (old: T) => T)(base) : next;
      if (Object.is(value, base)) return;
      const seed = parsed(cur.initial);
      hold({ scope: cur.scopeKey, edit: { value, seed } });
      if (!store || !cur.activeReady || !cur.resources) return;
      const remove = isClean(value, seed);
      cancel();
      pending.current = null;
      if (remove && !stored.current) return;
      pending.current = {
        resources: cur.resources,
        key: cur.key,
        scope: cur.scopeKey,
        identity: cur.identity,
        value,
        seed,
        remove,
        cleared: cur.resources.draftClearCount(cur.key),
        wipes: accountWipeCount(),
      };
      timer.current = setTimeout(() => void flush(), DRAFT_SAVE_DELAY_MS);
    },
    [hold, parsed, isClean, cancel, flush],
  );
  /** Stores a value now rather than after the pause, for a form that is about to send it. */
  const keep = useCallback(
    (value: T) => {
      setValue(value);
      return flush();
    },
    [setValue, flush],
  );
  // A key or account change and unmount write what is waiting, under the key it was typed for.
  useEffect(() => () => void flush(false), [scopeKey, flush]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        void flush();
      }
    });
    return () => subscription.remove();
  }, [flush]);
  return {
    value: loadedKey === scopeKey && held.scope === scopeKey ? shown(held.edit) : initial,
    setValue,
    keep,
    ready: activeReady,
    error,
    resources,
  };
}
