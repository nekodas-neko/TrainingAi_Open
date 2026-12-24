import { liftPairs, type LiftRecord } from './friend-compare.ts';
import { liftType, type TonightRow } from './tonight-lifts.ts';

export type CompareLift = {
  key: string;
  exercise: string;
  /** On your next planned session. */
  next: boolean;
  /** The library entry's type; null when the library has no one lift of that name. */
  exerciseType: string | null;
  mineKg: number | null;
  mineDay: string;
  theirKg: number | null;
  theirDay: string;
};

const clean = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * One friend's lifts beside yours (#4612): the next session's exercises first, in plan order and matched on the
 * exercise's library id as `tonightRows` matches them (on the name when the friend's lift has no id), then every other exercise you both log, A to Z. A day is
 * shown only beside the figure it belongs to.
 */
export function compareLifts(
  marked: readonly TonightRow[],
  mine: readonly LiftRecord[],
  theirs: readonly LiftRecord[],
  timezone: string | null | undefined,
  library: Parameters<typeof liftType>[1],
): CompareLift[] {
  const pairs = liftPairs(mine, theirs, timezone);
  const byKey = new Map(pairs.map((pair) => [pair.key, pair]));
  // A lift with no library id (one added by hand) can only be matched on its name, on either side.
  const byName = new Map(liftPairs(mine, theirs.filter((record) => !record.exerciseId), timezone).map((pair) => [pair.key, pair]));
  const byMyName = new Map(liftPairs(mine.filter((record) => !record.exerciseId), theirs, timezone).map((pair) => [pair.key, pair]));
  const first: CompareLift[] = marked.map((row) => {
    const pair = byKey.get(clean(row.exercise));
    const byId = row.friends[0]?.kg ?? null;
    const named = byId === null ? byName.get(clean(row.exercise)) : undefined;
    const theirKg = byId ?? named?.theirKg ?? null;
    const mineNamed = row.mineKg === null ? byMyName.get(clean(row.exercise)) : undefined;
    return {
      key: `next-${clean(row.exercise)}`,
      exercise: row.exercise,
      next: true,
      exerciseType: row.exerciseType,
      mineKg: row.mineKg ?? mineNamed?.mineKg ?? null,
      mineDay: mineNamed?.mineDay ?? (pair && pair.mineKg === row.mineKg ? pair.mineDay : ''),
      theirKg,
      theirDay: named?.theirDay ?? (pair && pair.theirKg === theirKg ? pair.theirDay : ''),
    };
  });
  const taken = new Set(marked.map((row) => clean(row.exercise)));
  const rest: CompareLift[] = pairs
    .filter((pair) => !taken.has(pair.key))
    .map((pair) => ({ ...pair, key: `other-${pair.key}`, next: false, exerciseType: liftType(pair.exercise, library) }));
  return [...first, ...rest];
}
