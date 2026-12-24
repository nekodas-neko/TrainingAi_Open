import { z } from 'zod';
import { DEFAULT_TZ, toAestDay, isCalendarDate } from '@trainingai/shared/date-utils';
import { LogExercisePayloadSchema } from '@trainingai/shared/workout/log-payload';
import { CompleteWorkoutPayloadSchema } from '@trainingai/shared/workout/complete-payload';
import { EditedAtSchema } from '@trainingai/shared/sync/edited-at';
import {
  EffortSourceSchema,
  EffortVsPlanSchema,
} from '@trainingai/shared/workout/effort-vs-plan';
import type { PendingWrite } from '../../../core/sync/pushMutation.ts';
import { noticesSchema, rejectionSchema } from '../../../core/sync/set-aside.ts';
import { PLAN_PHASES, type CatalogIdentity, type SessionPreview } from '../catalog.ts';
import { workoutFlow } from './flow.ts';
import {
  dropOpenDefaults,
  dropUnseenDefaults,
  effortPayload,
  setEffortPayload,
} from './effort.ts';
import { measuredExerciseTiming } from './timing.ts';
import { expectedRpe, initialWeight, prescribedWeight, uploadedPlannedWeights } from './targets.ts';
import {
  defaultTimers,
  defaultWorkoutPreferences,
  timerPreferencesSchema,
  type TimerPreferences,
  weightUnitsByName,
  workoutPreferencesSchema,
} from './preferences.ts';
import { warmupBudgetMin } from '@trainingai/shared/workout/duration-model';
import { NO_PROGRAM_WORKOUT_NAME } from '@trainingai/shared/workout/no-program';

