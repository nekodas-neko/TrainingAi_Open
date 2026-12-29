import { z } from 'zod';
import { isMarked } from '../../../core/sync/marked-answer.ts';
import { ProgramWriteSchema } from '@trainingai/shared/validation/program-write';
import { normalizeMuscle } from '@trainingai/shared/muscles';
import {
  DAY_LOG_TTL,
  EXERCISE_HISTORY_TTL,
  EXERCISE_HR_TREND_TTL,
  NEXT_SESSION_PRESCRIPTION_TTL,
  TRAINING_STRESS_TTL,
  TTL_LONG,
  TTL_MEDIUM,
  WORKOUT_ENERGY_TTL,
  WORKOUT_RECAP_TTL,
  WORKOUT_TIMING_TTL,
} from '@trainingai/shared/cache-ttl';
import type { ResourceSpec } from './WorkoutResources';

const finite = z.number().finite();
const text = z.string();
const assignment = z.object({
  muscle: text.transform(normalizeMuscle),
  role: z.enum(['main', 'secondary']),
});
export const LibraryExerciseSchema = z
  .object({
    id: text,
    name: text,
    muscles: z.array(assignment).default([]),
    equipment: z.array(text).default([]),
    instructions: text.nullish(),
    exerciseType: z.enum(['weighted', 'bodyweight']).default('weighted'),
    mergedInto: text.nullish().transform((value) => value ?? undefined),
  })
  .passthrough();
