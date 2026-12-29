import { z } from 'zod'
import { promptSafeLine } from '../ai/untrusted-text'
import { isKnownMuscle } from '../muscles'
import { hasVisibleCharacter } from './visible-name'

// #2300 — request bodies for `/api/trainer/**`. Every object is `.strict()`: a key that belongs to
// no field is refused rather than ignored, and nothing from a body is ever spread into a row.
//
// **The program shape deliberately has no ids at all** — not the program's, a session's, an
// exercise's or a schedule's. The server mints every one. The editor-facing `ProgramWriteSchema`
// accepts client ids because an edit has to keep `workout_sessions.session_id` links alive; a
// trainer assignment only ever creates, and an id supplied by a trainer is exactly the field that
// could point into another account. A schedule day names its session by position in `sessions`
// (`sessionIndex`) instead.
//
// `styleId` is the one reference a trainer supplies. It names a style in the TRAINER's library, is
// verified to be theirs, and is replaced by a copy owned by the trainee (plan §2).
//
// Not accepted, on purpose: `isActive` (an assigned program arrives inactive; the trainee switches
// to it), `phaseMode`/`phaseSetId` (v1 is manual only; phase sets are per-account rows),
// `userId`/`createdAt`/`updatedAt`/`startedAt` (server-owned), reminder fields (a trainer does not
// get to switch notifications on, on someone else's phone) and `autoApplyPrescriptions` (whether the
// AI's prescriptions apply on their own is the trainee's setting, not the trainer's).

/** Ceilings are refusals of nonsense, far above anything the editor builds. */
const MAX_SESSIONS = 50
const MAX_EXERCISES_PER_SESSION = 100
const MAX_POSITION = 5_000
const MAX_TIME_BUDGET_MIN = 24 * 60
const MAX_CYCLE_SESSIONS = 1_000
const MAX_TOTAL_WEEKS = 52 * 20
const MAX_NAME_CHARS = 200
const MAX_MUSCLE_LABELS = 20

/**
 * The ceilings above, for a screen that checks a program before it is sent (#4840). The phone reads
 * these instead of keeping its own copy, so a limit changed here changes there.
 */
export const ASSIGN_LIMITS = {
  maxSessions: MAX_SESSIONS,
  maxExercisesPerSession: MAX_EXERCISES_PER_SESSION,
  maxTimeBudgetMinutes: MAX_TIME_BUDGET_MIN,
  /** Muscle labels one exercise may carry; more refuses the whole send, it does not trim. */
  maxMuscleLabels: MAX_MUSCLE_LABELS,
  /** Characters in one muscle label; a longer one refuses the whole send. */
  maxMuscleLabelChars: MAX_NAME_CHARS,
  /** Characters in a program, session or exercise name. */
  maxNameChars: MAX_NAME_CHARS,
} as const

// A name a trainer writes is read later into the TRAINEE's Coach tool results and AI prompts, so it
// is cleaned where it is written: control characters and whitespace runs folded by `promptSafeLine`
// (the same helper the exercise API and progression styles use), and a name with nothing a person
// can see is refused (`hasVisibleCharacter`). The length cap runs first so a huge body is never
// cleaned.
const trainerName = z.string().max(MAX_NAME_CHARS)
  .transform(promptSafeLine)
  .pipe(z.string().min(1).refine(hasVisibleCharacter, { message: 'Give it a name' }))

export const AssignedExerciseSchema = z.object({
  exerciseName: trainerName,
  styleId: z.string().uuid().nullish(),
  // Only the app's muscle vocabulary (`isKnownMuscle`, `packages/shared/src/muscles.ts`) is kept: a
  // muscle label is read into prompts as a bare word, so free text has no business here. A label the
  // app does not know ("Full Body", "Cardio", "Rear Delts") is dropped, not refused, so a program that
  // assigned on `main` still assigns; the rest are trimmed and cleaned.
  muscleGroups: z.array(z.string().max(MAX_NAME_CHARS)).max(MAX_MUSCLE_LABELS)
    .transform(labels => labels.map(l => promptSafeLine(l.trim())).filter(isKnownMuscle))
    .optional(),
  position: z.number().int().min(0).max(MAX_POSITION).optional(),
  exerciseRole: z.enum(['primary', 'secondary', 'accessory']).optional(),
  supersetGroup: z.number().int().min(0).max(1_000).nullish(),
}).strict()