const timestamp = z.number().int().min(1_600_000_000_000).max(4_100_000_000_000);
const plannedSet = z.object({
  number: z.number().int().nonnegative(),
  reps: z.number().int().nonnegative(),
  percent: z.number().nonnegative(),
  restSeconds: z.number().nonnegative(),
  useFor1rm: z.boolean().optional(),
});
const setSchema = z.object({
  id: z.uuid(),
  weight: z.string().max(20),
  reps: z.string().max(4),
  startedAt: timestamp.nullable(),
  completedAt: timestamp.nullable(),
  restAfterSec: z.number().int().min(0).max(86_400).nullable(),
  planned: plannedSet.nullable(),
  // #4059: the slot's own plan, kept once a swap has changed `planned`, so a later swap can restore it.
  slotPlanned: plannedSet.nullable().optional(),
  plannedWeight: z.number().min(0).max(500).nullable().default(null),
  rpe: z.number().int().min(5).max(10).nullable().default(null),
  rpeSource: z.enum(['expected', 'rated']).nullable().default(null),
  suggestionHandled: z.boolean().default(false),
  // #4225: the weight this set was last filled in with (from the plan, or carried from the set
  // before). A weight that differs from it was edited by hand or recorded. Absent in a workout saved
  // before this build: such a set is never carried to.
  filledWeight: z.string().max(20).nullable().optional(),
  // #5031: the unit this set's weight was shown in, kept when the lift's unit changes after a set was
  // recorded. Absent: the lift's own unit.
  shownUnit: z.enum(['kg', 'lb']).optional(),
  // #4155: how this set felt, only once the lifter has tapped an answer. The lift's last set keeps
  // its answer on the exercise (effortVsPlan). Both absent in a workout saved before this build.
  effort: EffortVsPlanSchema.optional(),
  // Where its question was on screen: a rest between sets, or the last set's card or window. A set
  // shown and never tapped uploads as left on As expected.
  effortShown: z.enum(['rest', 'card']).optional(),
});
const exerciseSchema = z.object({
  id: z.uuid(),
  logId: z.uuid(),
  name: z.string().min(1).max(200),
  // #4059: the lift this slot was planned with, set by the first swap.
  slotName: z.string().max(200).optional(),
  muscles: z.array(z.string()),
  style: z.string().nullable(),
  styleId: z.string().nullable().default(null),
  instructions: z.string().nullable(),
  exerciseType: z.enum(['weighted', 'bodyweight']),
  exerciseRole: z.enum(['primary', 'secondary', 'accessory']).nullable().default(null),
  deloaded: z.boolean(),
  lastWeights: z.array(z.number().min(-100).max(500)),
  equipment: z.array(z.string()).default([]),
  estimated1rm: z.number().nonnegative().nullable().default(null),
  // #3671. Carried from the catalog so the summary can say "New Personal Record" offline.
  allTimePr1rm: z.number().positive().nullable().default(null),
  prevFromBaseline: z.boolean().default(false),
  target80: z.number().min(-100).max(500).nullable().default(null),
  latestWeight: z.number().min(-100).max(500).nullable().default(null),
  lastSetMode: z.enum(['amrap', 'plus1']).nullable().default(null),
  mainMuscles: z.array(z.string()).default([]),
  secondaryMuscles: z.array(z.string()).default([]),
  lastReps: z.array(z.number().int().nonnegative()).default([]),
  lastDate: z.string().nullable().default(null),
  prevRepMaxReps: z.number().nonnegative().nullable().default(null),
  readyStartedAt: timestamp.nullable().default(null),
  weightUnit: z.enum(['kg', 'lb']).default('kg'),
  supersetGroup: z.number().int().nonnegative().nullable().default(null),
  relogOf: z.uuid().nullable().default(null),
  retired: z.boolean().default(false),
  /** #5057: on a retired entry, the entry whose swap set these sets aside. A re-log shares its slot's
   *  `relogOf`, so that alone does not say whose sets they were. Kept on the phone, never uploaded. */
  swappedFrom: z.uuid().optional(),
  skipped: z.boolean().default(false),
  // #3745: the answer to "how did this exercise feel?" after its last set (logging/effort.ts).
  // Null until the rest card asks; a workout saved before this build reads as never asked.
  effortVsPlan: EffortVsPlanSchema.nullable().default(null),
  effortSource: EffortSourceSchema.nullable().default(null),
  // Whether the question was on screen, on the rest card or in the window. A default nobody saw
  // is dropped when the rest card is left (dropUnseenDefaults). Kept on the phone, never uploaded.
  effortShown: z.boolean().default(false),
  // #3896 step 5: the one-shot this exercise's plan carried, echoed in its log (catalog.ts). A
  // workout saved before this build reads as carrying none.
  liftOneShotSetAt: z.string().datetime().max(40).nullable().default(null),
  sets: z.array(setSchema).min(1).max(20),
});
// The kinds of write a finished workout queues; `PENDING_ROW_KEYS` has one entry for each.
export const pendingDomain = z.enum(['workout_log', 'complete_workout']);
const reference = z.object({ exerciseId: z.uuid(), setId: z.uuid() });
const workoutSchema = z.object({
  id: z.uuid(),
  // #5102: both null for an empty workout, started with no program (`isNoProgram`).
  programId: z.uuid().nullable(),
  sessionId: z.uuid().nullable(),
  sessionName: z.string().min(1).max(200),
  timezone: z.string().min(1),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isCalendarDate),
  phase: z.string().nullable(),
  phaseDetail: z.string().nullable().default(null),
  isBaseline: z.boolean(),
  fromSavedPlan: z.boolean(),
  // #4097: the AI plan this workout was trained on (its `prescription_generated_at`), copied at Start and
  // sent with the finish. A workout saved before this build reads as having none.
  // Absent in a workout saved before this build: unknown, so the finish says nothing about it. `null` is a
  // workout started on no AI plan, which the finish says.
  planGeneratedAt: z.string().datetime().max(40).nullable().optional(),
  planPhase: z.enum(PLAN_PHASES).nullable().optional(),
  startedAt: timestamp,
  warmupEndedAt: timestamp.nullable().default(null),
  warmupGoalSeconds: z.number().int().positive().default(600),
  warmupGoalSource: z.enum(['budget', 'default', 'selected']).default('default'),
  timers: timerPreferencesSchema.default(defaultTimers),
  restAnchor: reference.extend({ startedAt: timestamp }).nullable().default(null),
  soloExerciseId: z.uuid().nullable().default(null),
  hubReturnStage: z.enum(['warmup', 'exercise', 'summary']).nullable().default(null),
  intensityMode: z.enum(['full', 'deload']).default('full'),
  wasOverride: z.boolean().default(false),
  flow: z
    .object({
      stage: z.enum(['warmup', 'exercise', 'summary', 'review']),
      exerciseId: z.uuid(),
    })
    .optional(),
  // A pause (#3266): `pausedAt` is when the current one began, `pausedMs` the total of the ones
  // already ended. Resuming moves the rest and running-set anchors forward by the pause, so every
  // clock that reads "now minus an anchor" has stood still without being told about it.
  pausedAt: timestamp.nullable().default(null),
  pausedMs: z.number().int().min(0).max(86_400_000).default(0),
  completedAt: timestamp.nullable(),
  status: z.enum(['active', 'completed', 'discarded']),
  // Empty only for an empty workout, before its first lift (checked in `checkSavedWorkout`).
  exercises: z.array(exerciseSchema),
  runningSet: reference.nullable(),
  // `lastSet`: the rest after an exercise's last set, timed on its summary (#3111). It is never
  // recorded against the set, as in the current app, where the summary opens as the set is logged.
  rest: reference
    .extend({ startedAt: timestamp, endsAt: timestamp, lastSet: z.literal(true).optional() })
    .nullable(),
  pending: z.array(
    z.object({
      id: z.uuid(),
      domain: pendingDomain,
      exerciseId: z.uuid().optional(),
      // #3638: the server's refusals of this write; set aside at MAX_MUTATION_ATTEMPTS.
      rejected: rejectionSchema.optional(),
    }),
  ),
  syncedAt: timestamp.nullable(),
  syncError: z.string().nullable(),
});
// #3671. A saved workout this build cannot read, kept as it was saved rather than failing the whole
// journal. Only one that may still hold unsent sets is kept: an uploaded or discarded one is dropped.
// Sync health lists it; Retry reads it again (after an update that understands it), Discard drops it.
const setAsideWorkoutSchema = z.object({
  id: z.string(),
  date: z.string(),
  error: z.string(),
  at: z.number(),
  // .optional(): since zod 4.4 a bare z.unknown() key is required, and one entry without it would
  // fail the whole journal read (#3815).
  record: z.unknown().optional(),
});
export type SetAsideWorkout = z.infer<typeof setAsideWorkoutSchema>;
const removedWorkoutSchema = z.object({ id: z.string(), at: z.number() });
const journalSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  workouts: z.array(workoutSchema),
  preferences: workoutPreferencesSchema.default(defaultWorkoutPreferences),
  setAside: z.array(setAsideWorkoutSchema).default([]),
  // #4745: ids of workouts the person discarded (then pruned) or deleted from history, so a kept
  // copy restored later does not bring one back. Additive: a journal saved without it opens empty.
  removed: z.array(removedWorkoutSchema).default([]),
  // #4736: Sync health notices about uploads (an older write replaced, a newer server copy kept),
  // never a value; kept until seen. Not `syncError`: nothing failed. Absent until there is one, so a
  // journal with nothing to say is saved byte for byte as before.
  notices: noticesSchema.optional(),
});
// The journal as saved, before each workout is read on its own.
const savedJournalSchema = journalSchema.extend({ workouts: z.array(z.unknown()) });

/**
 * #3671. How long a finished workout stays on the phone once every write has uploaded, and a
 * discarded one at all. The server has an uploaded workout; the phone keeps it two weeks so this
 * week's and last week's cards, the session list and the done screen still find it. A workout with
 * anything left to send is never pruned, however old.
 */
