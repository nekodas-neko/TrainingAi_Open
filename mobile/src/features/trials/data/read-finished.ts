/**
 * When a Trial may say "none", "could not be read" or "no target" (#4612): only once the read behind the line has
 * finished. Until then it says the figure is still loading. Every joined screen that words an absence uses these.
 */

/** A read of the Trials' own: still going while it is asked for, or while it has neither answered nor failed. */
export const stillReading = (read: { data?: unknown; error?: string | null; loading?: boolean }) =>
  !!read.loading || (!read.data && !read.error);

/**
 * A view of the phone's nutrition store that something on the screen asks for (`logs:<date>`, `targets`). It is
 * finished once it is held, or once it has failed and is not being asked for again.
 */
export const storeStillReading = (
  state: { ready: boolean; loading: readonly string[]; errors: Record<string, string> },
  key: string,
  held: boolean,
) => !held && (!state.ready || state.loading.includes(key) || !state.errors[key]);
