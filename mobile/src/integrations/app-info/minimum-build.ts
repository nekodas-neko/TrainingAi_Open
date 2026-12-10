/** How long an answer from `/api/version` is kept before a return asks again (#4467). */
export const MINIMUM_BUILD_LIFE_MS = 30 * 60_000;

/**
 * One check per `MINIMUM_BUILD_LIFE_MS`. A cold start (a new process) has no answer and checks at
 * once. A failed ask is not remembered, so the next return tries again, and the last answer keeps
 * showing meanwhile.
 */
export function minimumBuildChecker(
  ask: () => Promise<{ answered: boolean; minimum: number | null }>,
  now: () => number = Date.now,
) {
  let answeredAt: number | null = null;
  let known: number | null = null;
  let inFlight: Promise<number | null> | null = null;
  return (): Promise<number | null> => {
    const t = now();
    if (answeredAt !== null && t >= answeredAt && t - answeredAt < MINIMUM_BUILD_LIFE_MS)
      return Promise.resolve(known);
    inFlight ??= ask()
      .then((answer) => {
        if (answer.answered) {
          known = answer.minimum;
          answeredAt = now();
        }
        return known;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