export const UPLOADED_WORKOUT_RETENTION_MS = 14 * 86_400_000;
export const DISCARDED_WORKOUT_RETENTION_MS = 86_400_000;
/** #4745. How long the id of a removed workout is remembered; a kept copy older than this is not one the person would still be waiting on. */
export const REMOVED_WORKOUT_RETENTION_MS = 60 * 86_400_000;

/** The removed list with `ids` added at `now`; entries past their retention are dropped on the way. */
export function withRemoved(
  removed: WorkoutJournal['removed'],
  ids: string[],
  now: number,
): WorkoutJournal['removed'] {
  const fresh = removed.filter((entry) => now - entry.at < REMOVED_WORKOUT_RETENTION_MS);
  const known = new Set(fresh.map((entry) => entry.id));
  return [...fresh, ...ids.filter((id) => !known.has(id)).map((id) => ({ id, at: now }))];
}
export type WorkoutRecord = z.infer<typeof workoutSchema>;
export type WorkoutExercise = z.infer<typeof exerciseSchema>;
export type WorkoutSet = z.infer<typeof setSchema>;
export type WorkoutJournal = z.infer<typeof journalSchema>;

// The saved text is not a journal at all (not JSON, or not the journal's own shape): the whole
// record, not one workout in it (#4725). A different account's journal is not this.
export function journalUnreadable(raw: string): boolean {
  try {
    return !savedJournalSchema.safeParse(JSON.parse(raw)).success;
  } catch {
    return true;
  }
}

export function emptyJournal(identity: CatalogIdentity): WorkoutJournal {
  return {
    version: 1,
    origin: identity.origin,
    userId: identity.userId,
    workouts: [],
    preferences: defaultWorkoutPreferences(),
    setAside: [],
    removed: [],
  };
}

export function readJournal(
  raw: string | null,
  identity: CatalogIdentity,
  now = Date.now(),
): WorkoutJournal {
  return openJournal(raw, identity, now).journal;
}

/**
 * The saved journal, read one workout at a time (#3671). A workout that fails to read no longer
 * fails the journal, which left Start showing "Retry loading" for good: an uploaded or discarded
 * one is dropped, and any other is set aside (`SetAsideWorkout`). Finished workouts past their
 * retention are pruned. `rewrite` says the saved copy should be replaced with `journal`.
 */
export function openJournal(
  raw: string | null,
  identity: CatalogIdentity,
  now = Date.now(),
): { journal: WorkoutJournal; rewrite: boolean } {
  if (raw === null) {
    return { journal: emptyJournal(identity), rewrite: false };
  }
  const saved = savedJournalSchema.parse(JSON.parse(raw));
  if (saved.origin !== identity.origin || saved.userId !== identity.userId) {
    throw new Error('Workout storage belongs to a different account.');
  }
  const identities = new Set<string>();
  const workouts: WorkoutRecord[] = [];
  const readAll: WorkoutRecord[] = [];
  const setAside = [...saved.setAside];
  let rewrite = false;
  const pruned: string[] = [];
  for (const value of saved.workouts) {
    const read = readSavedWorkout(value, identities, workouts.some((w) => w.status === 'active'));
    if (read.ok) {
      readAll.push(read.workout);
      if (!retained(read.workout, now)) {
        rewrite = true;
        if (read.workout.status === 'discarded') {
          pruned.push(read.workout.id);
        }
        continue;
      }
      workouts.push(read.workout);
      continue;
    }
    rewrite = true;
    if (!settled(value)) {
      setAside.push(setAsideWorkout(value, read.error, now));
    }
  }
  // Seed the durable per-lift unit map from every workout read, before the prune above can lose
  // them (#4226). Names already in the map win, so a toggle is never overwritten.
  const unitsByName = { ...weightUnitsByName(readAll), ...saved.preferences.unitsByName };
  if (Object.keys(unitsByName).length !== Object.keys(saved.preferences.unitsByName).length) {
    rewrite = true;
  }
  const removed = withRemoved(saved.removed, pruned, now);
  if (removed.length !== saved.removed.length) {
    rewrite = true;
  }
  return {
    journal: {
      ...saved,
      preferences: { ...saved.preferences, unitsByName },
      workouts,
      setAside,
      removed,
    },
    rewrite,
  };
}

/**
 * A kept journal (one an earlier open could not read) merged into the live one (#4725). The live
 * journal wins: its preferences stand and a kept value fills only what it lacks, key by key; a kept
 * workout whose id the live journal holds is not brought back over it. Every workout brought back
 * passes the checks a normal open applies (identity, one active workout); one that fails is set
 * aside with the reason a normal open gives.
 */
export function mergeKeptJournal(
  live: WorkoutJournal,
  kept: WorkoutJournal,
  now: number,
): WorkoutJournal {
  const removed = withRemoved(live.removed, kept.removed.map((entry) => entry.id), now);
  const held = new Set([
    ...live.workouts.map((workout) => workout.id),
    ...live.setAside.map((item) => item.id),
    // A workout the person discarded or deleted since is not brought back (#4745).
    ...removed.map((entry) => entry.id),
  ]);
  const identities = new Set(live.workouts.flatMap((workout) => [workout.id, ...workoutIdentities(workout)]));
  let activeSeen = live.workouts.some((workout) => workout.status === 'active');
  const workouts = [...live.workouts];
  const setAside = [...live.setAside];
  for (const value of kept.workouts) {
    if (held.has(value.id)) {
      continue;
    }
    held.add(value.id);
    const read = readSavedWorkout(value, identities, activeSeen);
    if (read.ok) {
      workouts.push(read.workout);
      identities.add(read.workout.id);
      workoutIdentities(read.workout).forEach((id) => identities.add(id));
      activeSeen = activeSeen || read.workout.status === 'active';
    } else if (!settled(value)) {
      setAside.push(setAsideWorkout(value, read.error, now));
    }
  }
  for (const item of kept.setAside) {
    if (!held.has(item.id)) {
      held.add(item.id);
      setAside.push(item);
    }
  }
  return {
    ...live,
    preferences: {
      units: { ...kept.preferences.units, ...live.preferences.units },
      unitsByName: { ...kept.preferences.unitsByName, ...live.preferences.unitsByName },
      timers: mergeTimers(live.preferences.timers, kept.preferences.timers),
    },
    workouts,
    setAside,
    removed,
  };
}

