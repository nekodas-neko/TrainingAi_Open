import { useTrialResource } from '../../src/features/trials/data/useTrialResource.ts';
import { friendLiftsSpec } from '../../src/features/trials/data/friend-compare.ts';
import { CREW_FRIEND_LIFTS_OPTIONS } from '../../src/features/trials/data/crew-friend-lifts-options.ts';

// The read Crew totals makes of one friend's lifts: the real Trial hook with the screen's own options constant, so
// changing the screen's options changes this probe too. `options` is overridden only by the control test.
export function CrewLiftsProbe({ userId, options = CREW_FRIEND_LIFTS_OPTIONS }: { userId: string; options?: { dropOnLeave?: boolean } }) {
  const state = useTrialResource(friendLiftsSpec(userId), 'on', options);
  return <div>{state.data ? state.data.lifts.map((l) => `${l.exerciseName} ${l.estimated1rm}`).join(',') : 'empty'}</div>;
}
