import { useRef, useState } from 'react';

// Which factors of a score screen stand open (#4146). Kept outside the component, per account and
// per screen-and-day, so the weakest one opens on the first look at a day and a later look finds what
// the person left open. Nothing is written to storage.
const seen = new WeakMap<object, Map<string, Set<string>>>();

export type FactorMemory = { account: object | null | undefined; day: string };

export function useOpenFactors(memory: FactorMemory | undefined, weakest: string | null) {
  const own = useRef({}).current;
  const account = memory?.account ?? own;
  const day = memory?.day ?? '';
  let days = seen.get(account);
  if (!days) {
    days = new Map();
    seen.set(account, days);
  }
  let open = days.get(day);
  if (!open && weakest) {
    open = new Set([weakest]);
    days.set(day, open);
  }
  const [, redraw] = useState(0);
  return {
    isOpen: (key: string) => open?.has(key) ?? false,
    /** Returns whether the factor is now open. */
    toggle(key: string) {
      const next = new Set(open);
      const opening = !next.delete(key);
      if (opening) {
        next.add(key);
      }
      days.set(day, next);
      redraw((n) => n + 1);
      return opening;
    },
  };
}