// Key by key, the live value wins. A timer setting has no "unset" state, so one still at its default
// in the live journal counts as lacking and takes the kept value. That means a person who had set a
// timer back to its default on purpose, after the unreadable open and before this merge, gets the
// kept value instead (#4745). Telling those apart needs a "set by the person" mark on each timer,
// which the journal does not keep; a timer is a convenience, and one tap puts it back.
function mergeTimers(live: TimerPreferences, kept: TimerPreferences): TimerPreferences {
  const base = defaultTimers();
  const merged = { ...live };
  for (const name of Object.keys(base) as (keyof TimerPreferences)[]) {
    if (live[name] === base[name] && kept[name] !== base[name]) {
      (merged as Record<string, unknown>)[name] = kept[name];
    }
  }
  return merged;
}

/** One set-aside workout read again: back into the journal if it now reads, else its new error. */
export function rereadSetAside(
  journal: WorkoutJournal,
  id: string,
  now: number,
): WorkoutJournal {
  const entry = journal.setAside.find((item) => item.id === id);
  if (!entry) {
    return journal;
  }
  const identities = new Set(
    journal.workouts.flatMap((workout) => [workout.id, ...workoutIdentities(workout)]),
  );
  const read = readSavedWorkout(
    entry.record,
    identities,
    journal.workouts.some((workout) => workout.status === 'active'),
  );
  return {
    ...journal,
    workouts: read.ok ? [...journal.workouts, read.workout] : journal.workouts,
    setAside: read.ok
      ? journal.setAside.filter((item) => item.id !== id)
      : journal.setAside.map((item) =>
          item.id === id ? { ...item, error: read.error, at: now } : item,
        ),
  };
}

function retained(workout: WorkoutRecord, now: number) {
  if (workout.status === 'discarded') {
    return now - workout.startedAt < DISCARDED_WORKOUT_RETENTION_MS;
  }
  return (
    workout.status !== 'completed' ||
    workout.pending.length > 0 ||
    workout.syncedAt === null ||
    now - workout.syncedAt < UPLOADED_WORKOUT_RETENTION_MS
  );
}

// Nothing of a workout that reads as uploaded or discarded is lost by dropping it, whatever else
// in it this build cannot read.
function settled(value: unknown) {
  if (!value || typeof value !== 'object') {
    return true;
  }
  const row = value as Record<string, unknown>;
  return (
    row.status === 'discarded' ||
    (row.status === 'completed' &&
      typeof row.syncedAt === 'number' &&
      Array.isArray(row.pending) &&
      row.pending.length === 0)
  );
}

function setAsideWorkout(value: unknown, error: string, now: number): SetAsideWorkout {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    id: typeof row.id === 'string' && row.id ? row.id : `unreadable-${now}`,
    date: typeof row.date === 'string' ? row.date : '',
    error,
    at: now,
    record: value,
  };
}

function workoutIdentities(workout: WorkoutRecord) {
  return workout.exercises.flatMap((exercise) => [
    exercise.logId,
    ...exercise.sets.map((set) => set.id),
  ]);
}

function readSavedWorkout(
  value: unknown,
  identities: Set<string>,
  activeSeen: boolean,
): { ok: true; workout: WorkoutRecord } | { ok: false; error: string } {
  try {
    const workout = workoutSchema.parse(value);
    if (workout.status === 'active' && activeSeen) {
      throw new Error('Multiple active workouts in storage.');
    }
    checkSavedWorkout(workout, identities);
    return { ok: true, workout };
  } catch (failure) {
    return {
      ok: false,
      error:
        failure instanceof z.ZodError
          ? 'This saved workout could not be read by this version of the app.'
          : failure instanceof Error
            ? failure.message
            : 'This saved workout could not be read.',
    };
  }
}

// One saved workout's own invariants. Its ids join `identities` only once it has passed them all.
function checkSavedWorkout(workout: WorkoutRecord, identities: Set<string>) {
  const own = [workout.id, ...workoutIdentities(workout)];
  if (new Set(own).size !== own.length || own.some((id) => identities.has(id))) {
    throw new Error('Duplicate workout log identity.');
  }
  {
    if (
      (workout.programId === null) !== (workout.sessionId === null) ||
      (!isNoProgram(workout) && !workout.exercises.length)
    ) {
      throw new Error('Missing saved workout session.');
    }
    if (
      workout.flow &&
      !workout.exercises.some((exercise) => exercise.id === workout.flow!.exerciseId)
    ) {
      throw new Error('Missing saved workout exercise.');
    }
    if (workout.status === 'completed') {
      if (workout.completedAt === null || workout.completedAt < workout.startedAt) {
        throw new Error('Invalid workout completion.');
      }
      if (
        (workout.pending.length === 0) !== (workout.syncedAt !== null) ||
        workout.runningSet ||
        workout.rest
      ) {
        throw new Error('Invalid saved upload status.');
      }
      // Only a workout with writes still to send is replayed through the upload's own rules
      // (#3671): an uploaded one has nothing left a later schema change could stop, and re-running
      // every past workout's finish on each launch was both the cost and the risk.
      if (workout.pending.length > 0) {
        workout.pending.forEach((item) => mutationFor(workout, item));
        const expected = finishWorkout(
          { ...workout, status: 'active', runningSet: null },
          workout.completedAt,
        ).pending;
        // What is left to upload keeps the finish order. It is a tail of it, unless a write was
        // set aside (#3638) and the ones after it went up: then it is any in-order subset.
        let at = 0;
        for (const item of workout.pending) {
          while (at < expected.length && expected[at].id !== item.id) {
            at++;
          }
          if (
            at === expected.length ||
            item.domain !== expected[at].domain ||
            item.exerciseId !== expected[at].exerciseId
          ) {
            throw new Error('Invalid saved upload order.');
          }
          at++;
        }
      }
    } else if (workout.pending.length || workout.completedAt !== null) {
      throw new Error('Invalid pending workout writes.');
    }
    for (const ref of [workout.runningSet, workout.rest, workout.restAnchor]) {
      if (
        ref &&
        !workout.exercises.some(
          (exercise) =>
            exercise.id === ref.exerciseId &&
            exercise.sets.some((set) => set.id === ref.setId),
        )
      ) {
        throw new Error('Missing saved workout set.');
      }
    }
  }
  own.forEach((id) => identities.add(id));
}

