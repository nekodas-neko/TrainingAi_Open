import type { ResourceState } from './WorkoutResources.ts';

/**
 * A server read a card is still waiting on: nothing to show yet and a request in flight.
 * A read that is idle (not loading, no data, no error), has failed, or already holds saved data
 * is not waiting, so it never holds a screen or a placeholder (#4343, #4348).
 */
export function resourceWaiting(state: Pick<ResourceState, 'data' | 'loading'>): boolean {
  return state.data === null && state.loading;
}

/** `resourceWaiting`, for a read whose saved data counts only when it belongs to `key`. */
export function resourceWaitingFor<T>(
  state: Pick<ResourceState<T>, 'data' | 'loading'>,
  belongs: (data: T) => boolean,
): boolean {
  return state.loading && (state.data === null || !belongs(state.data));
}
