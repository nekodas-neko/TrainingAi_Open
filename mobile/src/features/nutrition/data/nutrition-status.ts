// The Nutrition status icon spins while records load or sync. Records that have not opened count as
// loading only until the open fails: after that the error is the state, not a spinner (#4347).
export function nutritionBusy(state: {
  syncing: boolean;
  loading: readonly unknown[];
  ready: boolean;
  error: string | null;
}) {
  return state.syncing || state.loading.length > 0 || (!state.ready && !state.error);
}

/** Saved records that belong to another account. Opening them again can never succeed, so the card
 *  says what to do and has no Retry (#4362). */
export const WRONG_ACCOUNT_NOTICE =
  'These saved records belong to another account. Sign out and sign in again to continue.';

/** What the "Nutrition records unavailable" card shows: Retry only when trying again can work, and
 *  its busy state while the retry runs, so a press is seen to do something. */
export function recordsUnavailableCard(error: string, retrying: boolean) {
  if (error === WRONG_ACCOUNT_NOTICE) return { message: error, action: undefined, loading: false };
  return { message: error, action: 'Retry', loading: retrying };
}