/**
 * #5102: whether this is an empty workout, started with no program. It has no session and no planned
 * sets, weights or reps; everything that would read a plan goes through this.
 */
export function isNoProgram(workout: Pick<WorkoutRecord, 'programId'>): boolean {
  return workout.programId === null;
}

/** #5102. A new empty workout, named "Workout", with no lifts and no warm-up. */
export function createEmptyWorkout(
  timezone: string | null,
  now: number,
  uuid: () => string,
): WorkoutRecord {
  const tz = timezone ?? DEFAULT_TZ;
  return workoutSchema.parse({
    id: uuid(),
    programId: null,
    sessionId: null,
    sessionName: NO_PROGRAM_WORKOUT_NAME,
    timezone: tz,
    date: toAestDay(new Date(now), tz),
    phase: null,
    isBaseline: false,
    fromSavedPlan: false,
    planGeneratedAt: null,
    startedAt: now,
    completedAt: null,
    status: 'active',
    exercises: [],
    runningSet: null,
    rest: null,
    pending: [],
    syncedAt: null,
    syncError: null,
  });
}

/** What an empty workout takes from the library, and what was done last with it, if anything. */
export type AddedLift = Pick<
  WorkoutExercise,
  'name' | 'muscles' | 'mainMuscles' | 'secondaryMuscles' | 'equipment' | 'instructions' | 'exerciseType'
> &
  Partial<
    Pick<WorkoutExercise, 'estimated1rm' | 'lastReps' | 'lastWeights' | 'lastDate' | 'allTimePr1rm' | 'weightUnit'>
  >;

/** The weight a lift opens on in an empty workout: nothing invented, and no added load for bodyweight. */
export const openWeight = (exerciseType: WorkoutExercise['exerciseType']) =>
  exerciseType === 'bodyweight' ? '0' : '';

/** A set nothing was planned for: the person fills it in. */
function openSet(id: string, weight: string, reps = ''): WorkoutSet {
  return setSchema.parse({
    id,
    weight,
    filledWeight: weight,
    reps,
    startedAt: null,
    completedAt: null,
    restAfterSec: null,
    planned: null,
  });
}

export function addLift(
  workout: WorkoutRecord,
  lift: AddedLift,
  uuid: () => string,
): WorkoutRecord {
  if (workout.status !== 'active' || !isNoProgram(workout)) {
    throw new Error('Lifts can only be added to an empty workout.');
  }
  const exercise = exerciseSchema.parse({
    ...lift,
    id: uuid(),
    logId: uuid(),
    style: null,
    deloaded: false,
    lastWeights: lift.lastWeights ?? [],
    sets: [openSet(uuid(), openWeight(lift.exerciseType))],
  });
  return {
    ...workout,
    exercises: [...workout.exercises, exercise],
    // The person stays on the list: without a flow, the first lift would open its own logger.
    flow: workout.flow ?? { stage: 'review', exerciseId: exercise.id },
  };
}

/** A lift can be taken off the list until it has a logged set. */
export function removeLift(workout: WorkoutRecord, exerciseId: string): WorkoutRecord {
  const exercise = workout.exercises.find((x) => x.id === exerciseId);
  if (workout.status !== 'active' || !isNoProgram(workout) || !exercise) {
    throw new Error('This lift cannot be removed.');
  }
  if (
    workout.runningSet?.exerciseId === exerciseId ||
    exercise.sets.some((set) => set.completedAt !== null)
  ) {
    throw new Error('A lift with a logged or running set cannot be removed.');
  }
  const exercises = workout.exercises.filter((x) => x.id !== exerciseId);
  return {
    ...workout,
    exercises,
    flow:
      workout.flow && workout.flow.exerciseId !== exerciseId
        ? workout.flow
        : exercises.length
          ? { stage: 'review', exerciseId: exercises[0].id }
          : undefined,
  };
}

/**
 * An empty workout has no set count, so a lift always has one open set waiting. After a set is
 * logged, the next opens on what was just done. Twenty is the most a log holds.
 */
export function withNextSet(
  workout: WorkoutRecord,
  exerciseId: string,
  uuid: () => string,
): WorkoutRecord {
  if (!isNoProgram(workout)) return workout;
  return {
    ...workout,
    exercises: workout.exercises.map((exercise) => {
      const last = exercise.sets[exercise.sets.length - 1];
      return exercise.id !== exerciseId || last.completedAt === null || exercise.sets.length >= 20
        ? exercise
        : { ...exercise, sets: [...exercise.sets, openSet(uuid(), last.weight, last.reps)] };
    }),
  };
}

