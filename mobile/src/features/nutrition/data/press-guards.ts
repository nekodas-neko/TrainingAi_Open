// #4431. A second tap must not write a second set of food logs. Two guards, both plain functions so
// a test can drive them without a screen.

/**
 * One write at a time: a call made while the first is still running does nothing and resolves
 * `undefined`. The lock is released when the write settles, so a failed save can be retried.
 */
export function pressLock() {
  let held = false;
  return async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (held) return undefined;
    held = true;
    try {
      return await fn();
    } finally {
      held = false;
    }
  };
}

/**
 * A sheet that logs and closes. `run` logs once; as soon as the log write resolves the sheet is
 * closed and the drafts are cleared in the background, so a failed draft delete can never leave
 * a live button over a food that is already saved. After a successful log every later `run` is a
 * no-op: the sheet is gone. A failed log releases the guard, so the person can try again.
 */
export function logOnceThenClose() {
  let state: 'idle' | 'running' | 'done' = 'idle';
  return async function run(
    log: () => Promise<void>,
    afterLogged: () => void,
  ): Promise<boolean> {
    if (state !== 'idle') return false;
    state = 'running';
    try {
      await log();
    } catch (cause) {
      state = 'idle';
      throw cause;
    }
    state = 'done';
    afterLogged();
    return true;
  };
}

// Draft keys whose delete failed after the food was logged. Checked when Log Food next opens, so
// a draft for a food that is already saved is not offered as if it were unsaved. Held in memory:
// a delete that failed and then outlived the app is the one case it does not cover.
const stale = new Set<string>();

/** Clears each draft without waiting; a failure is reported and the key is remembered. */
export function clearDraftsInBackground(
  keys: readonly string[],
  clear: (key: string) => Promise<unknown>,
  report: (cause: unknown) => void,
): Promise<unknown> {
  return Promise.all(
    keys.map(async (key) => {
      try {
        await clear(key);
      } catch (cause) {
        stale.add(key);
        report(cause);
      }
    }),
  );
}

/** True once for a key whose draft clean-up failed earlier; the caller drops the draft. */
export function takeStaleDraft(key: string): boolean {
  return stale.delete(key);
}
