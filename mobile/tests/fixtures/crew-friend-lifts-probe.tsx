import { useTrialResource } from '../../src/features/trials/data/useTrialResource.ts';
import { friendLiftsSpec } from '../../src/features/trials/data/friend-compare.ts';

// The read Crew totals makes of one friend's lifts, through the real Trial hook with the screen's own options.
// `dropOnLeave` is a prop only so a test can prove it is the option that matters.
export function CrewLiftsProbe({ userId, dropOnLeave = true }: { userId: string; dropOnLeave?: boolean }) {
  const state = useTrialResource(friendLiftsSpec(userId), 'on', { dropOnLeave });
  return <div>{state.data ? state.data.lifts.map((l) => `${l.exerciseName} ${l.estimated1rm}`).join(',') : 'empty'}</div>;
}