export function createWorkout(
  session: SessionPreview,
  programId: string,
  timezone: string | null,
  fromSavedPlan: boolean,
  now: number,
  uuid: () => string,
): WorkoutRecord {
  if (session.prescriptionPending) {
    throw new Error(
      'The session prescription is still being prepared. Check again shortly.',
    );
  }
  const tz = timezone ?? DEFAULT_TZ;
  const parsed = workoutSchema.safeParse({
    id: uuid(),
    programId,
    sessionId: session.id,
    sessionName: session.name,
    timezone: tz,
    date: toAestDay(new Date(now), tz),
    phase: session.phase,
    phaseDetail: session.phaseDetail ?? session.phase,
    isBaseline: session.isBaseline,
    fromSavedPlan,
    planGeneratedAt: session.planGeneratedAt,
    planPhase: session.planPhase,
    startedAt: now,
    warmupEndedAt: null,
    warmupGoalSeconds:
      session.budgetMinutes && session.budgetMinutes > 0
        ? Math.max(1, warmupBudgetMin(session.budgetMinutes)) * 60
        : 600,
    warmupGoalSource:
      session.budgetMinutes && session.budgetMinutes > 0 ? 'budget' : 'default',
    flow: { stage: 'warmup', exerciseId: session.exercises[0]?.id },
    completedAt: null,
    status: 'active',
    runningSet: null,
    rest: null,
    restAnchor: null,
    pending: [],
    syncedAt: null,
    syncError: null,
    exercises: session.exercises.map((exercise) => ({
      ...exercise,
      logId: uuid(),
      sets: Array.from({ length: exercise.setCount }, (_, index) => {
        const planned = exercise.sets[index] ?? null;
        return {
          id: uuid(),
          weight: String(initialWeight(exercise, planned)),
          filledWeight: String(initialWeight(exercise, planned)),
          reps: String(
            (planned?.reps ?? 8) +
              (exercise.lastSetMode && index === exercise.setCount - 1 ? 1 : 0),
          ),
          startedAt: null,
          completedAt: null,
          restAfterSec: null,
          planned,
          plannedWeight: prescribedWeight(exercise, planned),
          rpe: expectedRpe(
            exercise.exerciseType === 'weighted' ? planned?.percent : undefined,
            planned?.reps,
          ),
          rpeSource: 'expected',
        };
      }),
    })),
  });
  if (!parsed.success) {
    throw new Error(
      'This session cannot be logged yet. Refresh its prescription and try again.',
    );
  }
  return parsed.data;
}

export function setValues(set: WorkoutSet) {
  const weight = set.weight.trim().replace(',', '.');
  const reps = set.reps.trim();
  if (!/^-?\d+(\.\d+)?$/.test(weight) || !/^\d+$/.test(reps)) {
    throw new Error('Enter a weight and whole-number repetitions for each recorded set.');
  }
  const parsed = LogExercisePayloadSchema.pick({ weights: true, reps: true }).safeParse({
    weights: [Number(weight)],
    reps: [Number(reps)],
  });
  if (!parsed.success) {
    throw new Error('Use weights from −100 to 500 kg and repetitions from 0 to 100.');
  }
  return { weight: parsed.data.weights[0], reps: parsed.data.reps[0] };
}

export function recordedSets(workout: WorkoutRecord) {
  return workout.exercises.flatMap((exercise) =>
    exercise.sets.filter((set) => set.completedAt !== null),
  );
}

function prefix<T, R>(values: T[], read: (value: T) => R | null): R[] {
  const result: R[] = [];
  for (const value of values) {
    const item = read(value);
    if (item === null) {
      break;
    }
    result.push(item);
  }
  return result;
}

// The row each kind of queued write sets, one entry per kind, never inferred (#4736). A newer write
// with the same key makes an older set-aside one obsolete, so Retry must not send the older one.
// `workout_log`: `logExerciseWithRepo` writes one exercise log by `exerciseLogId` (an edit stamp
// decides which copy wins); `complete_workout`: `completeWorkoutWithRepo` completes one session by
// `workoutSessionId`. `finishWorkout` queues each key once, so today no two live writes share one;
// the table is the guard for a queue that ever holds two. A write that names no row is its own row.
export const PENDING_ROW_KEYS: Record<
  WorkoutRecord['pending'][number]['domain'],
  (workout: WorkoutRecord, item: WorkoutRecord['pending'][number]) => string | null
> = {
  workout_log: (workout, item) => {
    const log = workout.exercises.find((exercise) => exercise.id === item.exerciseId)?.logId;
    return log ? `workout_log:${log}` : null;
  },
  complete_workout: (workout) => `complete_workout:${workout.id}`,
};
export function sharesPendingRow(
  workout: WorkoutRecord,
  older: WorkoutRecord['pending'][number],
  newer: WorkoutRecord['pending'][number],
) {
  const key = (item: WorkoutRecord['pending'][number]) =>
    PENDING_ROW_KEYS[item.domain]?.(workout, item) ?? `pending:${item.id}`;
  return key(older) === key(newer);
}

