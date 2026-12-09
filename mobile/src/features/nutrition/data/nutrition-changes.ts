import { isFoodSearch, nutritionPaths } from './models.ts';

type Invalidating = {
  invalidate: (
    paths: string[],
    keep?: (spec: { path: string; query?: Record<string, string> }) => boolean,
  ) => void;
  refreshVisible: () => unknown;
};
type Timers = {
  set: (run: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};
const realTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * #4427. The store announces a confirmed change once per upload and once per request, so one logged
 * food arrives as two or three calls in a row, and a queue draining after a reconnect as dozens.
 *
 * The first change is passed on at once, so the figures the server works out (the budget, the weekly
 * summary) move as soon as it holds the food, and a deleted food's old figure is replaced as early as
 * it can be. Changes that arrive in the window after it are folded into one more
 * invalidate-and-refresh when the window closes, and the window opens again behind that one: a
 * steady stream is passed on once per window, never held back until it stops. A change is never
 * dropped: `flush` (the app going to the background, the store closing) runs a folded one at once.
 */
export function nutritionChangeRelay(
  resources: Invalidating | null,
  windowMs = 1000,
  timers: Timers = realTimers,
) {
  let timer: unknown = null;
  let folded = false;
  let library = false;
  const announce = () => {
    const forLibrary = library;
    folded = false;
    library = false;
    // A logged food leaves searches alone; a change to the food library itself does not.
    resources?.invalidate(nutritionPaths, forLibrary ? undefined : isFoodSearch);
    void resources?.refreshVisible();
  };
  const close = () => {
    timer = null;
    if (folded) {
      timer = timers.set(close, windowMs);
      announce();
    }
  };
  return {
    notify(change?: { library?: boolean }) {
      library ||= !!change?.library;
      if (timer !== null) {
        folded = true;
        return;
      }
      timer = timers.set(close, windowMs);
      announce();
    },
    flush() {
      if (timer !== null) {
        timers.clear(timer);
        timer = null;
      }
      if (folded) {
        announce();
      }
    },
  };
}
