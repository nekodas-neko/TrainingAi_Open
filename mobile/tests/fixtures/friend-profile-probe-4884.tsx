import { useWorkoutResource } from '../../src/features/workouts/data/WorkoutDataProvider.tsx';
import { useDropOnLeave } from '../../src/features/workouts/data/useDropOnLeave.ts';
import { friendProfileSpec } from '../../src/features/social/data/models.ts';

// The two reads FriendProfileScreen makes of a friend's profile, without the rest of the screen.
export function FriendProfileProbe({ userId }: { userId: string }) {
  const spec = friendProfileSpec(userId);
  const state = useWorkoutResource(spec);
  useDropOnLeave(spec);
  return <div>{state.data ? `${state.data.displayName} L${state.data.level} ${state.data.trophyCase.join(',')}` : 'empty'}</div>;
}
