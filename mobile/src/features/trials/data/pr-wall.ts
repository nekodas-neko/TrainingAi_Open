import { formatLoadKg } from '@trainingai/shared/format/units';
import { timeAgo } from '@trainingai/shared/format/time-ago';

/** The parts of a friend-feed event the wall reads (`feedSpec` in the social models). */
type FeedEventLike = {
  type: string;
  userId: string;
  displayName: string;
  avatar: string | null;
  occurredAt: string;
  payload: { exerciseName?: string; weightKg?: number; [other: string]: unknown };
};
type FeedUserLike = { displayName: string; avatar: string | null };

export type PrWallRow = {
  key: string;
  userId: string;
  name: string;
  avatar: string | null;
  exercise: string;
  /** The load the feed shows for this PR, or null when the feed sent none. */
  load: string | null;
  occurredAt: string;
  when: string;
};

const clean = (name: string) => name.trim().replace(/\s+/g, ' ');
const sameExercise = (a: string, b: string) => clean(a).toLowerCase() === clean(b).toLowerCase();

/**
 * Friends' personal records from the feed, newest first. A row shows what the feed's own PR line
 * shows: who, which exercise, the load, and when. Other events (levels, badges, sessions) are left
 * out, and so is a PR with no exercise name.
 */
export function prWallRows(
  events: readonly FeedEventLike[],
  users: Readonly<Record<string, FeedUserLike>>,
  now: Date = new Date(),
): PrWallRow[] {
  return events
    .filter((event) => event.type === 'pr' && !!event.payload.exerciseName?.trim())
    .map((event, index) => ({
      key: `${event.userId}:${event.occurredAt}:${index}`,
      userId: event.userId,
      name: users[event.userId]?.displayName ?? event.displayName,
      avatar: users[event.userId]?.avatar ?? event.avatar,
      exercise: clean(event.payload.exerciseName ?? ''),
      load: event.payload.weightKg == null ? null : formatLoadKg(event.payload.weightKg),
      occurredAt: event.occurredAt,
      when: timeAgo(event.occurredAt, now) ?? '',
    }))
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
}

/** The exercises with a PR on the wall, each once, A to Z, for the filter. */
export function wallExercises(rows: readonly PrWallRow[]): string[] {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const key = row.exercise.toLowerCase();
    if (!seen.has(key)) seen.set(key, row.exercise);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The rows for one exercise; `null` is every exercise. */
export function filterWall(rows: readonly PrWallRow[], exercise: string | null): PrWallRow[] {
  return exercise === null ? [...rows] : rows.filter((row) => sameExercise(row.exercise, exercise));
}

/**
 * Why the wall is empty, in words: nothing in the feed at all (no friends, or none active) or
 * activity without a PR. Null when there is something to show.
 */
export function wallEmpty(
  events: readonly FeedEventLike[],
  rows: readonly PrWallRow[],
): { title: string; message: string } | null {
  if (rows.length > 0) return null;
  return events.length === 0
    ? { title: 'No friends’ activity yet', message: 'Add friends and their personal records will show here.' }
    : { title: 'No personal records yet', message: 'When a friend sets a personal record it will show here.' };
}

/** Spoken after a friend's row, whose press opens their profile. */
export const OPENS_PROFILE_HINT = 'Opens their profile';

/** One row as a screen reader says it. */
export function wallRowSpoken(row: PrWallRow): string {
  return `${row.name}: new PR on ${row.exercise}${row.load ? `, ${row.load}` : ''}${row.when ? `, ${row.when}` : ''}`;
}
