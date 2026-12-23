import { z } from 'zod';
import { toAestDay } from '@trainingai/shared/date-utils';
import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { achievementGroups } from '../../rewards/data/view';
import { friendProfileSpec } from '../../social/data/models';
import type { Friendship } from '../../social/data/models';

/** The friend's profile under an entry of its own: the Trial's copy is dropped on leaving, the profile's is not touched. */
export const compareProfileSpec = (id: string) => ({ ...friendProfileSpec(id), partition: 'compare-friend' });

/**
 * `GET /api/friends/[id]/lifts`: a friend's best estimated one-rep max per exercise and its date, and
 * nothing else. Never saved on the phone (`cache` is off): it is read for the screen and held in memory,
 * and a friend who has been removed answers 404, which clears it from view.
 */
export const friendLiftsSpec = (id: string) => ({
  path: `/api/friends/${z.uuid().parse(id)}/lifts`,
  ttl: 60000,
  cache: () => false,
  schema: z.object({
    lifts: z.array(
      z.object({
        /** The shared exercise library id; null for the friend's own exercise, and absent from an older server. */
        exerciseId: z.string().nullish(),
        exerciseName: z.string(),
        estimated1rm: z.number().finite(),
        achievedAt: z.string(),
      }),
    ),
  }),
});

export type LiftRecord = { exerciseId?: string | null; exerciseName: string; estimated1rm: number; achievedAt: string };

const clean = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export type LiftPair = {
  key: string;
  exercise: string;
  mineKg: number;
  mineDay: string;
  theirKg: number;
  theirDay: string;
};

const dayOf = (iso: string, timezone: string | null | undefined) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : toAestDay(at, timezone ?? undefined);
};

/**
 * The exercises you both have a best estimate for, A to Z, each person's stored estimate and its day.
 * The estimate is the app's own record on both sides, never recomputed; an estimate that is not a usable
 * figure is left out, and an exercise only one of you logs is not a row.
 */
export function liftPairs(
  mine: readonly LiftRecord[],
  theirs: readonly LiftRecord[],
  timezone: string | null | undefined,
): LiftPair[] {
  const own = new Map<string, LiftRecord>();
  for (const record of mine) {
    if (!isEstimatedOneRm(record.estimated1rm)) continue;
    const held = own.get(clean(record.exerciseName));
    if (!held || record.estimated1rm > held.estimated1rm) own.set(clean(record.exerciseName), record);
  }
  const friend = new Map<string, LiftRecord>();
  for (const record of theirs) {
    if (!isEstimatedOneRm(record.estimated1rm)) continue;
    const held = friend.get(clean(record.exerciseName));
    if (!held || record.estimated1rm > held.estimated1rm) friend.set(clean(record.exerciseName), record);
  }
  const rows: LiftPair[] = [];
  for (const [key, theirRecord] of friend) {
    const mineRecord = own.get(key);
    if (!mineRecord || !key) continue;
    rows.push({
      key,
      exercise: theirRecord.exerciseName.trim().replace(/\s+/g, ' '),
      mineKg: mineRecord.estimated1rm,
      mineDay: dayOf(mineRecord.achievedAt, timezone),
      theirKg: theirRecord.estimated1rm,
      theirDay: dayOf(theirRecord.achievedAt, timezone),
    });
  }
  return rows.sort((a, b) => a.exercise.localeCompare(b.exercise));
}

type AchievementLike = { id: string; name: string; category: string; unlocked: boolean };

export type CollectionSide = { both: string[]; onlyMine: string[]; onlyTheirs: string[] };
export type CollectionCompare = {
  groups: ({ category: string } & CollectionSide)[];
  trophies: CollectionSide;
};

const byName = (a: string, b: string) => a.localeCompare(b);

function split(mineIds: ReadonlySet<string>, theirIds: ReadonlySet<string>, names: ReadonlyMap<string, string>): CollectionSide {
  const label = (id: string) => names.get(id) ?? id;
  const ids = [...new Set([...mineIds, ...theirIds])];
  return {
    both: ids.filter((id) => mineIds.has(id) && theirIds.has(id)).map(label).sort(byName),
    onlyMine: ids.filter((id) => mineIds.has(id) && !theirIds.has(id)).map(label).sort(byName),
    onlyTheirs: ids.filter((id) => !mineIds.has(id) && theirIds.has(id)).map(label).sort(byName),
  };
}

/**
 * Your Collection beside a friend's, from the achievements each side's own list already holds: per
 * category, what you both have unlocked, what only you have and what only they have; then the same for
 * the trophy case. Categories the app does not list are left out, as the Collection screen leaves them.
 */
export function collectionCompare(
  mine: readonly AchievementLike[],
  theirs: readonly AchievementLike[],
  myTrophies: readonly string[],
  theirTrophies: readonly string[],
): CollectionCompare {
  const names = new Map<string, string>();
  for (const row of [...theirs, ...mine]) names.set(row.id, row.name);
  const unlocked = (rows: readonly AchievementLike[]) => new Set(rows.filter((row) => row.unlocked).map((row) => row.id));
  const mineIds = unlocked(mine);
  const theirIds = unlocked(theirs);
  const categoryOf = new Map<string, string>();
  for (const row of [...theirs, ...mine]) categoryOf.set(row.id, row.category);
  const groups = achievementGroups(
    [...categoryOf].map(([id, category]) => ({ id, category }) as Parameters<typeof achievementGroups>[0][number]),
  )
    .map((group) => {
      const ids = new Set(group.items.map((item) => item.id));
      const within = (set: ReadonlySet<string>) => new Set([...set].filter((id) => ids.has(id)));
      return { category: group.category, ...split(within(mineIds), within(theirIds), names) };
    })
    .filter((group) => group.both.length + group.onlyMine.length + group.onlyTheirs.length > 0);
  const shown = (ids: readonly string[], owned: ReadonlySet<string>) => new Set(ids.filter((id) => owned.has(id)));
  return { groups, trophies: split(shown(myTrophies, mineIds), shown(theirTrophies, theirIds), names) };
}

/** Accepted friends A to Z, each once: the people a comparison trial can open. */
export function acceptedFriends(rows: readonly Friendship[] | undefined) {
  const seen = new Set<string>();
  return (rows ?? [])
    .filter((row) => row.status === 'accepted')
    .map((row) => ({
      id: row.otherUser.id,
      name: row.otherUser.displayName ?? row.otherUser.name ?? 'Friend',
      avatar: row.otherUser.avatar,
    }))
    .filter((friend) => (seen.has(friend.id) ? false : (seen.add(friend.id), true)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Shown on a friend's profile when a read for a comparison failed, in place of a section that would vanish. */
export const COMPARE_FAILED = 'Couldn’t load the comparison.';
