import { useMemo } from 'react';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { challengesSpec } from '../../trials/data/friend-challenges';
import { relationshipsSpec } from '../../trials/data/trainer-models';
import { friendsSpec } from './models';
import { waitingItems } from './waiting';

/**
 * What is waiting on this person. Read whether or not the Trials that also show these are on: a request
 * is another person waiting, and it must not sit unseen behind a switch.
 */
export function useWaiting() {
  const friends = useWorkoutResource(friendsSpec),
    relationships = useWorkoutResource(relationshipsSpec),
    challenges = useWorkoutResource(challengesSpec);
  const resources = friends.resources;
  const userId = resources?.connection.userId ?? null;
  const items = useMemo(
    () =>
      waitingItems({
        userId,
        friendships: friends.data?.friendships,
        relationships: relationships.data,
        challenges: challenges.data?.challenges,
      }),
    [userId, friends.data, relationships.data, challenges.data],
  );
  return { items, resources };
}
