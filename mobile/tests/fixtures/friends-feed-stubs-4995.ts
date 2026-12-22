// #4995: what FriendsPanel imports, over the friend list's plain-DOM stand-ins. Reads are answered by route.
import { control } from './friends-row-stubs-4995.ts';
export * from './friends-row-stubs-4995.ts';

export const useWorkoutResource = (spec: { path: string }) => ({
  data: control.reads[spec.path] ?? null,
  connected: true,
  loading: false,
  refreshing: false,
  error: null,
  refresh: () => {},
});
export const useFriendReactionControls = () => ({ on: false, reactions: null, busyId: null, problem: null, toggle: async () => {} });
