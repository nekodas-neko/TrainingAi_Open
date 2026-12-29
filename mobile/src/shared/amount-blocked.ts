import { useCallback, useEffect, useRef, useState } from 'react';

/** A box tells its sheet while its text cannot be used, and stops telling it when it goes. */
export function useReportProblem(blocked: boolean, onProblem?: (blocked: boolean) => void) {
  const report = useRef(onProblem);
  useEffect(() => {
    report.current = onProblem;
  });
  useEffect(() => {
    if (!blocked) return;
    report.current?.(true);
    return () => report.current?.(false);
  }, [blocked]);
}

/** A sheet's side of it: true while any of its boxes holds text that cannot be used (#5343). */
export function useAmountBlocked() {
  const [count, setCount] = useState(0);
  const onProblem = useCallback((blocked: boolean) => setCount((n) => n + (blocked ? 1 : -1)), []);
  return [count > 0, onProblem] as const;
}
