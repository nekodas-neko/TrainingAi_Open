import { daysAgoText, daysBetweenDateStrs } from '@trainingai/shared/date-utils';
import { lastSetOf } from '@trainingai/shared/workout/last-set';
import type { z } from 'zod';
import { liftKey } from '../logging/preferences.ts';
import { formatSetLoad } from '../logging/targets.ts';
import { overlayHistory, type HistoryOperation } from './HistoryOutbox.ts';
import type { historySchema, lastSetsSpec, DayExercise } from './models.ts';

/** A lift's last set as the phone holds it. `weight` is kilograms; null when the copy has none. */
export type LastSet = { date: string; weight: number | null; reps: number };

type Lifted = Pick<DayExercise, 'setWeights' | 'weightKg' | 'reps' | 'exerciseLogId' | 'workoutSessionId'>;

/** A saved copy of a server view. `current` is false when its path was invalidated after it was saved. */
type Copy = { savedAt: number; current: boolean };

type Sources = {
  /** Workouts in this phone's own journal, oldest first as it is kept. */
  journal: readonly {
    id: string;
    date: string;
    status: string;
    exercises: readonly {
      logId: string;
      name: string;
      sets: readonly { weight: string; reps: string; completedAt: number | null }[];
    }[];
  }[];
  /** Saved day logs. */
  days: readonly (Copy & { date: string; exercises: readonly (Lifted & Pick<DayExercise, 'name' | 'loggedAt'>)[] })[];
  /** Saved lift histories, each newest first. */
  histories: readonly (Copy & { name: string; entries: z.infer<typeof historySchema>['entries'] })[];
  /** The active program's lifts, which carry their last session. */
  program: Copy & {
    lifts: readonly { name: string; lastDate?: string | null; lastWeights: number[]; lastReps?: number[] }[];
  };
  /**
   * The server's last set of every lift, or null when none is held. `current` is true when it was read
   * after the last change to a lift's history, so a lift it does not name has never been logged. `changes`
   * are the edits and deletes its rows may not hold: a row read after a confirmed one is the newer copy.
   */
  server?: {
    rows: z.infer<typeof lastSetsSpec.schema>['lifts'];
    current: boolean;
    changes: readonly HistoryOperation[];
  } | null;
  /** The lifts to answer for when the server's list says they were never logged. */
  names?: readonly string[];
  /** History edits and deletes, confirmed and queued, in the order made. */
  operations: readonly HistoryOperation[];
  /** True while a history change waits to upload: the copies that name no log cannot have it laid over. */
  unsent: boolean;
  /** When each lift's record was set. */
  recordTimes: ReadonlyMap<string, number>;
  /** The person's local day of an instant. */
  dayOf: (at: number) => string;
};

