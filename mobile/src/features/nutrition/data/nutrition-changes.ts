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
 * food arrives as two or three calls in a row. This folds them into one invalidate-and-refresh a
 * short moment after the last. A change is never dropped: `flush` (the app going to the
 * background, the store closing) runs a pending one at once.
 */
export function nutritionChangeRelay(
  resources: Invalidating | null,
  delayMs = 400,
  timers: Timers = realTimers,
) {
  let timer: unknown = null;
  let library = false;
  const flush = () => {
    if (timer === null) {
      return;
    }
    timers.clear(timer);
    timer = null;
    const forLibrary = library;
    library = false;
    // A logged food leaves searches alone; a change to the food library itself does not.
    resources?.invalidate(nutritionPaths, forLibrary ? undefined : isFoodSearch);
    void resources?.refreshVisible();
  };
  return {
    notify(change?: { library?: boolean }) {
      library ||= !!change?.library;
      if (timer !== null) {
        timers.clear(timer);
      }
      timer = timers.set(flush, delayMs);
    },
    flush,
  };
}
