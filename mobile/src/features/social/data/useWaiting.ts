import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { challengesSpec } from '../../trials/data/friend-challenges';
import { relationshipsSpec } from '../../trials/data/trainer-models';
import { friendsSpec } from './models';
import { waitingItems } from './waiting';
import { programLinksSpec } from './program-links';

/**
 * What is waiting on this person. Read whether or not the Trials that also show these are on: a request
 * is another person waiting, and it must not sit unseen behind a switch.
 */
export function useWaiting(open: boolean) {
  const friends = useWorkoutResource(friendsSpec),
    relationships = useWorkoutResource(relationshipsSpec),
    challenges = useWorkoutResource(challengesSpec),
    links = useWorkoutResource(programLinksSpec);
  const resources = friends.resources;
  const userId = resources?.connection.userId ?? null;
  const items = useMemo(
    () =>
      waitingItems({
        userId,
        friendships: friends.data?.friendships,
        relationships: relationships.data,
        challenges: challenges.data?.challenges,
        programLinks: links.data,
      }),
    [userId, friends.data, relationships.data, challenges.data, links.data],
  );
  // Opening the Friends view reads them again when they have gone stale; a pull reads them now.
  const read = useCallback(
    async (manual: boolean) => {
      await Promise.all([
        resources?.load(friendsSpec, manual),
        resources?.load(relationshipsSpec, manual),
        resources?.load(challengesSpec, manual),
        resources?.load(programLinksSpec, manual),
      ]);
    },
    [resources],
  );
  useEffect(() => {
    if (open) void read(false);
  }, [open, read]);
  const [pulling, setPulling] = useState(false);
  const pull = useCallback(() => {
    setPulling(true);
    void read(true).finally(() => setPulling(false));
  }, [read]);
  const error = friends.error ?? relationships.error ?? challenges.error ?? links.error;
  return { items, resources, error, pull, pulling };
}