export function mutationFor(
  workout: WorkoutRecord,
  item: WorkoutRecord['pending'][number],
): PendingWrite {
  if (item.domain === 'complete_workout') {
    return {
      id: item.id,
      domain: item.domain,
      date: workout.date,
      payload: CompleteWorkoutPayloadSchema.parse({
        workoutSessionId: workout.id,
        completedAtMs: workout.completedAt,
        // #4097: which plan the workout was trained on, since the server may have replaced it meanwhile.
        // `null`: it trained no plan (the program as written, whatever was stored since). Left out when this
        // workout was saved before the build knew to say.
        ...(workout.planGeneratedAt !== undefined ? { planGeneratedAt: workout.planGeneratedAt } : {}),
        ...(workout.planGeneratedAt && workout.planPhase ? { planPhase: workout.planPhase } : {}),
        // Only a workout that was paused says so: the rest stay as they were before pause existed.
        ...(workout.pausedMs > 0 ? { pausedSec: Math.round(workout.pausedMs / 1000) } : {}),
      }),
    };
  }
  const exercise = workout.exercises.find((exercise) => exercise.id === item.exerciseId);
  if (!exercise) {
    throw new Error('Missing queued exercise.');
  }
  const sets = exercise.sets.filter((set) => set.completedAt !== null);
  const values = sets.map(setValues);
  const styles = prefix(sets, (set) => set.planned);
  const starts = prefix(sets, (set) => set.startedAt);
  const times = prefix(sets, (set) =>
    set.startedAt === null ||
    set.completedAt! < set.startedAt ||
    set.completedAt! - set.startedAt > 86_400_000
      ? null
      : Math.round((set.completedAt! - set.startedAt) / 1000),
  );
  const rests = prefix(sets, (set) => set.restAfterSec);
  const rpeValues = prefix(sets, (set) => set.rpe);
  // #4231: the plan goes up as the weight the phone showed, set by set (#5031).
  const plannedWeights = uploadedPlannedWeights(exercise, sets);
  const measured = measuredExerciseTiming(workout, exercise);
  const effort = effortPayload(exercise);
  const setEfforts = setEffortPayload(exercise, sets);
  const payload = LogExercisePayloadSchema.parse({
    ...(exercise.supersetGroup == null
      ? {
          prepTimeSec: measured.prepTimeSec ?? undefined,
          interExerciseRestSec: measured.interExerciseRestSec ?? undefined,
        }
      : {}),
    sessionName: workout.sessionName,
    // #5102: an empty workout names no session, and says so, or the server would match it by name.
    ...(isNoProgram(workout) ? { noProgram: true } : { sessionId: workout.sessionId }),
    workoutSessionId: workout.id,
    exerciseLogId: exercise.logId,
    setLogIds: sets.map((set) => set.id),
    exercise: exercise.name,
    weights: values.map((value) => value.weight),
    reps: values.map((value) => value.reps),
    sets: sets.length,
    localDate: workout.date,
    workoutStartedAt: workout.startedAt,
    ...(workout.warmupEndedAt == null ? {} : { warmupEndedAtMs: workout.warmupEndedAt }),
    setEndTimes: sets.map((set) => set.completedAt!),
    ...(starts.length ? { setStartTimes: starts } : {}),
    ...(times.length ? { setTimes: times } : {}),
    ...(rests.length ? { restTimes: rests } : {}),
    ...(rpeValues.length
      ? {
          rpeValues,
          rpeSources: sets.slice(0, rpeValues.length).map((set) => set.rpeSource),
        }
      : {}),
    ...(plannedWeights.some((weight) => weight !== null)
      ? {
          plannedWeights,
          ...(exercise.estimated1rm && exercise.estimated1rm <= 1000
            ? { prescriptionBasisKg: exercise.estimated1rm }
            : {}),
        }
      : {}),
    ...(styles.length
      ? {
          progressionStyle: styles.map((set) => ({
            pct: set.percent,
            reps: set.reps,
            restSec: set.restSeconds,
            ...(set.useFor1rm === undefined ? {} : { useFor1rm: set.useFor1rm }),
          })),
        }
      : {}),
    ...(exercise.style === null ? {} : { styleName: exercise.style }),
    // #3663: as the current app sends it. The server keeps it only when the style is this user's.
    ...(exercise.styleId === null ? {} : { styleId: exercise.styleId }),
    muscleGroups: exercise.muscles,
    exerciseDeloaded: exercise.deloaded,
    // #3896 step 5: which one-shot this plan carried; the server only compares it, never stores it.
    ...(exercise.liftOneShotSetAt ? { liftOneShotSetAt: exercise.liftOneShotSetAt } : {}),
    ...(effort ? { effort } : {}),
    ...(setEfforts ? { setEfforts } : {}),
    intensityMode: workout.intensityMode,
    wasOverride: workout.wasOverride,
    // A finished workout's sets no longer change, so finishing is its edit time (issue 2721).
    ...(EditedAtSchema.safeParse(workout.completedAt).success
      ? { editedAt: workout.completedAt! }
      : {}),
  });
  return { id: item.id, domain: item.domain, date: workout.date, payload };
}

/**
 * How long the workout has been under way: its span less the time it spent paused. Frozen while a
 * pause is open, and the figure the Total clock, the energy estimate and the saved duration read.
 */
export function activeElapsedMs(workout: WorkoutRecord, now: number): number {
  const end = workout.completedAt ?? workout.pausedAt ?? now;
  return Math.max(0, end - workout.startedAt - workout.pausedMs);
}

/** Pauses the exercises: not the warm-up or the review, which have nothing to freeze (#3266). */
export function pauseWorkout(workout: WorkoutRecord, now: number): WorkoutRecord {
  if (workout.status !== 'active') {
    throw new Error('This workout is already finished.');
  }
  if (workout.pausedAt !== null) {
    throw new Error('This workout is already paused.');
  }
  const stage = workoutFlow(workout).stage;
  if (stage === 'warmup' || stage === 'review') {
    throw new Error('A workout can be paused during its exercises.');
  }
  return { ...workout, pausedAt: Math.max(now, workout.startedAt) };
}

/**
 * Ends a pause. The rest, the running set and a waiting exercise's preparation each move forward
 * by the pause, so what had elapsed when it began is what has elapsed now.
 */
