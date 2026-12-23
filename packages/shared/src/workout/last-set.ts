/**
 * What "the last set" of a logged exercise is (#4996, #5035), for the phone and the server alike: the
 * final set of the log, warm-ups never being logged as sets. A final set of no reps says nothing, so the
 * log is passed over. `weight` is kilograms of load (added load for a bodyweight lift), null when the copy
 * holds none. Which log is the lift's last one is the latest by the person's own day, then by time.
 */
export function lastSetOf(
  weights: readonly number[],
  reps: readonly number[],
): { weight: number | null; reps: number } | null {
  const count = reps.at(-1);
  if (count === undefined || !(count > 0)) return null;
  return { weight: weights[reps.length - 1] ?? weights.at(-1) ?? null, reps: count };
}
