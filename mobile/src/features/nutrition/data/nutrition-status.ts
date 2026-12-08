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
