import { z } from 'zod';
import { isEstimatedOneRm } from '@trainingai/shared/1rm';
import { oneRmTextIn } from '../../workouts/logging/preferences.ts';

/**
 * Friends' numbers for tonight's lifts (#4829). For the next planned session, one line per exercise: your best
 * estimated one-rep max and each accepted friend's on the same exercise, read the way Lift compare reads it
 * (`GET /api/friends/[id]/lifts`, one friend at a time, held in memory only).
 *
 * Identity is the shared exercise library id and nothing else (#4831): your records and a friend's lifts both
 * carry it, and a planned exercise is resolved to it through the library list, whose names are unique. A friend
 * lift whose id is null (their own exercise, or an older server) is never matched, and two exercises that share
 * a name but not an id are two exercises. Nothing is sent, and no other person's id is shown.
 */

/**
 * The next planned session, from the same answer the Home card and the meal reminders read. It shares their
 * entry, so it sets no `cache` of its own: the first spec to open an entry decides, and the app's own copy
 * must be kept the way the app keeps it whichever screen opens first (#4834).
 */
export const tonightSessionSpec = {
  path: '/api/next-session',
  ttl: 300_000,
  schema: z
    .object({
      isRestDay: z.boolean(),
      session: z
        .object({
          name: z.string().optional(),
          exercises: z.array(z.object({ exerciseName: z.string() }).passthrough()).optional(),
        })
        .passthrough()
        .nullish(),
    })
    .passthrough(),
};
export type TonightSession = z.infer<typeof tonightSessionSpec.schema>;

type Library = readonly { id: string; name: string; mergedInto?: string | null; exerciseType?: string | null }[];
type OwnRecord = { exerciseId?: string | null; estimated1rm: number };
export type FriendFigures = { friendId: string; name: string; lifts: readonly OwnRecord[] };

const clean = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The library id of a planned exercise: the one live library entry that carries its name. Library names are
 * unique; if none or more than one matches, the exercise has no id and is left out rather than guessed.
 */
export function plannedExerciseId(name: string, library: Library): string | null {
  return plannedLibraryEntry(name, library)?.id ?? null;
}

function plannedLibraryEntry(name: string, library: Library) {
  const key = clean(name);
  if (!key) return null;
  const found = library.filter((entry) => !entry.mergedInto && clean(entry.name) === key);
  return found.length === 1 ? found[0] : null;
}

/** The best usable estimate among records that carry exactly this id. */
export function bestForId(records: readonly OwnRecord[], id: string): number | null {
  let best: number | null = null;
  for (const record of records) {
    if (!record.exerciseId || record.exerciseId !== id || !isEstimatedOneRm(record.estimated1rm)) continue;
    if (best === null || record.estimated1rm > best) best = record.estimated1rm;
  }
  return best;
}

export type TonightRow = {
  exercise: string;
  /** The library entry's type: a bodyweight lift reads as a rep max, not kilograms (#4838). */
  exerciseType: string | null;
  mineKg: number | null;
  friends: { name: string; kg: number }[];
};

/**
 * One row per planned exercise in plan order, once each. A friend with no record on it is left out, and an
 * exercise nobody has a figure for is not a row.
 */
export function tonightRows(
  planned: readonly string[],
  library: Library,
  mine: readonly OwnRecord[],
  friends: readonly FriendFigures[],
): TonightRow[] {
  const rows: TonightRow[] = [];
  const seen = new Set<string>();
  for (const exercise of planned) {
    const entry = plannedLibraryEntry(exercise, library);
    const id = entry?.id;
    if (!entry || !id || seen.has(id)) continue;
    seen.add(id);
    const mineKg = bestForId(mine, id);
    const theirs = friends
      .map((friend) => ({ name: friend.name, kg: bestForId(friend.lifts, id) }))
      .filter((entry): entry is { name: string; kg: number } => entry.kg !== null);
    if (mineKg === null && theirs.length === 0) continue;
    rows.push({ exercise: exercise.trim().replace(/\s+/g, ' '), exerciseType: entry.exerciseType ?? null, mineKg, friends: theirs });
  }
  return rows;
}

/**
 * "Squat: you 142 kg. Sam 160 kg, Priya 105 kg." The same text is what TalkBack reads. Each figure reads as
 * `displayOneRm` shows it everywhere else: a bodyweight lift is a rep max ("12 RM"), a weighted one in the unit
 * the lift is logged in.
 */
export function tonightLine(row: TonightRow, unit: 'kg' | 'lb'): string {
  const figure = (kg: number) => oneRmTextIn(kg, row.exerciseType, unit) ?? '';
  const you = row.mineKg === null ? 'you no record' : `you ${figure(row.mineKg)}`;
  const them = row.friends.map((friend) => `${friend.name} ${figure(friend.kg)}`).join(', ');
  return `${row.exercise}: ${you}.${them ? ` ${them}.` : ''}`;
}

export const NO_SESSION_LINE = 'There is no planned session to show figures for.';
export const NO_FRIENDS_LINE = 'You have no accepted friends yet, so only your own figures are shown.';
export const NO_FIGURES_LINE = 'None of tonight’s exercises has a record for you or a friend yet.';
export const TONIGHT_NOTE =
  'Each figure is a best estimated one-rep max from your records and from what a friend’s profile already shares, matched on the exercise itself, not its name. A friend who has no record on an exercise is left out. Nothing is sent, and nothing in your plan or scores changes.';