export type LibraryExercise = z.infer<typeof LibraryExerciseSchema>;
export const librarySpec = {
  path: '/api/exercise-library',
  schema: z.object({ exercises: z.array(LibraryExerciseSchema) }),
  ttl: TTL_LONG * 1000,
};
export const programSpec = {
  path: '/api/workout-templates',
  schema: z.object({
    programs: z.array(
      ProgramWriteSchema.extend({
        id: text,
        userId: text,
        sessions: ProgramWriteSchema.shape.sessions.unwrap(),
      }),
    ),
  }),
  ttl: TTL_LONG * 1000,
};
/** Where the active program stands, as the server counts it; the More screen and the Deload preview Trial both read this. */
export const programWeekSpec = {
  path: '/api/program-week',
  ttl: 1800000,
  schema: z
    .object({
      mode: z.enum(['cycle', 'tenure']).nullable(),
      weeksRunning: z.number().optional(),
      cycleCurrent: z.number().optional(),
      cycleTotal: z.number().optional(),
      phaseName: z.string().nullable().optional(),
      blockComplete: z.boolean().optional(),
      /** Sessions counted in the current program (cycle mode); an older server leaves it out. */
      sessionsCount: z.number().optional(),
      /** How many of those sessions make a cycle; an older server leaves it out. */
      sessionsPerCycle: z.number().optional(),
      /** Present only while a new block can be started (#5196); an older server leaves it out. */
      newBlock: z
        .object({ programId: z.string(), anchor: z.string().nullable(), phaseName: z.string() })
        .optional(),
      programName: z.string().nullable(),
    })
    .nullable(),
};
export type ProgramWeek = z.infer<typeof programWeekSpec.schema>;
export type SavedProgram = z.infer<typeof programSpec.schema>['programs'][number];
export const stylesSpec = {
  path: '/api/progression-styles',
  schema: z.object({
    styles: z.array(
      z
        .object({
          id: text,
          name: text,
          sets: z.array(
            z
              .object({
                id: text.optional(),
                setNumber: finite,
                pct: finite,
                reps: finite,
                restSec: finite,
                useFor1rm: z.boolean().default(true),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
  }),
  ttl: TTL_LONG * 1000,
};
export type SavedStyle = z.infer<typeof stylesSpec.schema>['styles'][number];
export const phaseSetsSpec = {
  path: '/api/phase-sets',
  schema: z.object({
    phaseSets: z.array(
      z
        .object({
          id: text,
          name: text,
          isDefault: z.boolean().default(false),
          ownerProgramId: text.nullish(),
          phases: z.array(
            z
              .object({
                id: text.optional(),
                name: text,
                position: finite,
                durationCycles: finite,
                phaseType: z.enum([
                  'normal',
                  'peak',
                  'deload',
                  'accessory',
                  'testing',
                  'baseline',
                ]),
                primaryStyleId: text.nullish(),
                secondaryStyleId: text.nullish(),
                primaryStyleName: text.nullish(),
              })
              .passthrough(),
          ),
        })
        .passthrough(),
    ),
  }),
  ttl: TTL_LONG * 1000,
};
export type SavedPhaseSet = z.infer<typeof phaseSetsSpec.schema>['phaseSets'][number];
export const injurySpec = {
  path: '/api/injuries',
  schema: z.array(
    z.object({
      id: text,
      userId: text,
      muscleName: text,
      severity: z.enum(['mild', 'moderate', 'severe']),
      notes: text.nullable(),
      startedDate: text,
      resolvedDate: text.nullable(),
      createdAt: text,
      updatedAt: text,
    }),
  ),
  ttl: TTL_MEDIUM * 1000,
};
export const historySchema = z.object({
  exerciseType: z.enum(['weighted', 'bodyweight']),
  entries: z.array(
    z.object({
      date: text,
      sessionName: text,
      sets: finite,
      weightKg: z.array(finite),
      reps: z.array(finite),
      // Absent from an older server or saved copy (#5066).
      plannedReps: z.array(finite.nullable()).optional(),
      estimated1rm: finite.nullable(),
      volume: finite.nullable(),
      isDeload: z.boolean(),
      /** #5102: from an empty workout. Absent from an older server or saved copy. */
      noProgram: z.boolean().optional(),
      rpeDelta: finite.nullable(),
    }),
  ),
});
export const exerciseHistorySpec = (name: string) => ({
  path: '/api/exercise-history',
  query: { name },
  schema: historySchema,
  ttl: EXERCISE_HISTORY_TTL * 1000,
});
const bpm = finite.nullish().transform((value) => value ?? null);
// The current app's Heart & Recovery card reads this same route (#3726). Only the fields the card
// draws are named; the server's per-session rollup carries more.
export const exerciseHrTrendSpec = (name: string) => ({
  path: '/api/workout/exercise-hr-trend',
  query: { exerciseName: name },
  schema: z.object({
    sessions: z
      .array(
        z.object({
          avgPeakBpm: bpm,
          avgDrop30: bpm,
          avgDrop60: bpm,
          avgDrop90: bpm,
          avgDrop120: bpm,
          avgPctHrrAtRestEnd: bpm,
        }),
      )
      .default([]),
    byIntensity: z
      .array(z.object({ label: text, n: finite, avgPeakBpm: bpm, avgDrop60: bpm }))
      .default([]),
    coveredSets: finite.default(0),
  }),
  ttl: EXERCISE_HR_TREND_TTL * 1000,
});
export type ExerciseHrTrend = z.infer<ReturnType<typeof exerciseHrTrendSpec>['schema']>;
export const mediaSpec = (name: string) => ({
  path: '/api/exercise-gif',
  query: { name },
  schema: z.object({ gifUrl: text.nullable(), imageUrl: text.nullable() }),
  ttl: TTL_LONG * 1000,
});
export const strengthSpec = {
  path: '/api/strength-trend',
  schema: z.object({
    exercises: z.array(
      z.object({
        name: text,
        exerciseType: z.enum(['weighted', 'bodyweight']),
        history: z.array(z.object({ date: text, rm: finite })),
        currentRm: finite,
        peakRm: finite,
        startRm: finite.nullable(),
        gainPct: finite.nullable(),
      }),
    ),
  }),
  ttl: TTL_MEDIUM * 1000,
};
/** The last set of every lift (#5035). Under `/api/exercise-history`, so whatever retires a history retires it. */
export const lastSetsSpec = {
  path: '/api/exercise-history/last-sets',
  schema: z.object({
    lifts: z.array(
      z.object({
        name: text,
        loggedAt: text,
        weightKg: finite.nullable(),
        reps: finite,
        exerciseLogId: text,
        workoutSessionId: text,
      }),
    ),
  }),
  ttl: TTL_LONG * 1000,
};
export const recordsSpec = {
  path: '/api/personal-records',
  schema: z.object({
    records: z.array(
      // `exerciseId` is optional so an answer from a server older than this field still parses; it is
      // the identity of the exercise, and the name is only its label.
      z.object({ exerciseId: text.nullish(), exerciseName: text, estimated1rm: finite, achievedAt: text }),
    ),
  }),
  ttl: TTL_LONG * 1000,
};
export const weeklySpec = {
  path: '/api/weekly-stats',
  schema: z.object({
    days: z.array(
      z.object({
        dateKey: text,
        label: text,
        sessions: z.array(text),
        volume: finite,
        deloadVolume: finite,
        isDeload: z.boolean(),
        isTesting: z.boolean(),
      }),
    ),
    totalSessions: finite,
    totalSets: finite,
    totalVolumeKg: finite,
    avgIntensityPct: finite.nullable(),
    avgDurationMin: finite.nullable(),
  }),
  ttl: TTL_MEDIUM * 1000,
};
export const calendarSpec = (year: number, month: number) => ({
  path: '/api/calendar-data',
  query: { year: String(year), month: String(month) },
  schema: z.object({
    trainedDays: z.record(text, z.array(text)),
    // #4610: completed workouts by the day they finished, what the Training calendar dots. Optional:
    // a view saved before it, or a server without it, has none.
    completedDays: z.record(text, z.array(text)).optional(),
    // #5150: the names in the two lists above that only empty workouts gave that day.
    emptyOnlyDays: z.record(text, z.array(text)).optional(),
    emptyOnlyCompletedDays: z.record(text, z.array(text)).optional(),
    activityDays: z.record(text, z.array(text)),
  }),
  ttl: TTL_MEDIUM * 1000,
});
// The streak walks STREAK_LOOKBACK_DAYS back; two calendar months cannot feed it, and a shorter
// feed makes the count describe the window edge (BF-176). Same route the web Home reads.
export const streakDataSpec = {
  path: '/api/streak-data',
  schema: z.object({
    trainedDays: z.record(text, z.array(text)),
    emptyOnlyDays: z.record(text, z.array(text)).optional(),
  }),
  ttl: TTL_LONG * 1000,
};
export const dayExerciseSchema = z.object({
  name: text,
  sessionName: text,
  exerciseType: text.nullable(),
  weightKg: finite.nullable(),
  setWeights: z.array(finite),
  sets: finite.nullable(),
  reps: z.array(finite),
  /** The stored exercise volume; absent from a day log cached before it existed (#4255). */
  volume: finite.nullable().optional(),
  timeToCompleteSet: finite.nullable(),
  loggedAt: text.nullable(),
  exerciseLogId: text,
  workoutSessionId: text,
});
export type DayExercise = z.infer<typeof dayExerciseSchema>;
export const daySpec = (date: string) => ({
  path: '/api/day-log',
  query: { date },
  // A lost read is named (#4547): such an answer never replaces a good copy of this day held for
  // under half an hour. The log lists what the person did, so their own write ends the hold.
  degraded: isMarked,
  writeEndsHold: true,
  schema: z
    .object({
      degraded: z.array(z.string()).optional(),
      date: text,
      exercises: z.array(dayExerciseSchema),
      workoutDurationsById: z
        .record(text, z.object({ start: text, end: text, minutes: finite }).nullable())
        .optional(),
    })
    .passthrough(),
  ttl: DAY_LOG_TTL * 1000,
});
/**
 * The day's workout sessions as instants, from the endpoint the current app's Heart rate card reads
 * (`workout-sessions-day:` at TTL_MEDIUM). The day log's `workoutDurationsById` carries display
 * strings ("7:51 am"), which cannot be placed on a chart (#2903).
 */
export const daySessionsSpec = (date: string) => ({
  path: '/api/workout-sessions/day',
  query: { date },
  schema: z
    .object({
      sessions: z
        .array(
          z
            .object({ sessionName: text, startedAt: text, completedAt: text.nullable() })
            .passthrough(),
        )
        .default([]),
    })
    .passthrough(),
  ttl: TTL_MEDIUM * 1000,
});
export const recapSpec = (id: string) => ({
  path: `/api/workout-sessions/${id}/recap`,
  schema: z.object({ recap: text.optional(), degraded: z.boolean().optional() }),
  ttl: WORKOUT_RECAP_TTL * 1000,
  cache: (data: { degraded?: boolean }) => !data.degraded,
});
const timingValues = {
  setupActualSec: finite.nullable(),
  setupExpectedSec: finite,
  workActualSec: finite.nullable(),
  workExpectedSec: finite,
  restActualSec: finite.nullable(),
  restExpectedSec: finite,
};
export const timingSpec = (id: string) => ({
  path: `/api/workout-sessions/${id}/timing`,
  schema: z.object({
    hasData: z.boolean(),
    exercises: z.array(z.object({ name: text, ...timingValues })),
    totals: z.object(timingValues),
    sources: z.object({ setup: text, work: text, rest: text }),
  }),
  ttl: WORKOUT_TIMING_TTL * 1000,
});
export const workoutHrSpec = (id: string) => ({
  path: '/api/oura/hr-data',
  query: { sessionId: id },
  schema: z.object({
    ready: z.boolean(),
    hasData: z.boolean().optional(),
    startedAt: text.optional(),
    workoutHrvMs: finite.nullable().optional(),
    summary: z
      .object({
        avgBpm: finite.nullable(),
        peakBpm: finite.nullable(),
        hrr1Best: finite.nullable(),
        readingsCount: finite,
        source: text.nullable(),
        fromSnapshot: z.boolean(),
      })
      .nullable()
      .optional(),
    hrDense: z.boolean().nullable().optional(),
    readings: z.array(z.object({ timestamp: text, bpm: finite })).default([]),
    setStats: z
      .array(
        z.object({
          exerciseName: text,
          setNumber: finite,
          loggedAt: text.nullable(),
          setStartMs: finite.nullable(),
          setEndMs: finite.nullable(),
          hrMeasured: z.boolean().optional(),
          peakBpm: finite.nullable(),
          bpmAtLog: finite.nullable().optional(),
          hrr1: finite.nullable(),
          adequate: z.boolean().nullable(),
        }),
      )
      .default([]),
  }),
  ttl: 30_000,
});
export const nextPrescriptionSpec = {
  path: '/api/next-session/prescription',
  // A lost typed-starting-weight read is named (#4547): such an answer never replaces a good copy of
  // this suggestion held for under half an hour. Only the saved suggestion for a session not yet
  // started; a workout in progress is read and written by the journal, not by this view.
  degraded: isMarked,
  // The key has no date: a copy from yesterday is not held today.
  holdWithinDay: true,
  // It lists what the person is about to do: their own write ends the hold.
  writeEndsHold: true,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    isRestDay: z.boolean(),
    sessionName: text.optional(),
    source: z.enum(['driving', 'static', 'pending']).optional(),
    prescriptionSource: z.enum(['model', 'rules']).optional(),
    exercises: z
      .array(
        z.object({
          name: text,
          // #3896 step 7: absent from a server before it; the lift's "…" then does not show.
          sessionExerciseId: z.uuid().optional().catch(undefined),
          exerciseType: z.enum(['weighted', 'bodyweight']),
          sets: z.array(
            z.object({ weightKg: finite.nullable(), reps: finite, restSec: finite }),
          ),
        }),
      )
      .optional(),
  }),
  ttl: NEXT_SESSION_PRESCRIPTION_TTL * 1000,
};
export const energySpec = (id: string, durationMinutes: number, activityId: number) => ({
  path: `/api/workout-sessions/${id}/energy`,
  query: { durationMin: String(durationMinutes), activityId: String(activityId) },
  schema: z.object({
    kcal: finite.nonnegative().nullable(),
    intensity: z.enum(['easy', 'moderate', 'hard']).optional(),
    source: z.enum(['hr', 'met']).optional(),
    reason: text.optional(),
  }),
  ttl: WORKOUT_ENERGY_TTL * 1000,
});
export const trainingStressSpec = (date: string) => ({
  path: '/api/training-stress',
  query: { date },
  schema: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('ok'),
      ots: finite,
      high: z.boolean(),
      residualShare: finite.min(0).max(1).optional(),
      rhrFromDay: text.optional(),
    }),
    z.object({
      status: z.literal('gated'),
      reason: text,
      residualShare: finite.min(0).max(1).optional(),
    }),
  ]),
  ttl: TRAINING_STRESS_TTL * 1000,
});
const aiExercise = z
  .object({
    sessionExerciseId: text,
    name: text,
    sets: finite,
    reps: finite,
    pct: finite,
    restSec: finite,
    deloaded: z.boolean().optional(),
    rationale: text.optional(),
    // Why this lift's load was cut or pushed, or that an effort answer changed nothing. A bad value
    // is no note, never a refusal of the whole plan.
    autoregNote: text.optional().catch(undefined),
    loadCut: z.object({ from: finite, to: finite }).optional().catch(undefined),
    deloadNote: text.optional().catch(undefined),
    // #5101: what a preference did to the row, so its note can say what moved the weight.
    liftPreference: z
      .object({ loadStep: z.enum(['lighter', 'heavier']).optional(), repRange: z.unknown().optional() })
      .passthrough()
      .optional()
      .catch(undefined),
    preDeload: z.object({ pct: finite, reps: finite, sets: finite }).optional(),
  })
  .passthrough();
