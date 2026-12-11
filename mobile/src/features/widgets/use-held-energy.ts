import { useEffect, useMemo, useState } from 'react';
import { energyForWidget, heldExpiresIn, type HeldEnergy } from './energy-hold.ts';

/**
 * The energy answer the widget is given (#4547): the current one, or while it is marked the last good one
 * for up to half an hour from when the server gave it. The expiry is re-checked by a timer, so a held
 * answer is dropped as time passes without a new answer arriving. Nothing is written during render.
 */
export function useHeldEnergy<T extends { date: string }>(
  answer: T | null,
  answerAt: number | null,
  today: string,
) {
  const [held, setHeld] = useState<HeldEnergy<T>>(null);
  const [tick, setTick] = useState(0);
  const picked = useMemo(
    () => energyForWidget(held, answer, answerAt, today, Date.now()),
    // `tick` is the clock: it re-runs the expiry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, answer, answerAt, today, tick],
  );
  useEffect(() => {
    if (picked.held?.good !== held?.good || picked.held?.at !== held?.at) setHeld(picked.held);
  }, [picked, held]);
  useEffect(() => {
    const wait = heldExpiresIn(picked.held, Date.now());
    if (wait === null || !picked.use || picked.use === answer) return;
    const timer = setTimeout(() => setTick((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [picked, answer]);
  return { energy: picked.use, withheld: picked.withheld };
}