const AssignedSessionSchema = z.object({
  name: trainerName,
  position: z.number().int().min(0).max(MAX_POSITION).optional(),
  // Drawn as a glyph in the trainee's session and stored with it, so it is cleaned where it is written,
  // like every name beside it (#4942): control and invisible characters and whitespace runs folded.
  // An icon with nothing a person can see becomes none.
  icon: z.string().max(MAX_NAME_CHARS).transform(promptSafeLine)
    .transform(v => (hasVisibleCharacter(v) ? v : null)).nullish(),
  timeBudgetMinutes: z.number().int().min(0).max(MAX_TIME_BUDGET_MIN).nullish(),
  exercises: z.array(AssignedExerciseSchema).max(MAX_EXERCISES_PER_SESSION),
}).strict()

const AssignedScheduleSchema = z.object({
  type: z.enum(['weekly', 'rotation']),
  restAfterN: z.number().int().min(0).max(MAX_CYCLE_SESSIONS).nullish(),
  days: z.array(z.object({
    dayOfWeek: z.number().int().min(0).max(6),
    sessionIndex: z.number().int().min(0).max(MAX_SESSIONS - 1).nullable(),
  }).strict()).max(7).optional(),
}).strict()

export const AssignProgramBodySchema = z.object({
  program: z.object({
    name: trainerName,
    trainingGoal: z.enum(['strength', 'hypertrophy', 'power', 'endurance']).optional(),
    totalWeeks: z.number().int().min(0).max(MAX_TOTAL_WEEKS).nullish(),
    sessionsPerCycle: z.number().int().min(0).max(MAX_CYCLE_SESSIONS).nullish(),
    sessions: z.array(AssignedSessionSchema).min(1).max(MAX_SESSIONS),
    schedule: AssignedScheduleSchema.nullish(),
  }).strict().superRefine((p, ctx) => {
    for (const [i, d] of (p.schedule?.days ?? []).entries()) {
      if (d.sessionIndex !== null && d.sessionIndex >= p.sessions.length) {
        ctx.addIssue({ code: 'custom', path: ['schedule', 'days', i, 'sessionIndex'], message: 'sessionIndex names no session' })
      }
    }
  }),
}).strict()

export type AssignProgramBody = z.infer<typeof AssignProgramBodySchema>

/** Ask someone to be your trainee: their email or friend code, exactly as typed. */
export const RequestTraineeBodySchema = z.object({
  emailOrCode: z.string().trim().min(1).max(320),
}).strict()

/** #4877. Ask a friend to accept programs from you. */
export const RequestProgramLinkBodySchema = z.object({
  friendId: z.string().uuid(),
}).strict()

/**
 * #4877. `?include=programs` says the app understands programs-only links. Without it no answer under
 * `/api/trainer/**` names one and none can be accepted: an installed app would show the request as
 * "asks to be your trainer".
 */
export const PROGRAM_LINKS_QUERY = 'include=programs'
export function includesProgramLinks(url: string): boolean {
  return new URL(url).searchParams.getAll('include').includes('programs')
}

export const RelationshipActionBodySchema = z.object({
  action: z.enum(['accept', 'revoke']),
}).strict()

/** Relationship ids one "are these still on?" request may name (#4943). */
export const HELD_RELATIONSHIPS_MAX = 200

/**
 * The relationships a phone holds its trainer's notes for (#4943). `otherUserId` is the trainee the
 * phone saw on that relationship: once an account is deleted its rows cascade away, so a missing
 * account is the only proof left that the relationship ended. Null when the phone never saw it.
 */
export const HeldRelationshipsBodySchema = z.object({
  relationships: z.array(z.object({
    id: z.string().uuid(),
    otherUserId: z.string().uuid().nullable(),
  }).strict()).min(1).max(HELD_RELATIONSHIPS_MAX),
}).strict()

export type HeldRelationship = z.infer<typeof HeldRelationshipsBodySchema>['relationships'][number]
