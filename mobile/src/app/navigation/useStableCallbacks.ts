import { useMemo, useRef } from 'react';

type Callbacks = Record<string, (...args: never[]) => unknown>;

/**
 * The same functions on every render, each calling the latest version of what it was given.
 * The retained tab screens take their navigation from here, so a render of the app shell hands
 * them identical props and a memoised child can skip. The names are fixed by the first render.
 */
export function useStableCallbacks<T extends Callbacks>(next: T): T {
  const latest = useRef(next);
  latest.current = next;
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(next).map((name) => [
          name,
          (...args: unknown[]) =>
            (latest.current[name] as (...a: unknown[]) => unknown)(...args),
        ]),
      ) as unknown as T,
    // The names never change; the functions read the latest through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
}