const dashed = (date: string) => date.slice(0, 10).replace(/\//g, '-');

/**
 * The last set of every lift the phone knows about, from one pass over what it already holds. The newest
 * day wins; between two sets of one day the later known one does, and the journal is listed first. A saved
 * copy counts only when nothing has invalidated it and it was saved after the newest thing the phone knows
 * about that lift: an older one may be missing a session, or hold one since changed.
 *
 * A lift maps to null when it has never been logged: its own history was read, is current and is empty,
 * and nothing else on the phone holds a log of it. A lift that is absent is not known either way.
 */
export function lastSets(sources: Sources): Map<string, LastSet | null> {
  const { journal, days, histories, program, operations, unsent, recordTimes, dayOf, server, names } = sources;
  const knownDay = new Map<string, string>();
  const knownAt = new Map(recordTimes);
  const know = (name: string, date: string | null | undefined, at = 0) => {
    const key = liftKey(name);
    if (date && dashed(date) > (knownDay.get(key) ?? '')) knownDay.set(key, dashed(date));
    if (at > (knownAt.get(key) ?? 0)) knownAt.set(key, at);
  };
  const laid = (lifted: Lifted, changes = operations) => overlayHistory([lifted], [...changes])[0];
  const weightsOf = (lifted: Lifted) =>
    lifted.setWeights.length ? lifted.setWeights : lifted.weightKg === null ? [] : [lifted.weightKg];

  type Found = LastSet & { at: number };
  const out = new Map<string, Found>();
  const take = (name: string, date: string | null | undefined, weights: readonly number[], reps: readonly number[], at = 0) => {
    const last = lastSetOf(weights, reps);
    if (!date || !last) return;
    const key = liftKey(name);
    const day = dashed(date);
    const held = out.get(key);
    if (held && (held.date > day || (held.date === day && !(at && held.at && at > held.at)))) return;
    out.set(key, { date: day, ...last, at });
  };

  for (let index = journal.length - 1; index >= 0; index--) {
    const workout = journal[index];
    if (workout.status !== 'completed') continue;
    for (const exercise of workout.exercises) {
      // Sets finished before the lift was skipped are uploaded, so they are its last ones.
      const done = exercise.sets.filter((set) => set.completedAt !== null);
      if (!done.length) continue;
      const lifted = laid({
        exerciseLogId: exercise.logId,
        workoutSessionId: workout.id,
        setWeights: done.map((set) => Number(set.weight) || 0),
        weightKg: null,
        reps: done.map((set) => Number(set.reps)),
      });
      if (!lifted) continue;
      const at = Math.max(...done.map((set) => set.completedAt!));
      know(exercise.name, workout.date, at);
      take(exercise.name, workout.date, lifted.setWeights, lifted.reps, at);
    }
  }

  // A workout still under way has logged its finished sets too.
  for (const workout of journal) {
    if (workout.status !== 'active') continue;
    for (const exercise of workout.exercises) {
      if (exercise.sets.some((set) => set.completedAt !== null)) know(exercise.name, workout.date);
    }
  }

  // Every date is learnt before any copy is judged: one copy can show that another is behind.
  for (const day of days) for (const exercise of day.exercises) if (laid(exercise)) know(exercise.name, day.date);
  for (const history of histories) for (const entry of history.entries) know(history.name, entry.date);
  for (const lift of program.lifts) know(lift.name, lift.lastDate);
  // The server's rows name their logs, so what the phone has changed and not sent is laid over them.
  const rows = (server?.rows ?? []).flatMap((row) => {
    const lifted = laid({
      exerciseLogId: row.exerciseLogId,
      workoutSessionId: row.workoutSessionId,
      setWeights: row.weightKg === null ? [] : [row.weightKg],
      weightKg: row.weightKg,
      reps: [row.reps],
    }, server!.changes);
    if (!lifted) return [];
    const at = Date.parse(row.loggedAt) || 0;
    const date = dayOf(at);
    know(row.name, date, at);
    return [{ name: row.name, date, at, lifted }];
  });
  const counts = (copy: Copy, name: string) => {
    const key = liftKey(name);
    return copy.current && copy.savedAt >= (knownAt.get(key) ?? 0) && dayOf(copy.savedAt) >= (knownDay.get(key) ?? '');
  };

  for (const day of days) {
    for (const exercise of day.exercises) {
      // A saved day says nothing of a later one, however lately it was saved.
      const newest = dashed(day.date) >= (knownDay.get(liftKey(exercise.name)) ?? '');
      const lifted = newest && counts(day, exercise.name) ? laid(exercise) : undefined;
      if (lifted) {
        take(exercise.name, day.date, weightsOf(lifted), lifted.reps, Date.parse(exercise.loggedAt ?? '') || 0);
      }
    }
  }
  for (const { name, date, at, lifted } of rows) {
    // A later day the phone knows of, without holding its sets, leaves this one behind.
    if (date >= (knownDay.get(liftKey(name)) ?? '')) take(name, date, weightsOf(lifted), lifted.reps, at);
  }
  if (!unsent) {
    for (const history of histories) {
      if (!counts(history, history.name)) continue;
      for (const entry of history.entries) take(history.name, entry.date, entry.weightKg, entry.reps);
    }
    for (const lift of program.lifts) {
      if (counts(program, lift.name)) take(lift.name, lift.lastDate, lift.lastWeights, lift.lastReps ?? []);
    }
  }
  const result = new Map<string, LastSet | null>(
    [...out].map(([key, { date, weight, reps }]) => [key, { date, weight, reps }]),
  );
  const dateless = new Set(
    program.lifts.filter((lift) => lift.lastReps?.length || lift.lastWeights.length).map((lift) => liftKey(lift.name)),
  );
  for (const history of histories) {
    const key = liftKey(history.name);
    if (unsent || history.entries.length || !counts(history, history.name)) continue;
    if (!knownDay.has(key) && !knownAt.has(key) && !dateless.has(key)) result.set(key, null);
  }
  // A lift the server's list does not name has never been logged, once nothing here says otherwise.
  if (server?.current && !unsent) {
    const listed = new Set(server.rows.map((row) => liftKey(row.name)));
    for (const name of names ?? []) {
      const key = liftKey(name);
      if (!result.has(key) && !listed.has(key) && !knownDay.has(key) && !knownAt.has(key) && !dateless.has(key)) {
        result.set(key, null);
      }
    }
  }
  return result;
}

/**
 * The line under a lift. `last` is null when the lift has never been logged and undefined when that is
 * not known; `recordDay` is the day of the lift's record, if the records list was read and has one. A
 * held set older than the record is not the last one, so it is not shown. Unknown is blank, which keeps
 * the row its height. A missing record says nothing: a deload or baseline set earns none.
 */
export function lastSetLine(
  last: LastSet | null | undefined,
  recordDay: string | null | undefined,
  lift: { exerciseType: 'weighted' | 'bodyweight'; weightUnit: 'kg' | 'lb' },
  today: string,
): string {
  if (!last) return last === null && !recordDay ? 'Not logged yet' : '\u00a0';
  if (recordDay && recordDay > last.date) return '\u00a0';
  if (last.weight === null && lift.exerciseType === 'weighted') return '\u00a0';
  const set = formatSetLoad(lift, { weight: String(last.weight ?? 0), reps: String(last.reps) });
  // A loaded set reads "80 kg × 8"; a bare rep count keeps its word.
  const shown = set.includes('×') ? set.replace(/ reps?$/, '') : set;
  return `Last: ${shown}, ${daysAgoText(Math.max(0, daysBetweenDateStrs(last.date, today)))}`;
}
