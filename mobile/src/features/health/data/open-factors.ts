import { useRef, useState } from 'react';

// Which factors of a score screen stand open (#4146). Kept outside the component, per account and
// per screen-and-day, so the weakest one stands open on a day until the person taps, and a later look
// finds what they left open. Nothing is written to storage.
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
  // Only a tap is remembered. The phone draws its saved copy before the fresh answer, so until then
  // the factor that stands open follows whichever is weakest now.
  const open = days.get(day) ?? (weakest ? new Set([weakest]) : undefined);
  const [, redraw] = useState(0);
  return {
    isOpen: (key: string) => open?.has(key) ?? false,
    toggle(key: string) {
      const next = new Set(open);
      if (!next.delete(key)) {
        next.add(key);
      }
      days.set(day, next);
      redraw((n) => n + 1);
    },
  };
}
