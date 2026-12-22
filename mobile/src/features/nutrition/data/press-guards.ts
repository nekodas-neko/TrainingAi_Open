// #4431. A second tap must not write a second set of food logs. Two guards, both plain functions so
// a test can drive them without a screen.

/**
 * One write at a time per thing it protects: a call made while a call with the same `key` is still
 * running does nothing and resolves `undefined`; a call with a different key goes through. Key by
 * what the press acts on (a log id, a meal), so Save on one entry never drops Skip on another
 * meal. The key is released when the write settles, so a failed save can be retried.
 */
export function pressLock() {
  const held = new Set<string>();
  return async function guarded<T>(fn: () => Promise<T>, key = ''): Promise<T | undefined> {
    if (held.has(key)) return undefined;
    held.add(key);
    try {
      return await fn();
    } finally {
      held.delete(key);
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
    onAfterError?: (cause: unknown) => void,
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
    // The food is saved: a throw here must not read as "could not save" over a dead button.
    try {
      afterLogged();
    } catch (cause) {
      onAfterError?.(cause);
    }
    return true;
  };
}

// Draft keys whose delete failed after the food was logged, per account. Checked when Log Food next
// opens, so a draft for a food that is already saved is not offered as if it were unsaved. The
// account is part of the mark: a failed delete under one account is never consumed by another
// opening the same date. Held in memory: a delete that failed and then outlived the app is the one
// case it does not cover.
const stale = new Set<string>();
const mark = (account: string, key: string) => JSON.stringify([account, key]);

/**
 * Clears each draft without waiting; a failure is reported. With an `account`, the key is also
 * remembered for that account (see `takeStaleDraft`); without one nothing is remembered.
 */
export function clearDraftsInBackground(
  keys: readonly string[],
  clear: (key: string) => Promise<unknown>,
  report: (cause: unknown) => void,
  account?: string,
): Promise<unknown> {
  return Promise.all(
    keys.map(async (key) => {
      try {
        await clear(key);
      } catch (cause) {
        if (account !== undefined) stale.add(mark(account, key));
        report(cause);
      }
    }),
  );
}

/** True once for a key whose draft clean-up failed earlier under this account; the caller drops the draft. */
export function takeStaleDraft(account: string, key: string): boolean {
  return stale.delete(mark(account, key));
}