export function resumeWorkout(workout: WorkoutRecord, now: number): WorkoutRecord {
  if (workout.status !== 'active') {
    throw new Error('This workout is already finished.');
  }
  if (workout.pausedAt === null) {
    throw new Error('This workout is not paused.');
  }
  const length = Math.max(0, now - workout.pausedAt);
  const later = (at: number) => at + length;
  return {
    ...workout,
    pausedAt: null,
    pausedMs: Math.min(86_400_000, workout.pausedMs + length),
    rest: workout.rest
      ? { ...workout.rest, startedAt: later(workout.rest.startedAt), endsAt: later(workout.rest.endsAt) }
      : null,
    restAnchor: workout.restAnchor
      ? { ...workout.restAnchor, startedAt: later(workout.restAnchor.startedAt) }
      : null,
    exercises: workout.exercises.map((exercise) => {
      const waiting =
        exercise.readyStartedAt !== null &&
        !exercise.sets.some((set) => set.startedAt !== null || set.completedAt !== null);
      return {
        ...exercise,
        readyStartedAt: waiting ? later(exercise.readyStartedAt!) : exercise.readyStartedAt,
        sets: exercise.sets.map((set) =>
          set.id === workout.runningSet?.setId && set.startedAt !== null
            ? { ...set, startedAt: later(set.startedAt) }
            : set,
        ),
      };
    }),
  };
}

export function finishWorkout(workout: WorkoutRecord, now: number): WorkoutRecord {
  if (workout.status !== 'active') {
    throw new Error('This workout is already finished.');
  }
  // Finishing from a pause ends it at the finish, so the time stays out of the duration.
  if (workout.pausedAt !== null) {
    workout = resumeWorkout(workout, now);
  }
  if (workout.runningSet) {
    throw new Error('Record the running set before finishing.');
  }
  if (!recordedSets(workout).length) {
    throw new Error('Record at least one set before finishing.');
  }
  // #3745: finishing leaves the rest card, so a default nobody saw goes.
  workout = dropUnseenDefaults(workout);
  const completed: WorkoutRecord = {
    ...endRest(workout, now),
    status: 'completed',
    completedAt: Math.max(
      workout.startedAt,
      now,
      ...recordedSets(workout).map((set) => set.completedAt!),
    ),
    rest: null,
    restAnchor: null,
    pending: [
      ...workout.exercises
        .filter((exercise) => exercise.sets.some((set) => set.completedAt !== null))
        .map((exercise) => ({
          id: exercise.logId,
          domain: 'workout_log' as const,
          exerciseId: exercise.id,
        })),
      { id: workout.id, domain: 'complete_workout' },
    ],
  };
  completed.pending.forEach((item) => mutationFor(completed, item));
  return completed;
}

/**
 * The current app's age for an abandoned workout (`lib/stores/workout-store.ts`, E1-4: "Continue
 * Workout resumed a days-old session"). It drops such a workout outright, which loses nothing there
 * because each exercise uploaded when it was logged. Preview's sets are only on this phone until
 * the workout finishes, so a stale one is offered to save or discard instead (#3664).
 */
export const STALE_WORKOUT_MS = 4 * 60 * 60 * 1000;

/** The newest moment anything happened in a workout: its start, a set, a rest, a pause. */
export function lastActivityAt(workout: WorkoutRecord): number {
  const times = [
    workout.startedAt,
    workout.warmupEndedAt,
    workout.pausedAt,
    workout.rest?.startedAt,
    workout.restAnchor?.startedAt,
    ...workout.exercises.flatMap((exercise) => [
      exercise.readyStartedAt,
      ...exercise.sets.flatMap((set) => [set.startedAt, set.completedAt]),
    ]),
  ];
  return Math.max(...times.filter((at): at is number => typeof at === 'number'));
}

/**
 * An unfinished workout nobody has touched for over four hours. It is never resumed into today:
 * its sets would upload under its old date and its duration would span the gap (#3664). Measured
 * from its last activity, not its start, so a long session in progress never goes stale.
 */
export function isStaleWorkout(workout: WorkoutRecord, now: number): boolean {
  return workout.status === 'active' && now - lastActivityAt(workout) > STALE_WORKOUT_MS;
}

/**
 * The moment a workout's clocks read at `now`: a pause holds them where it began, and a stale
 * workout's stop at its last activity (#3880), so a workout left overnight doesn't count the night.
 */
export function workoutClockAt(workout: WorkoutRecord, now: number): number {
  return workout.pausedAt ?? (isStaleWorkout(workout, now) ? lastActivityAt(workout) : now);
}

/**
 * Finishes a stale workout as it stood at its last recorded set: the set in progress, the rest
 * and the pause that followed it are dropped, so neither the gap nor today lands in its duration.
 */
export function finishStaleWorkout(workout: WorkoutRecord): WorkoutRecord {
  const recorded = recordedSets(workout);
  if (!recorded.length) {
    throw new Error('This workout has no recorded sets to save. Discard it instead.');
  }
  const endedAt = Math.max(...recorded.map((set) => set.completedAt!));
  // #3745: a rest card left open was never moved on from, so its untouched answer goes too.
  const left = dropOpenDefaults(workout);
  return finishWorkout(
    {
      ...left,
      pausedAt: null,
      runningSet: null,
      rest: null,
      restAnchor: null,
      exercises: left.exercises.map((exercise) => ({
        ...exercise,
        sets: exercise.sets.map((set) =>
          set.completedAt === null ? { ...set, startedAt: null } : set,
        ),
      })),
    },
    endedAt,
  );
}

export function endRest(
  workout: WorkoutRecord,
  now: number,
  measured = true,
): WorkoutRecord {
  if (workout.rest?.lastSet) {
    return { ...workout, rest: null, restAnchor: null };
  }
  const rest = workout.rest ?? workout.restAnchor;
  if (!rest) {
    return workout;
  }
  const elapsed = Math.round((now - rest.startedAt) / 1000);
  return {
    ...workout,
    rest: null,
    restAnchor: null,
    exercises: workout.exercises.map((exercise) =>
      exercise.id !== rest.exerciseId
        ? exercise
        : {
            ...exercise,
            sets: exercise.sets.map((set) =>
              set.id !== rest.setId
                ? set
                : {
                    ...set,
                    restAfterSec:
                      measured && elapsed >= 0 && elapsed <= 86_400 ? elapsed : null,
                  },
            ),
          },
    ),
  };
}