export const periodizationSchema = z.object({
  state: z
    .object({
      phase: text,
      phaseSessionCount: finite.optional(),
      phaseSessionTarget: finite.optional(),
      prescriptionStatus: text,
      // #3716: when the prescription stops being the plan. Read with `prescriptionAgedOut`, which
      // newer servers send and production (1.518.0) does not, so both are optional.
      prescriptionExpiresAt: z.string().nullish().catch(null),
      prescriptionAgedOut: z.boolean().optional().catch(undefined),
      prescription: z
        .object({
          phase: text,
          phaseAction: text,
          exercises: z.array(aiExercise),
          // #5101: the weekly check-in's hold, for the note on a lift it holds.
          checkinHold: z
            .object({
              rows: z.record(z.string(), z.object({ pct: finite, heldPct: finite })).optional(),
              capped: z.record(z.string(), z.object({ heldPct: finite })).optional(),
            })
            .passthrough()
            .optional()
            .catch(undefined),
          reasoning: text,
          deload: z.boolean(),
          estimatedSessionDurationMin: finite,
          fullSession: z
            .object({ estimatedSessionDurationMin: finite })
            .passthrough()
            .optional(),
        })
        .passthrough()
        .nullable()
        .optional(),
    })
    .passthrough()
    .nullable(),
  signals: z.unknown().optional(),
  /** #4258: the stored plan sets today's load (`prescriptionDrivesLoad`). Older servers do not send it. */
  aiDrivesLoad: z.boolean().optional().catch(undefined),
});
/** /api/workout-data for one session, as Start reads it before a workout. */
export const sessionPreparationSchema = z
  .object({
    // .optional(): since zod 4.4 a bare z.unknown() key is required (#3815).
    program: z.unknown().optional(),
    session: z.unknown().optional(),
    exercises: z.array(z.unknown()),
    aiPrescriptionPending: z.boolean(),
    // The reads the server could not make for this answer (#4547); present only then.
    degraded: z.array(z.string()).optional(),
  })
  .passthrough();
/**
 * /api/workout-data for one session as the Start screen's preview reads it. A marked answer (a lost
 * typed starting weight) never replaces a good copy of the preview held for under half an hour. The
 * read Start makes when the lifter taps it is the journal's own, and is not held.
 */
export const sessionPreparationSpec = (sessionId: string, deload = false) => ({
  path: '/api/workout-data',
  query: { tab: sessionId, ...(deload ? { aiDeload: '1' } : {}) },
  schema: sessionPreparationSchema,
  ttl: 60_000,
  degraded: isMarked,
  // The key has no date: a copy from yesterday is not held today.
  holdWithinDay: true,
  // It lists what the person is about to do: their own write ends the hold.
  writeEndsHold: true,
});
export const periodizationSpec = (
  id: string,
): ResourceSpec<z.infer<typeof periodizationSchema>> => ({
  path: `/api/ai-periodization/session/${id}`,
  schema: periodizationSchema,
  ttl: 60_000,
});
