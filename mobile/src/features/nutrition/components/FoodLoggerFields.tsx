// #4791 item 1.1/1.2. The text boxes of Log Food hold what is typed themselves, so a keystroke
// renders the box (and the button beside it), not the whole sheet. What is typed goes up to the
// sheet's draft 150 ms after the last key, at once when the sheet acts on it (it runs the flushers
// first), when the app leaves the foreground, and when the box goes away. The draft's own 400 ms
// save is unchanged.
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { accountWipeCount } from '../../../core/account-caches.ts';
import { AppButton, Disclosure, TextField } from '../../../shared/ui';
import { NutritionFieldsForm } from './NutritionElements';

export const TYPED_COMMIT_MS = 150;

/** The boxes that may hold typing the draft has not seen yet; the sheet runs them before it acts. */
export type Typed = { flushers: Set<() => boolean> };
export const newTyped = (): Typed => ({ flushers: new Set() });

/** The same text, or the same figures in another object. */
function sameContents(a: unknown, b: unknown) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k])
  );
}

function useBuffered<T>(
  value: T,
  slot: 'text' | 'fields',
  typed: MutableRefObject<Typed>,
  commit: (patch: Record<string, unknown>) => void,
) {
  const [local, setLocal] = useState(value);
  // The last value this box sent up or took from above; a different `value` came from elsewhere
  // (a refine cleared it, a stepper changed a figure) and replaces what is shown.
  const settled = useRef(value);
  const latest = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typedAt = useRef(0);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    // Typing from before an account wipe is dropped, not sent up to be saved (#4964).
    if (accountWipeCount() !== typedAt.current) {
      latest.current = settled.current;
      return false;
    }
    // True when it sent something up that the draft did not have.
    if (Object.is(latest.current, settled.current)) {
      return false;
    }
    settled.current = latest.current;
    commitRef.current({ [slot]: latest.current });
    return true;
  }, [slot]);
  useEffect(() => {
    // #5331. A meal of several ingredients shows figures worked out from the draft, a new object
    // each time. The same figures back are no change from outside: what is being typed stays.
    if (sameContents(value, settled.current)) {
      if (Object.is(latest.current, settled.current)) latest.current = value;
      settled.current = value;
    } else {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      settled.current = value;
      latest.current = value;
      setLocal(value);
    }
  }, [value]);
  useEffect(() => {
    const flushers = typed.current.flushers;
    flushers.add(flush);
    return () => {
      flushers.delete(flush);
      flush();
    };
  }, [flush, typed]);
  const change = useCallback(
    (next: T) => {
      latest.current = next;
      typedAt.current = accountWipeCount();
      setLocal(next);
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      timer.current = setTimeout(flush, TYPED_COMMIT_MS);
    },
    [flush],
  );
  return [local, change] as const;
}

type Common = {
  typed: MutableRefObject<Typed>;
  commit: (patch: Record<string, unknown>) => void;
};

/** "Describe food": the box and the Analyse button, which is on while there is text. */
export function DescribeFood({
  value,
  busy,
  onAnalyse,
  typed,
  commit,
}: Common & { value: string; busy: boolean; onAnalyse: (text: string) => void }) {
  const [text, change] = useBuffered(value, 'text', typed, commit);
  return (
    <Disclosure title="Describe food">
      <TextField label="What did you eat?" value={text} multiline onChangeText={change} />
      <AppButton
        title="Analyse description"
        disabled={!text.trim()}
        busy={busy}
        onPress={() => onAnalyse(text)}
      />
    </Disclosure>
  );
}

/** "Refine estimate": the correction box and the Refine button. */
export function RefineEstimate({
  value,
  busy,
  onRefine,
  typed,
  commit,
}: Common & { value: string; busy: boolean; onRefine: (text: string) => void }) {
  const [text, change] = useBuffered(value, 'text', typed, commit);
  return (
    <Disclosure title="Refine estimate">
      <TextField label="Correction" value={text} onChangeText={change} />
      <AppButton title="Refine" busy={busy} onPress={() => onRefine(text)} />
    </Disclosure>
  );
}

/** The review step's food name, brand, serving and figures. */
export function ReviewFields({
  value,
  typed,
  commit,
}: Common & { value: Record<string, string> }) {
  const [fields, change] = useBuffered(value, 'fields', typed, commit);
  return <NutritionFieldsForm value={fields} calorieCheck onChange={change} />;
}
