import {
  pgTable, text, boolean, timestamp, uuid,
  integer, doublePrecision, date, time, primaryKey, unique, uniqueIndex, jsonb, bigint, bigserial, smallint,
  customType, check, index, foreignKey,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

/** `bytea` — drizzle-orm/pg-core has no built-in for it. The driver hands back a Node `Buffer`,
 *  which is a `Uint8Array`, so the codec in `lib/oura-ble/frame-pack.ts` consumes it directly. */
const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (v) => Buffer.from(v),
  fromDriver: (v) => new Uint8Array(v),
})

export const users = pgTable('users', {
  id:           uuid('id').primaryKey().defaultRandom(),
  oauthSub:     text('oauth_sub').unique(),
  email:        text('email').notNull().unique(),
  name:         text('name'),
  isActive:     boolean('is_active').notNull().default(false),
  isAdmin:      boolean('is_admin').notNull().default(false),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  displayName:  text('display_name'),
  heightCm:     integer('height_cm'),
  dateOfBirth:  date('date_of_birth', { mode: 'string' }),
  /** LB-42, migration 246: SUPERSEDED by `targetWeightKg` and no longer read or written. Kept
   *  rather than dropped because dropping a column is irreversible and this database holds accounts
   *  whose rows the row-scoped audit view cannot show, so their values cannot be checked first.
   *  The API still exposes a `weightGoalKg` field; it reads and writes `target_weight_kg`. */
  weightGoalKg: doublePrecision('weight_goal_kg'),
  avatar:       text('avatar'),
  passwordHash: text('password_hash'),
  timezone:     text('timezone').notNull().default('Australia/Brisbane'),
  /** Server-authoritative user preferences, seeded into localStorage for first paint (Q-392).
   *  Shape and merge rule: `packages/shared/src/user/preferences.ts`. */
  preferences:  jsonb('preferences').$type<import('@trainingai/shared/user/preferences').UserPreferences>().notNull().default({}),
  /** SUPERSEDED by `preferences.foodRegion` (Q-392). Never read or written by any code — it was
   *  dead when the preferences work found it. Dropping it is a data-losing migration and belongs to
   *  a schema sweep, not here. */
  foodRegion:   text('food_region').notNull().default('AU'),
  sex:          text('sex'),
  stepsGoal:        integer('steps_goal'),
  stepsGoalType:    text('steps_goal_type'),
  sleepGoalHours:   doublePrecision('sleep_goal_hours'),
  calorieGoal:      integer('calorie_goal'),
  calorieGoalType:  text('calorie_goal_type'),
  waterGoalMl:      integer('water_goal_ml'),
  waterGoalType:    text('water_goal_type'),
  targetWeightKg:   doublePrecision('target_weight_kg'),
  targetBfPct:      doublePrecision('target_bf_pct'),
  friendCode:       text('friend_code').unique(),
  equippedTitle:    text('equipped_title'),
  /** Achievement ids the user pinned to their trophy case, in pin order; null = none pinned (friends then see the top three by XP). */
  trophyPins:       text('trophy_pins').array(),
  activityLevel:    text('activity_level'),
  fitnessGoal:      text('fitness_goal'),
  lastGoalReviewAt: timestamp('last_goal_review_at', { withTimezone: true }),
  timingBaselineDate: date('timing_baseline_date', { mode: 'string' }),
  /** #3369: a session or native access token whose `signedInAt` claim (stamped at sign-in, not `iat`,
   *  which Auth.js re-issues as a cookie ages) is earlier than this is refused. NULL = no cut-off. An
   *  admin's "reset data" sets it, so a device still holding the old rows cannot push them back. */
  sessionsValidFrom: timestamp('sessions_valid_from', { withTimezone: true }),
  /** #3829: a session or native access token signed in (`signedInAt`) before this is refused, and
   *  nothing else: unlike `sessionsValidFrom` it is not the data epoch, so no device wipes its store.
   *  Set when a Google link clears the password. NULL = no cut-off. */
  signInsValidFrom: timestamp('sign_ins_valid_from', { withTimezone: true }),
})

export const authIdentities = pgTable('auth_identities', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').$type<import('@/lib/auth/identity').AuthProvider>().notNull(),
  subject: text('subject').notNull(),
  email: text('email'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, x => [
  primaryKey({ columns: [x.provider, x.subject] }),
  unique().on(x.userId, x.provider),
  check('auth_identities_provider_check', sql`${x.provider} IN ('google', 'apple')`),
  check('auth_identities_subject_check', sql`length(${x.subject}) BETWEEN 1 AND 255`),
])

export const appleAuthAttempts = pgTable('apple_auth_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  nonceHash: text('nonce_hash').notNull().unique(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, x => [index('apple_auth_attempts_expiry_idx').on(x.expiresAt)])

export const invitedEmails = pgTable('invited_emails', {
  email:     text('email').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// LA-61 (migration 296): the undo record for the email backfill. Nothing reads it in the app.
export const emailNormalisationPreimage = pgTable('email_normalisation_preimage', {
  tableName:  text('table_name').notNull(),
  oldEmail:   text('old_email').notNull(),
  newEmail:   text('new_email').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.tableName, t.oldEmail] })])

export const progressionStyles = pgTable('progression_styles', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:      text('name').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.name)])

export const styleSets = pgTable('style_sets', {
  id:        uuid('id').primaryKey().defaultRandom(),
  styleId:   uuid('style_id').notNull().references(() => progressionStyles.id, { onDelete: 'cascade' }),
  setNumber: integer('set_number').notNull(),
  pct:       doublePrecision('pct').notNull(),
  reps:      integer('reps').notNull(),
  restSec:   integer('rest_sec').notNull().default(90),
  useFor1rm: boolean('use_for_1rm').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.styleId, t.setNumber)])

export const programs = pgTable('programs', {
  id:                       uuid('id').primaryKey().defaultRandom(),
  userId:                   uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:                     text('name').notNull(),
  isActive:                 boolean('is_active').notNull().default(false),
  createdAt:                timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:                timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  phaseMode:                text('phase_mode').notNull().default('manual'),
  startedAt:                date('started_at', { mode: 'string' }),
  cycleAnchorAt:            timestamp('cycle_anchor_at', { withTimezone: true }),
  sessionsPerCycle:         integer('sessions_per_cycle'),
  earlyDeloadWeekStart:     date('early_deload_week_start', { mode: 'string' }),
  phaseSetId:               uuid('phase_set_id'),  // FK to phase_sets added after that table is defined
  totalWeeks:               integer('total_weeks'),
  // #5365: training weeks in one block of an AI-planned program; null is automatic.
  blockWeeks:               integer('block_weeks'),
  // #5320: when a block was last started by hand; null is never.
  blockStartedAt:           timestamp('block_started_at', { withTimezone: true }),
  trainingGoal:             text('training_goal').notNull().default('strength'),
  // 'strength' | 'hypertrophy' | 'power' | 'endurance'
  autoApplyPrescriptions:   boolean('auto_apply_prescriptions').notNull().default(false),
  // #4145: a deleted program is tombstoned, not removed. Its sessions, plan rows and phase set stay
  // in place; every read of live programs filters `deleted_at IS NULL`.
  deletedAt:                timestamp('deleted_at', { withTimezone: true }),
}, t => [
  // Live rows only: a tombstone keeps its name, and the person may create a new program under it.
  uniqueIndex('programs_user_id_name_live').on(t.userId, t.name).where(sql`deleted_at IS NULL`),
])

export const phaseSets = pgTable('phase_sets', {
  id:               uuid('id').primaryKey().defaultRandom(),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:             text('name').notNull(),
  isDefault:        boolean('is_default').notNull().default(false),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  ownerProgramId:   uuid('owner_program_id').references(() => programs.id, { onDelete: 'set null' }),
  templateBaseName: text('template_base_name'),
}, t => [unique().on(t.userId, t.name)])

export const programSessions = pgTable('program_sessions', {
  id:                uuid('id').primaryKey().defaultRandom(),
  programId:         uuid('program_id').notNull().references(() => programs.id, { onDelete: 'cascade' }),
  name:              text('name').notNull(),
  position:          integer('position').notNull(),
  icon:              text('icon'),
  timeBudgetMinutes: integer('time_budget_minutes').notNull().default(60),
  // LB-66: a removed session is tombstoned, not deleted — the two workout_sessions FKs are
  // ON DELETE SET NULL and session_periodization is ON DELETE CASCADE, so a hard delete severed
  // logged workouts from their session and destroyed its phase state.
  deletedAt:         timestamp('deleted_at', { withTimezone: true }),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  // Partial, over live rows only: a tombstone keeps its position, and the client re-saves the
  // survivors compacted, so a plain unique would 23505 on every delete of a non-last session.
  uniqueIndex('program_sessions_program_id_position_live')
    .on(t.programId, t.position)
    .where(sql`deleted_at IS NULL`),
])

// #2120: every FK on this table, workout_sessions and meal_plan_meals is DEFERRABLE INITIALLY
// IMMEDIATE in the database (Drizzle cannot declare it). Each has two or more SET NULL keys the
// account-deletion cascade fires; account-deletion.test.ts fails if one is recreated without it.
export const programPhases = pgTable('program_phases', {
  id:               uuid('id').primaryKey().defaultRandom(),
  phaseSetId:       uuid('phase_set_id').references(() => phaseSets.id, { onDelete: 'cascade' }),
  position:         integer('position').notNull(),
  name:             text('name').notNull(),
  durationCycles:   integer('duration_cycles').notNull(),
  phaseType:        text('phase_type').notNull().default('normal'),
  primaryStyleId:   uuid('primary_style_id').references(() => progressionStyles.id, { onDelete: 'set null' }),
  secondaryStyleId: uuid('secondary_style_id').references(() => progressionStyles.id, { onDelete: 'set null' }),
}, t => [unique().on(t.phaseSetId, t.position)])

export const sessionExercises = pgTable('session_exercises', {
  id:           uuid('id').primaryKey().defaultRandom(),
  sessionId:    uuid('session_id').notNull().references(() => programSessions.id, { onDelete: 'cascade' }),
  exerciseName: text('exercise_name').notNull(),
  exerciseId:   uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  styleId:      uuid('style_id').references(() => progressionStyles.id, { onDelete: 'set null' }),
  muscleGroups: text('muscle_groups').array().notNull().default([]),
  position:     integer('position').notNull(),
  exerciseRole: text('exercise_role').notNull().default('accessory'), // BF-15: unclassified under-loads
  supersetGroup: smallint('superset_group'),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('session_exercises_session_id_position_live')
    .on(t.sessionId, t.position)
    .where(sql`deleted_at IS NULL`),
])

export const schedules = pgTable('schedules', {
  id:              uuid('id').primaryKey().defaultRandom(),
  programId:       uuid('program_id').notNull().unique().references(() => programs.id, { onDelete: 'cascade' }),
  type:            text('type').notNull(),  // 'rotation' | 'weekly'
  restAfterN:      integer('rest_after_n'),
  reminderEnabled: boolean('reminder_enabled').notNull().default(false),
  reminderTime:    text('reminder_time'),  // "HH:MM" or null
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const scheduleDays = pgTable('schedule_days', {
  scheduleId: uuid('schedule_id').notNull().references(() => schedules.id, { onDelete: 'cascade' }),
  dayOfWeek:  integer('day_of_week').notNull(),
  sessionId:  uuid('session_id').references(() => programSessions.id, { onDelete: 'set null' }),
  updatedAt:  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.scheduleId, t.dayOfWeek] })])

// ONE foreign key to `program_sessions`, and it is `session_id`. Until 2026-08-23 a second, dead
// column, `program_session_id`, owned the name the live one was used under (Q-474); it was added by
// 079_ai_dynamic_periodization.sql "for prescription trigger linkage" and no code ever wrote or read
// it. #2412 removed it: step 1 stopped declaring it here, step 2
// (202611241514_drop_workout_sessions_program_session_id.sql) dropped it from the database. Do not
// re-declare it.
//
// The Drizzle property names match what the columns hold: `workoutSessions.programSessionId` is the
// column that stores a program-session id, and that column is `session_id`.
//
// #2120: every FK here is DEFERRABLE in the database — see the note above `programPhases`.
export const workoutSessions = pgTable('workout_sessions', {
  id:                uuid('id').primaryKey().defaultRandom(),
  userId:            uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** The live link to `program_sessions`. Column name is historical; the property says what it holds. */
  programSessionId:  uuid('session_id').references(() => programSessions.id, { onDelete: 'set null' }),
  sessionName:       text('session_name').notNull(),
  startedAt:         timestamp('started_at', { withTimezone: true }).notNull(),
  completedAt:       timestamp('completed_at', { withTimezone: true }),
  hrSyncedAt:        timestamp('hr_synced_at', { withTimezone: true }),
  warmupEndedAt:     timestamp('warmup_ended_at', { withTimezone: true }),
  phaseId:           uuid('phase_id').references(() => programPhases.id, { onDelete: 'set null' }),
  phaseType:         text('phase_type'),
  isEarlyDeload:     boolean('is_early_deload').notNull().default(false),
  wasOverride:       boolean('was_override').notNull().default(false),
  intensityMode:     text('intensity_mode'),
  sessionRpe:        integer('session_rpe'),
  /** #3266: whole seconds the workout was paused; NULL means never paused, the same as 0. */
  pausedSec:         integer('paused_sec'),
  /** #4119: the phase the trained plan was made for, as the app sent it at the finish; NULL when it did not say. */
  planPhase:         text('plan_phase'),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:         timestamp('deleted_at', { withTimezone: true }),
})

export const exerciseLogs = pgTable('exercise_logs', {
  id:               uuid('id').primaryKey().defaultRandom(),
  workoutSessionId: uuid('workout_session_id').notNull().references(() => workoutSessions.id, { onDelete: 'cascade' }),
  exerciseName:     text('exercise_name').notNull(),
  exerciseId:       uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  styleId:          uuid('style_id').references(() => progressionStyles.id, { onDelete: 'set null' }),
  styleName:        text('style_name'),
  estimated1rm:     doublePrecision('estimated_1rm'),
  target80:         doublePrecision('target_80'),
  volume:           doublePrecision('volume'),
  avgReps:          doublePrecision('avg_reps'),
  timeToComplete:       integer('time_to_complete'),
  muscleGroups:         text('muscle_groups').array().notNull().default([]),
  loggedAt:             timestamp('logged_at', { withTimezone: true }).notNull(),
  interExerciseRestSec: integer('inter_exercise_rest_sec'),
  prepTimeSec:          integer('prep_time_sec'),
  exerciseDeloaded:     boolean('exercise_deloaded').notNull().default(false),
  updatedAt:            timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:            timestamp('deleted_at', { withTimezone: true }),
  // Issue 2383: set once by the admin lbs-to-kg fix; the fix skips a log that carries it.
  unitFixAppliedAt:     timestamp('unit_fix_applied_at', { withTimezone: true }),
  // Issue 2721: when this row's content was last decided — the phone's clock for a stamped push, the
  // server's for a web route or a fix. A push stamped older than it is skipped (`isSupersededEdit`).
  clientEditedAt:       timestamp('client_edited_at', { withTimezone: true }),
  // #3892: the per-exercise answer to "how did it feel against the plan?" — -1 easier, 0 as
  // expected, +1 harder; NULL where the question was not shown. `effort_source` is 'tapped' or
  // 'default' (left on "as expected"). Both CHECK-constrained in migration 202611200539.
  effortVsPlan:         smallint('effort_vs_plan'),
  effortSource:         text('effort_source').$type<'tapped' | 'default'>(),
})

export const setLogs = pgTable('set_logs', {
  id:            uuid('id').primaryKey().defaultRandom(),
  exerciseLogId: uuid('exercise_log_id').notNull().references(() => exerciseLogs.id, { onDelete: 'cascade' }),
  setNumber:     integer('set_number').notNull(),
  weightKg:      doublePrecision('weight_kg').notNull(),
  reps:          integer('reps').notNull(),
  setTimeSec:    integer('set_time_sec'),
  restTimeSec:   integer('rest_time_sec'),
  intensityPct:  doublePrecision('intensity_pct'),
  useFor1rm:     boolean('use_for_1rm').notNull().default(false),
  setStartMs:    bigint('set_start_ms', { mode: 'number' }),
  setEndMs:      bigint('set_end_ms', { mode: 'number' }),
  rpe:           integer('rpe'),
  // Q-14: `planned_pct` is NULL for bodyweight movements — they carry no %1RM, so the style's
  // percentage becomes a rep target instead (resolveBodyweightStyle). `planned_reps` holds that
  // target, and is written for every exercise type.
  plannedPct:     doublePrecision('planned_pct'),
  plannedReps:    integer('planned_reps'),
  plannedRestSec: integer('planned_rest_sec'),
  // #2445: the bar the app prescribed after plate rounding (`mroundStepUp`), which is heavier than
  // `planned_pct` implies. NULL where no style percentage set the bar (bodyweight, freeform, extra
  // sets) and on every row logged before the column existed.
  plannedWeightKg: doublePrecision('planned_weight_kg'),
  // #2450: 'rated' (tapped on the picker) | 'expected' (the untouched pre-fill). CHECK-constrained
  // in migration 202610061516. NULL on a set with no RPE and on every row logged before it existed.
  rpeSource:     text('rpe_source').$type<import('@trainingai/shared/workout/rpe-source').RpeSource>(),
  // #4154: the per-set answer to "how did that set feel against the plan?" — same values as the
  // exercise_logs columns (#3892): -1 easier, 0 as expected, +1 harder; `effort_source` is 'tapped'
  // or 'default'. Both NULL where the question was not shown, never one without the other
  // (CHECKs in migration 202611252323). Written by the workout upload (#4159) and carried to the session read;
  // no plan, score or note reads them.
  effortVsPlan:  smallint('effort_vs_plan'),
  effortSource:  text('effort_source').$type<'tapped' | 'default'>(),
  updatedAt:     timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:     timestamp('deleted_at', { withTimezone: true }),
}, t => [unique().on(t.exerciseLogId, t.setNumber)])

// Q-481: the mutation ids the outbox has already applied, for the push branches that are not
// idempotent under replay. Only `body_metrics`' waterMlDelta writes here — see migration 199 for
// why the other eighteen branches do not need it.
export const appliedMutations = pgTable('applied_mutations', {
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  mutationId: text('mutation_id').notNull(),
  appliedAt:  timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.mutationId] })])

export const bodyMetrics = pgTable('body_metrics', {
  id:          uuid('id').primaryKey().defaultRandom(),
  userId:      uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:        date('date', { mode: 'string' }).notNull(),
  weightKg:    doublePrecision('weight_kg'),
  bodyFatPct:  doublePrecision('body_fat_pct'),
  calories:    integer('calories'),
  proteinG:    doublePrecision('protein_g'),
  carbsG:      doublePrecision('carbs_g'),
  fatG:        doublePrecision('fat_g'),
  steps:             integer('steps'),
  distanceKm:        doublePrecision('distance_km'),
  restingHeartRate:  integer('resting_heart_rate'),
  hrvMs:             doublePrecision('hrv_ms'),
  spo2Pct:           doublePrecision('spo2_pct'),
  waterMl:           integer('water_ml'),
  activeCalories:    integer('active_calories'),   // kcal burned from activity (Oura)
  waistCm:           doublePrecision('waist_cm'),
  chestCm:           doublePrecision('chest_cm'),
  armCm:             doublePrecision('arm_cm'),
  thighCm:           doublePrecision('thigh_cm'),
  hipCm:             doublePrecision('hip_cm'),
  neckCm:            doublePrecision('neck_cm'),
  // Direct-BLE scale composition (migration 155) — bioimpedance-derived, our own formula
  // (not Renpho's proprietary one, see lib/scale-ble/composition.ts).
  skeletalMusclePct:   doublePrecision('skeletal_muscle_pct'),
  fatFreeMassKg:       doublePrecision('fat_free_mass_kg'),
  subcutaneousFatPct:  doublePrecision('subcutaneous_fat_pct'),
  visceralFatIndex:    doublePrecision('visceral_fat_index'),
  bodyWaterPct:        doublePrecision('body_water_pct'),
  muscleMassKg:        doublePrecision('muscle_mass_kg'),
  boneMassKg:          doublePrecision('bone_mass_kg'),
  proteinPct:          doublePrecision('protein_pct'),
  bmrKcal:             integer('bmr_kcal'),
  metabolicAge:        integer('metabolic_age'),
  sourceMap:         jsonb('source_map').$type<Record<string, string>>(),   // per-field provenance
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:         timestamp('deleted_at', { withTimezone: true }),
}, t => [unique().on(t.userId, t.date)])

export const exerciseLibrary = pgTable('exercise_library', {
  id:           uuid('id').primaryKey().defaultRandom(),
  name:         text('name').notNull().unique(),
  muscles:      jsonb('muscles').notNull().default([]),
  equipment:    text('equipment').array().notNull().default([]),
  instructions: text('instructions'),
  // #2120: SET NULL, so deleting an account keeps the exercises it added to the shared catalogue.
  createdBy:    uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  exerciseType: text('exercise_type').notNull().default('weighted'),
  // Nullable, set only for a catalogue entry a data migration merged into another (migration 165).
  // The picker filters these out; historical exercise_id FKs stay valid since the row is kept.
  mergedInto:   uuid('merged_into').references((): AnyPgColumn => exerciseLibrary.id),
})

export const exerciseMedia = pgTable('exercise_media', {
  id:           uuid('id').primaryKey().defaultRandom(),
  exerciseName: text('exercise_name').notNull(),
  exerciseId:   uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  gender:       text('gender').notNull().default('male'),
  startUrl:     text('start_url'),
  endUrl:       text('end_url'),
  gifUrl:       text('gif_url'),
  modelUsed:    text('model_used'),
  generatedAt:  timestamp('generated_at', { withTimezone: true }).defaultNow(),
  // BF-147 (migration 273). The owner's verdict on whether this GIF actually shows the exercise.
  // Beside `model_used` on purpose: a verdict about a generation belongs with its provenance, and
  // it has to survive the regeneration decisions it exists to inform. Marking `wrong` deliberately
  // does NOT trigger a regeneration — collecting the wrong ones is the point.
  reviewStatus: text('review_status').notNull().default('unreviewed'),
  reviewedAt:   timestamp('reviewed_at', { withTimezone: true }),
}, (t) => [unique().on(t.exerciseName, t.gender)])

export const exerciseGifCache = pgTable('exercise_gif_cache', {
  exerciseName: text('exercise_name').primaryKey(),
  gifUrl:       text('gif_url'),
  imageUrl:     text('image_url'),
  fetchedAt:    timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
})

export const userStats = pgTable('user_stats', {
  userId:         uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  totalSessions:  integer('total_sessions').notNull().default(0),
  totalVolumeKg:  doublePrecision('total_volume_kg').notNull().default(0),
  totalSets:      integer('total_sets').notNull().default(0),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const activityTypes = pgTable('activity_types', {
  id:              text('id').primaryKey(),
  label:           text('label').notNull(),
  icon:            text('icon').notNull(),
  isDistanceBased: boolean('is_distance_based').notNull().default(false),
  sortOrder:       integer('sort_order').notNull().default(0),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const activityLogs = pgTable('activity_logs', {
  id:              uuid('id').primaryKey().defaultRandom(),
  userId:          uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:            date('date', { mode: 'string' }).notNull(),
  activityType:    text('activity_type').notNull().default('other').references(() => activityTypes.id),
  title:           text('title').notNull(),
  startTime:       time('start_time'),
  endTime:         time('end_time'),
  durationMin:     doublePrecision('duration_min'),
  distanceKm:      doublePrecision('distance_km'),
  caloriesBurned:  doublePrecision('calories_burned'),
  avgHr:           integer('avg_hr'),
  maxHr:           integer('max_hr'),
  notes:           text('notes'),
  // #3044, #2843 (migration 202610200318): the record id and source of a session imported from
  // Health Connect, so it updates in place and tombstones when deleted there. NULL for every
  // session logged in the app.
  externalSource:  text('external_source'),
  externalId:      text('external_id'),
  // #3309 (migration 202610250602): why `deleted_at` was set, 'app' (the owner deleted it) or
  // 'health_connect_sweep' (Health Connect stopped returning it). NULL on a live row and on every
  // tombstone from before the column, which reads as 'app'. Only a sweep tombstone is revived.
  deletedReason:   text('deleted_reason').$type<'app' | 'health_connect_sweep'>(),
  routePolyline:   text('route_polyline'),
  splits:          jsonb('splits').$type<{ km: number; paceSec: number }[]>(),
  bestEfforts:     jsonb('best_efforts').$type<Record<string, number>>(),
  paceSeries:      jsonb('pace_series').$type<{ tSec: number; paceSec: number }[]>(),
  avgPaceSecPerKm: doublePrecision('avg_pace_sec_per_km'),
  elevationGainM:  doublePrecision('elevation_gain_m'),
  elevationLossM:  doublePrecision('elevation_loss_m'),
  elevationProfile: jsonb('elevation_profile').$type<{ distKm: number; eleM: number }[]>(),
  steps:           integer('steps'),
  cadenceSpm:      doublePrecision('cadence_spm'),
  cadenceSeries:   jsonb('cadence_series').$type<{ tSec: number; spm: number }[]>(),
  cadenceSource:   text('cadence_source').$type<'ring' | 'strap'>(),
  // Per-segment stats for a guided interval walk — see migration 161.
  segments:        jsonb('segments').$type<{
    index: number; setNumber: number; kind: 'warmup' | 'fast' | 'slow' | 'cooldown'
    startSec: number; endSec: number
    avgHr: number | null; maxHr: number | null; hrAtStart: number | null
    avgPaceSecPerKm: number | null; distanceKm: number | null; avgCadenceSpm: number | null
    // LA-48. **Optional, and it must stay optional**: every walk saved before this shipped has a
    // `segments` jsonb with no `steps` key at all, and a required field here would be a type
    // asserting something about stored rows that is not true. `computeWalkSegmentStats` always
    // produces it, so only history is absent.
    steps?: number | null
    // Issue 2242 (LA-48). Optional, and ABSENT (never 0) on walks saved before this and on segments the
    // pacer never judged. Counts are seconds the walker was shown each band; adherence is derived once
    // in `packages/shared/src/health/pacer-adherence.ts`.
    pacerSignal?: 'cadence' | 'speed' | 'hr' | null
    pacerAdherence?: number | null
    pacerTicks?: { green: number; amber: number; red: number; stopped: number } | null
  }[]>(),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:       timestamp('deleted_at', { withTimezone: true }),
})

export const fitnessTests = pgTable('fitness_tests', {
  id:          uuid('id').primaryKey().defaultRandom(),
  userId:      uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  testType:    text('test_type').notNull(),
  date:        date('date', { mode: 'string' }).notNull(),
  durationSec: integer('duration_sec'),
  distanceM:   doublePrecision('distance_m'),
  avgHr:       integer('avg_hr'),
  maxHr:       integer('max_hr'),
  restingHr:   integer('resting_hr'),
  hrr1Bpm:     integer('hrr1_bpm'),
  vo2maxEst:   doublePrecision('vo2max_est'),
  method:      text('method'),
  notes:       text('notes'),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:   timestamp('deleted_at', { withTimezone: true }),
})

export const runningPlans = pgTable('running_plans', {
  id:               uuid('id').primaryKey().defaultRandom(),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  goalKind:         text('goal_kind').notNull().default('cardio_health'),
  targetDistanceKm: doublePrecision('target_distance_km'),
  targetDate:       date('target_date', { mode: 'string' }),
  frameworkKey:     text('framework_key').notNull().default('polarized-80-20'),
  timePerSessionMinutes: integer('time_per_session_minutes'),
  fitnessSnapshot:  jsonb('fitness_snapshot').notNull().default({}),
  isActive:         boolean('is_active').notNull().default(true),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:        timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const prescribedRuns = pgTable('prescribed_runs', {
  id:            uuid('id').primaryKey().defaultRandom(),
  userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  planId:        uuid('plan_id').notNull().references(() => runningPlans.id, { onDelete: 'cascade' }),
  date:          date('date', { mode: 'string' }).notNull(),
  runType:       text('run_type').notNull(),
  durationMin:   doublePrecision('duration_min'),
  distanceKm:    doublePrecision('distance_km'),
  targetHrLow:   integer('target_hr_low'),
  targetHrHigh:  integer('target_hr_high'),
  targetZoneIds: jsonb('target_zone_ids').notNull().default([]),
  rationale:     text('rationale').notNull().default(''),
  gateAction:    text('gate_action').notNull().default('proceed'),
  status:        text('status').notNull().default('pending'),
  activityLogId: uuid('activity_log_id').references(() => activityLogs.id, { onDelete: 'set null' }),
  /** LB-179: 'run' | 'walk' | null (null = completed before this was tracked, i.e. a run). */
  completedAs:   text('completed_as'),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:     timestamp('deleted_at', { withTimezone: true }),
}, t => [unique().on(t.userId, t.planId, t.date)])

/**
 * TN-81 — the app's announced verdict on a night, with the evidence frozen beside it.
 *
 * The bands and component values are stored, not just the word: `sleep_score` is computed on read
 * and persisted nowhere (non-null on 0 of 119 rows, measured 2026-09-26), so an outcome-only row
 * would let a later scoring change rewrite what each correction disagreed with. A correction whose
 * paired verdict is not pinned is not evidence.
 *
 * Server-side only — not mirrored into the device's SQLite. The verdict needs 28 nights of history
 * and per-component medians, which makes it a server-assembled aggregate like `weekly-stats`.
 */
export const sleepVerdicts = pgTable('sleep_verdicts', {
  id:              uuid('id').primaryKey().defaultRandom(),
  userId:          uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:            date('date', { mode: 'string' }).notNull(),   // wake-up date
  verdict:         text('verdict').notNull(),                    // normal | poor | good
  triggered:       text('triggered').array().notNull().default(sql`'{}'`),
  durationHours:   doublePrecision('duration_hours'),
  onsetMinutes:    doublePrecision('onset_minutes'),
  efficiency:      doublePrecision('efficiency'),
  durationLow:     doublePrecision('duration_low'),
  durationHigh:    doublePrecision('duration_high'),
  onsetLow:        doublePrecision('onset_low'),
  onsetHigh:       doublePrecision('onset_high'),
  efficiencyLow:   doublePrecision('efficiency_low'),
  efficiencyHigh:  doublePrecision('efficiency_high'),
  // #2094: each band's middle. NULL on every row written before the column existed — those
  // windows have moved, so the median cannot be re-derived and is never back-filled.
  durationMedian:   doublePrecision('duration_median'),
  onsetMedian:      doublePrecision('onset_median'),
  efficiencyMedian: doublePrecision('efficiency_median'),
  baselineNights:  integer('baseline_nights').notNull(),
  modelVersion:    integer('model_version').notNull(),
  responseState:   text('response_state').notNull().default('none'), // none | acknowledged | corrected
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ([
  unique('sleep_verdicts_user_date_key').on(t.userId, t.date),
]))

/**
 * #2105 — whether a day's readiness score was unusual, with the score, band and contributors
 * frozen beside the verdict. `oura_daily_derived.readiness_*` is rewritten on every readiness read
 * and re-scored by every model change, so a rating paired with the live row would drift away from
 * the number it answered.
 *
 * Server-side only, like `sleep_verdicts`: the band needs 28 days of stored scores.
 */
export const readinessVerdicts = pgTable('readiness_verdicts', {
  id:                       uuid('id').primaryKey().defaultRandom(),
  userId:                   uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:                     date('date', { mode: 'string' }).notNull(),   // readiness day
  verdict:                  text('verdict').notNull(),                    // normal | poor | good
  score:                    integer('score').notNull(),
  bandMedian:               doublePrecision('band_median').notNull(),
  bandLow:                  doublePrecision('band_low').notNull(),
  bandHigh:                 doublePrecision('band_high').notNull(),
  baselineDays:             integer('baseline_days').notNull(),
  baselineSameVersionDays:  integer('baseline_same_version_days').notNull(),
  contributors:             jsonb('contributors').notNull(),
  readinessModelVersion:    text('readiness_model_version').notNull(),
  modelVersion:             integer('model_version').notNull(),
  responseState:            text('response_state').notNull().default('none'), // none | rated | dismissed
  createdAt:                timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:                timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ([
  unique('readiness_verdicts_user_date_key').on(t.userId, t.date),
]))

/**
 * #2377 (migration 202610071507). The #2356 pillar readiness model, computed beside the live score
 * and shown nowhere. One row per (user, date, model_version): a new version is stored beside the
 * old rows, a recompute of the same version replaces its own row. Pillars are typed columns so
 * `claude_ro` can aggregate them; units are JSONB keyed by stable unit id. Null = not scored, never
 * 0. `inputsThrough` (last daytime day any unit read) must be before `date`. Server-only.
 */
export const shadowReadiness = pgTable('shadow_readiness', {
  id:               uuid('id').primaryKey().defaultRandom(),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:             date('date', { mode: 'string' }).notNull(),   // readiness day
  modelVersion:     integer('model_version').notNull(),
  shadowReadiness:  doublePrecision('shadow_readiness'),
  sleepPillar:      doublePrecision('sleep_pillar'),
  heartPillar:      doublePrecision('heart_pillar'),
  activityPillar:   doublePrecision('activity_pillar'),
  bodyPillar:       doublePrecision('body_pillar'),
  pillarDetail:     jsonb('pillar_detail').notNull().default(sql`'{}'::jsonb`),
  units:            jsonb('units').notNull().default(sql`'{}'::jsonb`),
  maturityStage:    text('maturity_stage').notNull(),             // learning | provisional | settled
  inputsThrough:    date('inputs_through', { mode: 'string' }),
  liveReadiness:    doublePrecision('live_readiness'),
  liveModelVersion: text('live_model_version'),
  computedBy:       text('computed_by').notNull(),                // daily | replay
  computedAt:       timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ([
  unique('shadow_readiness_user_date_version_key').on(t.userId, t.date, t.modelVersion),
  index('shadow_readiness_user_date_idx').on(t.userId, t.date),
  check('shadow_readiness_model_version_check', sql`${t.modelVersion} > 0`),
  check('shadow_readiness_stage_check', sql`${t.maturityStage} IN ('learning', 'provisional', 'settled')`),
  check('shadow_readiness_computed_by_check', sql`${t.computedBy} IN ('daily', 'replay')`),
  check('shadow_readiness_settled_inputs_check', sql`${t.inputsThrough} IS NULL OR ${t.inputsThrough} < ${t.date}`),
]))

export const sleepSessions = pgTable('sleep_sessions', {
  id:               uuid('id').primaryKey().defaultRandom(),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:             date('date', { mode: 'string' }).notNull(),  // wake-up date
  sleepStart:       timestamp('sleep_start', { withTimezone: true }).notNull(),
  sleepEnd:         timestamp('sleep_end',   { withTimezone: true }).notNull(),
  durationHours:    doublePrecision('duration_hours'),
  deepSleepHours:   doublePrecision('deep_sleep_hours'),
  remSleepHours:    doublePrecision('rem_sleep_hours'),
  lightSleepHours:  doublePrecision('light_sleep_hours'),
  awakHours:        doublePrecision('awake_hours'),
  // Oura Ring enhancements (migration 085)
  // NOT .unique() — the constraint is per-user (migration 166). The BLE rollup derives this as
  // `ble:<startDs>` from the ring counter with no user component, so a global unique would collide
  // between two people wearing rings.
  ouraId:           text('oura_id'),
  efficiency:       integer('efficiency'),          // 0-100 %
  onsetLatencySec:  integer('onset_latency_sec'),   // seconds to fall asleep
  averageHrvMs:     doublePrecision('average_hrv_ms'),
  // #3374 — OUR overnight HRV, beside the source's `averageHrvMs` above, never in place of it.
  overnightHrvMs:   doublePrecision('overnight_hrv_ms'),
  avgHeartRate:     integer('avg_heart_rate'),
  lowestHeartRate:  integer('lowest_heart_rate'),
  restlessPeriods:  integer('restless_periods'),
  sleepScore:       integer('sleep_score'),
  respiratoryRate:  doublePrecision('respiratory_rate'),  // breaths/min (Oura average_breath)
  sleepPhase5Min:   text('sleep_phase_5_min'),            // 5-min stage codes: 1=deep 2=light 3=REM 4=awake
  timeInBedHours:   doublePrecision('time_in_bed_hours'), // migration 112
  // Q-519 (migration 233) — a bedtime the user remembers for a night the ring did not observe.
  // Its own column, deliberately not `sleep_start`: read ONLY by the bedtime estimate, never by
  // anything that derives a window, a duration or an efficiency. The audit behind that split is
  // docs/reviews/2026-08-26-manual-bedtime-write-audit.md — and it is not a stylistic preference,
  // it is why a 23:00 bedtime over a measured 04:23-08:03 night does not become 34% efficiency.
  manualSleepStart: timestamp('manual_sleep_start', { withTimezone: true }),
  // #2338 (migration 202610071309) — a night the USER entered (bed time → wake time), not one a
  // device measured. Distinct from `manualSleepStart` above, which corrects one field of a measured
  // night. A manual night loses to any device night for the same date: `preferDeviceNights` in
  // packages/shared/src/health/sleep-night.ts drops it on every read, and a device write landing
  // on its `sleep_start` takes the row over (`upsertOuraSleep` resets this to false).
  manualEntry:      boolean('manual_entry').notNull().default(false),
  // Issue 2606 (migration 202610072213) — a manual night the user REMOVED. Only a manual_entry row
  // is ever tombstoned (`deleteManualSleepNight`); every reader skips a tombstoned row, and the
  // delta pull carries it so the device hides it too. A device night is never removed this way.
  deletedAt:        timestamp('deleted_at', { withTimezone: true }),
  // #2265 (migration 202610272023) — when the owner marked this night partial: the ring came off or
  // went on late, so the numbers that depend on how long it recorded are not a verdict on the sleep.
  // NULL is not marked, which is every row until the owner taps. Non-null keeps the physiology (HRV,
  // heart rate, breathing) and takes the duration-derived metrics out of the sleep score and every
  // baseline: `packages/shared/src/health/partial-night.ts` is the one place that says which. Never
  // set by a device write or by detection, and never part of the per-field `source_map` merge.
  partialNightAt:   timestamp('partial_night_at', { withTimezone: true }),
  sourceMap:        jsonb('source_map').$type<Record<string, string>>(),   // per-field provenance (migration 120)
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:        timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique().on(t.userId, t.sleepStart),
  // One LIVE manual night per (user, wake date): a second entry is an edit, never a second row. A
  // removed night (deleted_at set) does not hold the date (issue 2606).
  uniqueIndex('sleep_sessions_manual_night_key').on(t.userId, t.date).where(sql`manual_entry AND deleted_at IS NULL`),
])

export const moodLogs = pgTable('mood_logs', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  logDate:      date('log_date', { mode: 'string' }).notNull(),
  energyLevel:  text('energy_level').notNull(),
  sleepQuality: text('sleep_quality').notNull(),
  bodyState:    text('body_state').array().notNull().default([]),
  soreMuscles:  text('sore_muscles').array().notNull().default([]),
  // BF-173. Nullable on purpose: NULL means "written before provenance existed", which is not the
  // same as "none were suggestions" (an empty array). The scorer clamps every tick on NULL,
  // preserving pre-BF-173 behaviour for rows that cannot answer the question.
  suggestedSoreMuscles: text('suggested_sore_muscles').array(),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
}, t => [unique().on(t.userId, t.logDate)])

/**
 * A blood panel and its results (BF-1). De-identified by construction — no column here holds a
 * name, a date of birth or a provider's patient reference, and none may be added.
 *
 * `collected_on` + `date_precision` because the real report's date is a **month**: storing the 1st
 * without saying so makes the record claim a day it does not know.
 */
export const bloodPanels = pgTable('blood_panels', {
  id:            uuid('id').primaryKey().defaultRandom(),
  userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  collectedOn:   date('collected_on', { mode: 'string' }).notNull(),
  /** `'day'` | `'month'` — a month-precision panel stores the 1st and is rendered as a month. */
  datePrecision: text('date_precision').notNull().default('day'),
  labName:       text('lab_name'),
  /** `'manual'` | `'extracted'`. A fully manual panel must work with no extraction call at all. */
  source:        text('source').notNull().default('manual'),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:     timestamp('deleted_at', { withTimezone: true }),
})

/**
 * One result. `valueNum` + `valueOperator` rather than a text blob — `<0.2` is a real measurement
 * below the assay's detection limit, and neither `'<0.2'` as text nor `0.2` alone is right.
 *
 * `flagText` is the provider's commentary and is displayed verbatim; **whether the value is out of
 * range is derived from the bounds** by `rangeVerdict`, never read off the flag. The report says
 * *"Normal (athletic)"* on a creatinine inside its range — a clinician's reading, not a boolean.
 */
export const bloodAnalytes = pgTable('blood_analytes', {
  id:            uuid('id').primaryKey().defaultRandom(),
  panelId:       uuid('panel_id').notNull().references(() => bloodPanels.id, { onDelete: 'cascade' }),
  analyteKey:    text('analyte_key').notNull(),
  label:         text('label').notNull(),
  unit:          text('unit'),
  valueNum:      doublePrecision('value_num'),
  /** `'<'` or `'>'` when the result is bounded rather than exact. Applies to the value, not the range. */
  valueOperator: text('value_operator'),
  refLow:        doublePrecision('ref_low'),
  refHigh:       doublePrecision('ref_high'),
  flagText:      text('flag_text'),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.panelId, t.analyteKey)])

/**
 * A rest day the user CHOSE, as opposed to one inferred from a gap in `workout_sessions` (BF-84).
 *
 * The distinction is the whole point: a day with no logged workout is also a day you forgot, were
 * ill, or logged late, and every derived number reads that gap as a *missed* session rather than a
 * taken one. Only a stored row separates the two, and no display logic recovers a distinction that
 * was never written down.
 *
 * Deliberately NOT a row in `day_checkins`: every column there is a self-report scale keyed by
 * `(user_id, log_date, phase)`, and the calibration queries filter on those. A rest choice is not
 * an answer to a check-in question, and putting it there would mean a row with every scale NULL
 * under an invented phase.
 */
export const restDays = pgTable('rest_days', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:      date('date', { mode: 'string' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  /** Un-choosing rest tombstones rather than deleting; re-choosing resurrects the same row. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, t => [unique().on(t.userId, t.date)])

export const dayCheckins = pgTable('day_checkins', {
  id:                uuid('id').primaryKey().defaultRandom(),
  userId:            uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  logDate:           date('log_date', { mode: 'string' }).notNull(),
  phase:             text('phase').notNull().default('evening'),
  physicalTiredness: integer('physical_tiredness'),
  mentalDrain:       integer('mental_drain'),
  barelyMoved:       integer('barely_moved'),
  hydration:         integer('hydration'),
  lateHeavyMeal:     integer('late_heavy_meal'),
  wakeMood:          integer('wake_mood'),
  perceivedRecovery: integer('perceived_recovery'),
  motivation:        integer('motivation'),
  sleepQualityFeel:  integer('sleep_quality_feel'),
  restingSoreness:   integer('resting_soreness'),
  // Replaces motivation going forward (retired in place, same pattern as wakeMood/restingSoreness
  // before it) — a quick illness/context flag, ties into the existing self-reported-sick signal.
  illnessContext:            text('illness_context'),
  // Distinguishes a genuinely-edited scale from an accepted score-derived prefill (Q-113) — a
  // calibration query must filter on these before trusting perceivedRecovery/sleepQualityFeel
  // as real self-report.
  perceivedRecoveryTouched:  boolean('perceived_recovery_touched').notNull().default(false),
  sleepQualityFeelTouched:   boolean('sleep_quality_feel_touched').notNull().default(false),
  // TN-58's comparative self-report (migration 280): 'better' | 'same' | 'worse'. NULL means not
  // answered, and there is deliberately NO DEFAULT — a neutral stored as an answer is the bug
  // TN-57 fixed on the scales above, and this is the question meant to escape it. It needs no
  // `*_touched` twin either: the control has no seeded position that leaving it alone would accept.
  vsNormal:               text('vs_normal'),
  // LB-190. Which question vs_normal answered: 1 "compared to yesterday", 2 "compared to normal".
  vsQuestion:             smallint('vs_question'),
  // LB-198. Did the owner tap the picker? NULL = unknown (rows written before the flag existed).
  vsNormalTouched:        boolean('vs_normal_touched'),
  soreMuscles:       text('sore_muscles').array().notNull().default([]),
  journal:           text('journal'),
  /** Q-387 — "I have finished logging today". NULL means not marked, which the maintenance
   *  calibration reads as EXCLUDED rather than as assumed-complete: the failure mode has to be
   *  "the estimate waits", not "the estimate is quietly wrong". Undo sets it back to NULL. */
  foodLoggingCompletedAt: timestamp('food_logging_completed_at', { withTimezone: true }),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:         timestamp('deleted_at', { withTimezone: true }),
}, t => [unique().on(t.userId, t.logDate, t.phase)])

export const personalRecords = pgTable('personal_records', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  exerciseName: text('exercise_name').notNull(),
  exerciseId:   uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  estimated1rm: doublePrecision('estimated_1rm').notNull(),
  achievedAt:   timestamp('achieved_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.exerciseName)])

/** A starting 1RM the user typed into the program builder — an estimate, deliberately not an
 *  earned record. `personal_records` holds the latter and is written only from logs (Q-5). */
export const exerciseEstimates = pgTable('exercise_estimates', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  exerciseId:   uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  exerciseName: text('exercise_name').notNull(),
  estimated1rm: doublePrecision('estimated_1rm').notNull(),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.exerciseName)])

export const goalRecommendations = pgTable('goal_recommendations', {
  id:                       uuid('id').primaryKey().defaultRandom(),
  userId:                   uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt:                timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  source:                   text('source').notNull(),
  recommendedStepsGoal:     integer('recommended_steps_goal'),
  recommendedCalories:      integer('recommended_calories'),
  recommendedProteinG:      doublePrecision('recommended_protein_g'),
  recommendedCarbsG:        doublePrecision('recommended_carbs_g'),
  recommendedFatG:          doublePrecision('recommended_fat_g'),
  recommendedWaterMl:       integer('recommended_water_ml'),
  recommendedActivityLevel: text('recommended_activity_level'),
  reasoning:                text('reasoning'),
  insights:                 text('insights'),
  dataQualityNote:          text('data_quality_note'),
  status:                   text('status').notNull().default('pending'),
  appliedAt:                timestamp('applied_at', { withTimezone: true }),
  dismissedAt:              timestamp('dismissed_at', { withTimezone: true }),
})

export const mealTypes = pgTable('meal_types', {
  id:            uuid('id').primaryKey().defaultRandom(),
  userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:          text('name').notNull(),
  emoji:         text('emoji').notNull().default('🍽️'),
  sortOrder:     integer('sort_order').notNull().default(0),
  timeStartHour: integer('time_start_hour').notNull().default(0),
  timeEndHour:   integer('time_end_hour').notNull().default(24),
  remindersEnabled: boolean('reminders_enabled').notNull().default(true),
  required:      boolean('required').notNull().default(true),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // Meal types soft-delete (Q-179). `food_logs.meal_type_id` refuses the delete (NO ACTION since
  // #2120, RESTRICT before), so a hard DELETE fails the moment any log — including a soft-deleted
  // one — still points here.
  deletedAt:     timestamp('deleted_at', { withTimezone: true }),
})

export const mealLoggingStatuses = pgTable('meal_logging_statuses', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  mealTypeId: uuid('meal_type_id').notNull().references(() => mealTypes.id, { onDelete: 'cascade' }),
  logDate: date('log_date', { mode: 'string' }).notNull(),
  skipped: boolean('skipped').notNull().default(false),
  explicit: boolean('explicit').notNull().default(false),
  decisionId: uuid('decision_id').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  retired: boolean('retired').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.logDate, t.mealTypeId)])

export const foodItems = pgTable('food_items', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:         text('name').notNull(),
  brand:        text('brand'),
  servingSizeG: doublePrecision('serving_size_g').notNull().default(100),
  calories:     integer('calories').notNull(),
  proteinG:     doublePrecision('protein_g').notNull().default(0),
  carbsG:       doublePrecision('carbs_g').notNull().default(0),
  fatG:         doublePrecision('fat_g').notNull().default(0),
  fiberG:       doublePrecision('fiber_g'),
  sugarG:       doublePrecision('sugar_g'),
  sodiumMg:     doublePrecision('sodium_mg'),
  satFatG:      doublePrecision('sat_fat_g'),
  source:       text('source').notNull().$type<'ai' | 'barcode' | 'manual' | 'text'>(),
  barcode:      text('barcode'),
  region:       text('region').notNull().default('AU'),
  // BF-35 (migration 227). Bytes, not a URL — this table is read local-first and mirrored into
  // on-device SQLite, where a URL renders nothing offline. Capped by FOOD_ITEM_IMAGE_MAX_BYTES.
  imageDataUri: text('image_data_uri'),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // #2417 (migration 202610262031). A tombstone: set when a look-alike is merged into its keeper.
  // The row stays because food_logs / saved_meal_items still point at it on a device that has not
  // synced. NULL is live. Catalog reads leave tombstoned rows out; reads by id do not.
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
})

export const foodLogs = pgTable('food_logs', {
  id:                 uuid('id').primaryKey().defaultRandom(),
  userId:             uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:               text('date').notNull(),
  // #2120: these two and saved_meal_items.food_item_id are NO ACTION DEFERRABLE in the database
  // (Drizzle cannot declare DEFERRABLE). A lone delete of a referenced row is still refused; only
  // account deletion defers the check to COMMIT so its own cascade can finish first.
  mealTypeId:         uuid('meal_type_id').notNull().references(() => mealTypes.id, { onDelete: 'no action' }),
  foodItemId:         uuid('food_item_id').notNull().references(() => foodItems.id, { onDelete: 'no action' }),
  // BF-39 (migration 238). `savedMealId` is WHAT was eaten; `mealGroupId` is WHICH TIME. Two
  // servings of the same meal on one day share the first and must not share the second, so the
  // diary groups on the group and names the group from the meal. `ON DELETE SET NULL` on the FK:
  // deleting a recipe must not erase the history of having eaten it, nor be blocked by it.
  savedMealId:        uuid('saved_meal_id').references(() => savedMeals.id, { onDelete: 'set null' }),
  mealGroupId:        uuid('meal_group_id'),
  // BF-97 (migration 252). A scan's group has no saved meal to be named from, so it carries its
  // own name on every row of the group — a group is the rows sharing an id, there is no group
  // table, and the local store has to render the header with no join available.
  mealGroupName:      text('meal_group_name'),
  quantityMultiplier: doublePrecision('quantity_multiplier').notNull().default(1.0),
  loggedAt:           timestamp('logged_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:          timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:          timestamp('deleted_at', { withTimezone: true }),
})

export const savedMeals = pgTable('saved_meals', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:      text('name').notNull(),
  // How many portions the recipe makes. 1 for an ordinary meal; >1 for a batch (the owner's
  // protein ice cream makes two), so a plan can take one portion instead of the whole tub.
  servings:  doublePrecision('servings').notNull().default(1),
  // A 128x128 WebP thumbnail as a base64 data URI, capped at SAVED_MEAL_IMAGE_MAX_BYTES (Q-396).
  // Not a URL: this row syncs to a phone and has to render offline. Not 5 MB like `users.avatar`:
  // that column never enters the sync delta and this one does.
  imageDataUri: text('image_data_uri'),
  // Issue 2153. Server-only (never synced, never in the payload). False means the one-time
  // history seed of `saved_meal_meal_types` has not looked at this meal; the migration flips every
  // existing row to true and the column defaults to true, so no row created afterwards is ever
  // seeded and the meal's tag set, including a deliberately EMPTY one, is entirely the user's.
  mealTypesSeeded: boolean('meal_types_seeded').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // #4312. Tombstone: a delete sets this, never removes the row, so a queued create or edit from a
  // phone that has not synced cannot bring the meal back. Every reader filters `IS NULL`.
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
})

// BF-11e — which meal types a saved meal is eligible for, so a plan does not put pancakes at dinner.
// `MealType` is reused as the vocabulary rather than a parallel "category": the user already names
// and configures their own types with time windows, and a meal can suit several (a protein shake is
// plausibly Breakfast and Post-Workout).
//
// `meal_types` SOFT-deletes (see its own comment), so a row here can point at a deleted type. That
// is deliberate and handled on READ, not by deleting join rows — restoring a type restores its tags.
export const savedMealMealTypes = pgTable('saved_meal_meal_types', {
  savedMealId: uuid('saved_meal_id').notNull().references(() => savedMeals.id, { onDelete: 'cascade' }),
  mealTypeId:  uuid('meal_type_id').notNull().references(() => mealTypes.id, { onDelete: 'cascade' }),
}, t => [primaryKey({ columns: [t.savedMealId, t.mealTypeId] })])

export const savedMealItems = pgTable('saved_meal_items', {
  id:                 uuid('id').primaryKey().defaultRandom(),
  savedMealId:        uuid('saved_meal_id').notNull().references(() => savedMeals.id, { onDelete: 'cascade' }),
  foodItemId:         uuid('food_item_id').notNull().references(() => foodItems.id, { onDelete: 'no action' }),
  quantityMultiplier: doublePrecision('quantity_multiplier').notNull().default(1.0),
})

// Meal Plan (Q-186, migrations 177-178). `mealPlanVariants` sits between the plan and its meals so
// one plan can carry different macros on training vs rest days; a plan with no split has a single
// variant with dayType 'all'. Which variant applies to a date is resolved from the user's existing
// schedule — there is no second definition of "training day" here.
export const mealPlans = pgTable('meal_plans', {
  id:                   uuid('id').primaryKey().defaultRandom(),
  userId:               uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:                 text('name').notNull(),
  isActive:             boolean('is_active').notNull().default(false),
  mealsPerDay:          integer('meals_per_day').notNull(),
  targetCalories:       integer('target_calories').notNull(),
  targetProteinG:       doublePrecision('target_protein_g').notNull(),
  targetCarbsG:         doublePrecision('target_carbs_g').notNull(),
  targetFatG:           doublePrecision('target_fat_g').notNull(),
  trainingTime:         text('training_time'),
  stores:               jsonb('stores').notNull().default([]),
  excludedFoods:        jsonb('excluded_foods').notNull().default([]),
  restrictionsSnapshot: jsonb('restrictions_snapshot').notNull().default([]),
  avoidNote:            text('avoid_note'),
  generatedAt:          timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
  lastReviewedAt:       timestamp('last_reviewed_at', { withTimezone: true }),
  createdAt:            timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:            timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:            timestamp('deleted_at', { withTimezone: true }),
})

export const mealPlanVariants = pgTable('meal_plan_variants', {
  id:              uuid('id').primaryKey().defaultRandom(),
  mealPlanId:      uuid('meal_plan_id').notNull().references(() => mealPlans.id, { onDelete: 'cascade' }),
  dayType:         text('day_type').notNull(),
  targetCalories:  integer('target_calories').notNull(),
  targetProteinG:  doublePrecision('target_protein_g').notNull(),
  targetCarbsG:    doublePrecision('target_carbs_g').notNull(),
  targetFatG:      doublePrecision('target_fat_g').notNull(),
})

// #2120: every FK here is DEFERRABLE in the database — see the note above `programPhases`.
export const mealPlanMeals = pgTable('meal_plan_meals', {
  id:              uuid('id').primaryKey().defaultRandom(),
  variantId:       uuid('variant_id').notNull().references(() => mealPlanVariants.id, { onDelete: 'cascade' }),
  mealTypeId:      uuid('meal_type_id').references(() => mealTypes.id, { onDelete: 'set null' }),
  savedMealId:     uuid('saved_meal_id').references(() => savedMeals.id, { onDelete: 'set null' }),
  position:        integer('position').notNull(),
  // Denormalised on purpose: the row must stay renderable after its saved meal or meal type is
  // deleted, and the offline mirror needs names and macros rather than ids alone.
  name:            text('name').notNull(),
  notes:           text('notes'),
  targetCalories:  integer('target_calories').notNull(),
  targetProteinG:  doublePrecision('target_protein_g').notNull(),
  targetCarbsG:    doublePrecision('target_carbs_g').notNull(),
  targetFatG:      doublePrecision('target_fat_g').notNull(),
  // A denormalised snapshot in the NutritionIngredient shape, so the plan stays re-scalable and
  // renderable offline without joining food_items (Q-192).
  ingredients:     jsonb('ingredients').notNull().default([]),
  suggestedTime:   text('suggested_time'),
})

// Q-187 phase 2. Only DECLINES live here. "I ate it" stays derivable from the food log itself —
// storing a 'yes' beside it would be two sources of truth for one fact — while "I did not eat it"
// is not derivable at all, because an absent food log is indistinguishable from an unanswered
// prompt. Keeping unconfirmed prefills out of `food_logs` entirely is what stops the day's totals
// counting food nobody ate, without teaching 23 readers a new filter.
export const planMealAnswers = pgTable('plan_meal_answers', {
  id:         uuid('id').primaryKey().defaultRandom(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  planMealId: uuid('plan_meal_id').notNull().references(() => mealPlanMeals.id, { onDelete: 'cascade' }),
  logDate:    date('log_date').notNull(),
  answer:     text('answer').notNull().default('no'),
  answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
  // BF-203a. Set only when `answer = 'estimated'`; a DB constraint enforces the pairing. The bias and
  // basis record how the estimate was made, so it can be explained later without re-deriving it.
  estCalories: integer('est_calories'),
  estProteinG: doublePrecision('est_protein_g'),
  estCarbsG:   doublePrecision('est_carbs_g'),
  estFatG:     doublePrecision('est_fat_g'),
  estBiasKcal: integer('est_bias_kcal'),
  estBasis:    text('est_basis'),
  // Undo is a soft delete: "no" is one mis-tap from losing the meal for the day, and a hard DELETE
  // would never reach a device that has not synced.
  deletedAt:  timestamp('deleted_at', { withTimezone: true }),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

// Seeded global catalogue — no personal data. The per-user selections are in the join below.
export const dietaryRestrictions = pgTable('dietary_restrictions', {
  id:        uuid('id').primaryKey().defaultRandom(),
  code:      text('code').notNull().unique(),
  label:     text('label').notNull(),
  category:  text('category').notNull(),
  synonyms:  jsonb('synonyms').notNull().default([]),
  // Allergy words matched only as a whole word of the food name (#4653): "oat" is not "goat".
  wholeWords: jsonb('whole_words').notNull().default([]),
  sortOrder: integer('sort_order').notNull().default(0),
})

// Per USER, not per plan: an allergy belongs to the person, so every plan inherits it and a new
// plan cannot silently forget it.
export const userDietaryRestrictions = pgTable('user_dietary_restrictions', {
  userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  restrictionId: uuid('restriction_id').notNull().references(() => dietaryRestrictions.id, { onDelete: 'cascade' }),
  severity:      text('severity').notNull().default('avoid'),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.restrictionId] })])

export const nutritionTargets = pgTable('nutrition_targets', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').unique().notNull().references(() => users.id, { onDelete: 'cascade' }),
  calories:  integer('calories'),
  proteinG:  doublePrecision('protein_g'),
  carbsG:    doublePrecision('carbs_g'),
  fatG:      doublePrecision('fat_g'),
  fiberG:    doublePrecision('fiber_g'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const friendships = pgTable('friendships', {
  id:          uuid('id').primaryKey().defaultRandom(),
  requesterId: uuid('requester_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  addresseeId: uuid('addressee_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status:      text('status').notNull(),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.requesterId, t.addresseeId)])

// #4946. A declined friend request: `requesterId` asked, `recipientId` said no, at `declinedAt`. Only
// `sendFriendRequest` reads it, to keep the same person from asking again inside the cool-off. The
// friendship row itself is still deleted on a decline, so no read of `friendships` changes.
export const friendRequestDeclines = pgTable('friend_request_declines', {
  id:          uuid('id').primaryKey().defaultRandom(),
  requesterId: uuid('requester_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  declinedAt:  timestamp('declined_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.requesterId, t.recipientId)])

// #4680. A reaction on a friend's personal record or finished session. `eventId` names a
// `personal_records` or `workout_sessions` row by `eventKind`, so it has no foreign key; the routes
// read it only through the event owner's current events and an accepted friendship.
export const friendReactions = pgTable('friend_reactions', {
  id:           uuid('id').primaryKey().defaultRandom(),
  eventKind:    text('event_kind').notNull(),
  eventId:      uuid('event_id').notNull(),
  fromUserId:   uuid('from_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  toUserId:     uuid('to_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  reactionKind: text('reaction_kind').notNull(),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
}, t => [
  unique('friend_reactions_one_per_kind_key').on(t.eventKind, t.eventId, t.fromUserId, t.reactionKind),
  index('friend_reactions_to_user_idx').on(t.toUserId, t.createdAt),
  index('friend_reactions_from_user_idx').on(t.fromUserId),
  check('friend_reactions_event_kind_check', sql`${t.eventKind} IN ('pr', 'session')`),
  check('friend_reactions_reaction_kind_check', sql`${t.reactionKind} IN ('cheer', 'strong', 'fire')`),
  check('friend_reactions_not_self_check', sql`${t.fromUserId} <> ${t.toUserId}`),
])

// #4694. A 7-day challenge between friends, on one metric. Scores are not stored: they are computed
// on read from each accepted member's finished sessions inside [startsOn, endsOn], dates taken in
// the member's own timezone. `mode` is 'versus' (the API's "compete") or 'team' (#4718), a shared
// weekly `target` that only the group total is measured against; a team week always has a target.
export const friendChallenges = pgTable('friend_challenges', {
  id:        uuid('id').primaryKey().defaultRandom(),
  creatorId: uuid('creator_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  metric:    text('metric').notNull(),
  mode:      text('mode').notNull().default('versus'),
  target:    integer('target'),
  startsOn:  date('starts_on').notNull(),
  endsOn:    date('ends_on').notNull(),
  status:    text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('friend_challenges_creator_idx').on(t.creatorId),
  check('friend_challenges_metric_check', sql`${t.metric} IN ('sessions', 'volume')`),
  check('friend_challenges_mode_check', sql`${t.mode} IN ('versus', 'team')`),
  check('friend_challenges_target_check', sql`${t.target} IS NULL OR ${t.target} > 0`),
  check('friend_challenges_team_target_check', sql`(${t.mode} = 'team') = (${t.target} IS NOT NULL)`),
  check('friend_challenges_status_check', sql`${t.status} IN ('active', 'cancelled')`),
  check('friend_challenges_seven_days_check', sql`${t.endsOn} = ${t.startsOn} + 6`),
])

export const friendChallengeMembers = pgTable('friend_challenge_members', {
  id:          uuid('id').primaryKey().defaultRandom(),
  challengeId: uuid('challenge_id').notNull().references(() => friendChallenges.id, { onDelete: 'cascade' }),
  userId:      uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  slot:        smallint('slot').notNull(),
  state:       text('state').notNull().default('invited'),
  timezone:    text('timezone'),
  invitedAt:   timestamp('invited_at', { withTimezone: true }).notNull().defaultNow(),
  respondedAt: timestamp('responded_at', { withTimezone: true }),
  // When the member accepted. `responded_at` is overwritten by a leave, so a team week reads this to
  // count a member's sessions from the accept and to the leave, never from before it. #4718
  acceptedAt:  timestamp('accepted_at', { withTimezone: true }),
}, t => [
  unique('friend_challenge_members_one_per_user_key').on(t.challengeId, t.userId),
  unique('friend_challenge_members_slot_key').on(t.challengeId, t.slot),
  index('friend_challenge_members_user_idx').on(t.userId),
  check('friend_challenge_members_slot_check', sql`${t.slot} BETWEEN 1 AND 5`),
  check('friend_challenge_members_state_check', sql`${t.state} IN ('invited', 'accepted', 'declined', 'left')`),
  check('friend_challenge_members_accepted_tz_check', sql`${t.state} <> 'accepted' OR ${t.timezone} IS NOT NULL`),
])

// #2300. A trainer is a relationship, not a flag on `users`: `isAdmin` is the operator role and is
// never consulted for this. The friendship handshake with a direction — the trainer requests, the
// trainee accepts, either party revokes. `(A trains B)` and `(B trains A)` are different rows.
// #4877: `kind` is 'trainer', or 'programs' (the trainee side only accepted being sent programs, and
// is nobody's trainee). Set by the request, never written again; every read asks for one kind.
// #4943: a trainer's phone deletes that trainee's notes when `updated_at` moves on an accepted row, so only
// request, accept and revoke may write it: no trigger, backfill or other update of an accepted row.
export const trainerRelationships = pgTable('trainer_relationships', {
  id:        uuid('id').primaryKey().defaultRandom(),
  trainerId: uuid('trainer_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  traineeId: uuid('trainee_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  status:    text('status').notNull(),
  kind:      text('kind').notNull().default('trainer'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('trainer_relationships_pair_kind_key').on(t.trainerId, t.traineeId, t.kind),
  check('trainer_relationships_kind_check', sql`${t.kind} IN ('trainer', 'programs')`),
  index('trainer_relationships_trainee_idx').on(t.traineeId),
  check('trainer_relationships_status_check', sql`${t.status} IN ('pending', 'accepted', 'revoked')`),
  check('trainer_relationships_not_self_check', sql`${t.trainerId} <> ${t.traineeId}`),
])

// Provenance only: which program a trainer built for which trainee. The program is the trainee's
// own row, so deleting it or revoking the relationship never changes the program itself.
export const trainerProgramAssignments = pgTable('trainer_program_assignments', {
  id:             uuid('id').primaryKey().defaultRandom(),
  relationshipId: uuid('relationship_id').notNull().references(() => trainerRelationships.id, { onDelete: 'cascade' }),
  programId:      uuid('program_id').notNull().unique().references(() => programs.id, { onDelete: 'cascade' }),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('trainer_program_assignments_relationship_idx').on(t.relationshipId)])

export const seasons = pgTable('seasons', {
  id:        uuid('id').primaryKey().defaultRandom(),
  label:     text('label').notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  endDate:   date('end_date', { mode: 'string' }).notNull(),
})

export const seasonResults = pgTable('season_results', {
  id:         uuid('id').primaryKey().defaultRandom(),
  seasonId:   uuid('season_id').notNull().references(() => seasons.id, { onDelete: 'cascade' }),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  rank:       integer('rank').notNull(),
  sessions:   integer('sessions').notNull().default(0),
  volumeKg:   doublePrecision('volume_kg').notNull().default(0),
  badgeLabel: text('badge_label').notNull(),
}, t => [unique().on(t.seasonId, t.userId)])

// BF-33: clinically measured resting metabolic rate (indirect calorimetry). Its own table rather
// than a `body_metrics` column because a second test must sit BESIDE the first — see migration 225.
export const measuredRmr = pgTable('measured_rmr', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  measuredOn:     date('measured_on', { mode: 'string' }).notNull(),
  rmrKcal:        integer('rmr_kcal').notNull(),
  // The load-bearing column: it is what lets the measurement be re-scaled to today's body instead
  // of expiring on a date (`personalRmr`). Nullable — a provider may report a rate and no comp.
  ffmKgAtTest:    doublePrecision('ffm_kg_at_test'),
  weightKgAtTest: doublePrecision('weight_kg_at_test'),
  method:         text('method'),
  provider:       text('provider'),
  notes:          text('notes'),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.measuredOn)])

/**
 * A DEXA scan (BF-41 / BF-2, migration 240).
 *
 * Written from the real Hologic Horizon A printout recorded, de-identified, in
 * `docs/clinical-baseline-2026-08-27.md` — BF-41's own rule is that a schema invented from a
 * description silently drops the field that turns out to matter. **Every field is kept** (BF-43),
 * including the indices and reference populations nothing reads yet.
 *
 * Typed columns, not JSONB, following `measuredRmr`: BF-2's calibration and BF-33's precedence rule
 * both do arithmetic on named columns.
 *
 * **No source document is stored, deliberately.** The report carries a name, a date of birth and a
 * patient reference; none of that has a column here and none should be added.
 */
export const dexaScans = pgTable('dexa_scans', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  userId:                 uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  scannedOn:              date('scanned_on', { mode: 'string' }).notNull(),

  // Two scans are only comparable on the same machine and analysis version.
  manufacturer:           text('manufacturer'),
  model:                  text('model'),
  serialNumber:           text('serial_number'),
  scanType:               text('scan_type'),
  analysisVersion:        text('analysis_version'),
  providerScanId:         text('provider_scan_id'),

  // The subject as the scan measured them, not as the app knows them today.
  heightCm:               doublePrecision('height_cm'),
  weightKg:               doublePrecision('weight_kg'),
  ageYears:               integer('age_years'),
  bmi:                    doublePrecision('bmi'),

  totalBmd:               doublePrecision('total_bmd'),
  tScore:                 doublePrecision('t_score'),
  zScore:                 doublePrecision('z_score'),
  totalBmcG:              doublePrecision('total_bmc_g'),
  bmdPrecisionCvPct:      doublePrecision('bmd_precision_cv_pct'),

  // Masses in GRAMS, as the report prints them.
  fatG:                   doublePrecision('fat_g'),
  leanG:                  doublePrecision('lean_g'),
  /** Lean + BMC — the FFM BF-33's Cunningham comparison needs. */
  leanPlusBmcG:           doublePrecision('lean_plus_bmc_g'),
  totalMassG:             doublePrecision('total_mass_g'),
  /** BF-2 pairs this with the same day's scale reading. */
  pctFat:                 doublePrecision('pct_fat'),
  /** Percentiles, not percentages. */
  pctFatYoungNormal:      integer('pct_fat_young_normal'),
  pctFatAgeMatched:       integer('pct_fat_age_matched'),
  androidPctFat:          doublePrecision('android_pct_fat'),
  gynoidPctFat:           doublePrecision('gynoid_pct_fat'),

  fatMassHeight2:         doublePrecision('fat_mass_height2'),
  androidGynoidRatio:     doublePrecision('android_gynoid_ratio'),
  pctFatTrunkLegs:        doublePrecision('pct_fat_trunk_legs'),
  trunkLimbFatMassRatio:  doublePrecision('trunk_limb_fat_mass_ratio'),
  vatMassG:               doublePrecision('vat_mass_g'),
  vatVolumeCm3:           doublePrecision('vat_volume_cm3'),
  vatAreaCm2:             doublePrecision('vat_area_cm2'),

  leanHeight2:            doublePrecision('lean_height2'),
  appendicularLeanHeight2: doublePrecision('appendicular_lean_height2'),

  /** A score without its reference population is not comparable to anything. */
  boneReference:          text('bone_reference'),
  bodyCompReference:      text('body_comp_reference'),

  /** 'manual' typed by hand, or 'extracted' read off a document AND confirmed. Never a model's
   *  unconfirmed output — the confirm step is what makes it one of these two. */
  source:                 text('source').notNull().default('manual').$type<'manual' | 'extracted'>(),
  notes:                  text('notes'),

  createdAt:              timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:              timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.scannedOn)])

/**
 * The per-region rows the printout carries — a child table because a region set is N ROWS and not
 * N columns, the same reasoning BF-41 gives for a blood panel's analytes, and the reason a twelfth
 * region later is a data change rather than a migration.
 *
 * **`subtotal` and `total` are AGGREGATES**, printed alongside the regions rather than being further
 * body parts. Anything summing this table must exclude them.
 */
export const dexaScanRegions = pgTable('dexa_scan_regions', {
  id:       uuid('id').primaryKey().defaultRandom(),
  scanId:   uuid('scan_id').notNull().references(() => dexaScans.id, { onDelete: 'cascade' }),
  region:   text('region').notNull(),
  bmd:      doublePrecision('bmd'),
  bmcG:     doublePrecision('bmc_g'),
  areaCm2:  doublePrecision('area_cm2'),
}, t => [unique().on(t.scanId, t.region)])

export const errorEvents = pgTable('error_events', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  source:    text('source').notNull(), // 'client' | 'server'
  message:   text('message').notNull(),
  stack:     text('stack'),
  url:       text('url'),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// App-load observability (BF-19) — one row per navigation, written best-effort by
// lib/app-load-metrics.ts. Higher volume than `error_events` by construction, so it has its own
// table and its own prune. See migration 229 for why `cold` is load-bearing.
export const appLoadMetrics = pgTable('app_load_metrics', {
  id:              uuid('id').primaryKey().defaultRandom(),
  userId:          uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  route:           text('route').notNull(),
  responseStartMs: integer('response_start_ms'),
  domContentMs:    integer('dom_content_ms'),
  totalMs:         integer('total_ms').notNull(),
  cold:            boolean('cold').notNull(),
  buildId:         text('build_id'),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// AI call observability — one row per @ai-sdk/google model call (metadata only,
// written best-effort by lib/ai/instrument.ts). See migration 136.
/** BF-199 Phase 1 — the given prescription beside the rules prescriber's, per model call. Evidence only. */
export const prescriptionShadow = pgTable('prescription_shadow', {
  id:               uuid('id').primaryKey().defaultRandom(),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  programSessionId: uuid('program_session_id').references(() => programSessions.id, { onDelete: 'set null' }),
  modelPhase:       text('model_phase').notNull(),
  modelPhaseAction: text('model_phase_action').notNull(),
  finalPhase:       text('final_phase').notNull(),
  finalPhaseAction: text('final_phase_action').notNull(),
  rows:             jsonb('rows').notNull(),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const aiCallLog = pgTable('ai_call_log', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  section:      text('section').notNull(),
  model:        text('model').notNull(),
  inputTokens:  integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  totalTokens:  integer('total_tokens'),
  latencyMs:    integer('latency_ms'),
  /** True for `ok` and `stopped`, false for `failed`: what readers that predate `outcome` know. */
  ok:           boolean('ok').notNull(),
  /** #4474 (migration 202612101635). `ok`, `failed` or `stopped` (the person left; usually no
   *  token counts). A CHECK holds it to those three. */
  outcome:      text('outcome').notNull().default('ok'),
  fingerprint:  text('fingerprint'),
  /** BF-4 (migration 208). The request payload the call carried, for the shapes that have one —
   *  `latency_ms` is the MODEL's time, and the leg the owner reported as slow is the one before it.
   *  Null, not 0, where a shape has no payload. */
  payloadBytes: integer('payload_bytes'),
  /** Q-295 (migration 222). Input tokens the PROVIDER served from its own cache. Gemini 3.x caches
   *  implicitly by default, so this is how you tell whether prompt caching is already happening
   *  before adding an explicit cache on top. NULL (not 0) where the call predates the column or the
   *  provider reported nothing — a miss is 0 and is a different fact. */
  cachedInputTokens: integer('cached_input_tokens'),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * #2381 (migration 202610071523). One row per maintenance action an agent (or the owner) ran.
 * **Append-only**: inserted `running`, finished once, never deleted or rewritten; a trigger in the
 * migration enforces that, so it is not visible here. `targetUserId` is the account the job ran on
 * (NULL = global) and is SET NULL on account deletion, so the record survives unlinked.
 * `parameters` is redacted by the repository and never holds a secret or personal data.
 */
export const agentActionLog = pgTable('agent_action_log', {
  id:           uuid('id').primaryKey().defaultRandom(),
  job:          text('job').notNull(),                 // stable id from docs/admin-actions.md
  parameters:   jsonb('parameters').notNull().default(sql`'{}'::jsonb`),
  actor:        text('actor').notNull(),               // agent name, or 'owner'
  approvalRef:  text('approval_ref'),
  targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'set null' }),
  startedAt:    timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt:   timestamp('finished_at', { withTimezone: true }),
  outcome:      text('outcome').notNull().default('running'), // running | succeeded | failed | refused
  affectedRows: bigint('affected_rows', { mode: 'number' }),
  daysMoved:    integer('days_moved'),
  error:        text('error'),
}, (t) => ([
  index('agent_action_log_started_idx').on(t.startedAt),
  index('agent_action_log_job_started_idx').on(t.job, t.startedAt),
  check('agent_action_log_outcome_check', sql`${t.outcome} IN ('running', 'succeeded', 'failed', 'refused')`),
  check('agent_action_log_finished_check', sql`(${t.outcome} = 'running') = (${t.finishedAt} IS NULL)`),
]))

export const feedbackSubmissions = pgTable('feedback_submissions', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type:           text('type').notNull(),
  title:          text('title').notNull(),
  description:    text('description'),
  screenshotData: text('screenshot_data'),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const injuries = pgTable('injuries', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  muscleName:   text('muscle_name').notNull(),
  notes:        text('notes'),
  severity:     text('severity').notNull(),
  startedDate:  date('started_date', { mode: 'string' }).notNull(),
  resolvedDate: date('resolved_date', { mode: 'string' }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
})

export const supplements = pgTable('supplements', {
  id:              uuid('id').primaryKey().defaultRandom(),
  userId:          uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:            text('name').notNull(),
  /** Free text ("2 mg", "1 scoop"). Kept as the display fallback for rows that predate the
   *  structured pair below — BF-3 replaces nothing here, it adds a second way to say the dose. */
  dose:            text('dose'),
  defaultAmount:   doublePrecision('default_amount'),
  unit:            text('unit'),
  /**
   * The presence window (BF-69, migration 254). A date OUTSIDE it is a TRUE ZERO — the substance
   * was not being taken. A date INSIDE it with no contribution is UNKNOWN, and must be excluded
   * from an aggregate rather than counted as 0: today a row exists only on days something was
   * logged, so "did not take it" and "forgot to log it" are otherwise the same absence, and a run
   * of forgotten days read as zeros invents an effect.
   *
   * Both ends nullable: an open-ended course has no `stoppedOn`, and a substance nobody has dated
   * says nothing rather than claiming a window.
   */
  startedOn:       date('started_on', { mode: 'string' }),
  stoppedOn:       date('stopped_on', { mode: 'string' }),
  /** "Ask me when logging" — the variable-dose half. Creatine is 5 g every time; a titrating drug
   *  is not, and its whole story is the number changing week to week. One flag, not a second flow. */
  dosePrompt:      boolean('dose_prompt').notNull().default(false),
  reminderEnabled: boolean('reminder_enabled').notNull().default(false),
  reminderTime:    text('reminder_time'),
  sortOrder:       integer('sort_order').notNull().default(0),
  active:          boolean('active').notNull().default(true),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:       timestamp('deleted_at', { withTimezone: true }),
})

export const supplementLogs = pgTable('supplement_logs', {
  id:           uuid('id').primaryKey().defaultRandom(),
  supplementId: uuid('supplement_id').notNull().references(() => supplements.id, { onDelete: 'cascade' }),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  logDate:      date('log_date', { mode: 'string' }).notNull(),
  /**
   * The dose AS IT READ when this was logged (BF-3, migration 244).
   *
   * Without these, editing `supplements.dose` rewrites history — titrate 2 mg → 4 mg and every past
   * log retroactively reads 4 mg, which for a drug whose story is its escalation schedule destroys
   * the one thing that cannot be reconstructed.
   *
   * `doseText` is the free-text snapshot and is what makes this work for supplements that were never
   * given a numeric amount, i.e. all of them today. `amount`/`unit` are what a correlation against
   * resting HR needs, since an exposure variable has to be a number on a date.
   */
  amount:       doublePrecision('amount'),
  unit:         text('unit'),
  doseText:     text('dose_text'),
  /**
   * WHERE THIS CONTRIBUTION CAME FROM (BF-69, migration 254) — `'manual'` | `'meal'`.
   *
   * A row is one ACT of taking something, not one day. Two doses on a day are independent events
   * that ADD, so the old `unique (supplement_id, log_date)` is gone: under it a meal carrying
   * creatine and a hand-tick on the supplements page were last-writer-wins, and unticking wiped
   * the day whoever had written it.
   *
   * What replaced it is a PARTIAL unique index over `source = 'manual' AND deleted_at IS NULL`
   * only, so meal contributions stay unconstrained (the same meal logged twice is two doses,
   * correctly) while the page's tick stays idempotent under a double-tap or an outbox replay.
   */
  source:       text('source').notNull().default('manual'),
  /** The `food_logs` row a `'meal'` contribution came from. Not an FK on purpose — the meal path
   *  resolves its own contribution by this id, and an FK would turn a hard delete of a log into a
   *  cascade over exposure history. */
  sourceRef:    uuid('source_ref'),
  /**
   * WHEN the dose was actually taken (OR-102a, migration 267).
   *
   * `logDate` is a DATE and always was, so "correlate sleep and heart rate against the dose" had no
   * time to correlate against. It is also the only variable that separates dose from cumulative
   * level on a titration — those two rise together across weeks, but hours-since-dose varies WITHIN
   * a week at a held dose, and that is the one contrast the schedule does not confound.
   *
   * Nullable, and it stays nullable. Every row predating this has no time, and defaulting them to
   * midnight or `createdAt` would manufacture data points for exactly the analysis this exists to
   * make possible.
   */
  takenAt:      timestamp('taken_at', { withTimezone: true }),
  /**
   * The RECONSTITUTION AS IT WAS when this was logged (OR-102a) — BF-3's dose freezing one layer up.
   *
   * `amount`/`unit` freeze the milligrams. These freeze what turns milligrams into syringe units.
   * Mix the next vial at a different water volume and the same mg becomes a different number of
   * units: the stored mg stays correct while a historical "15 units" silently starts reading wrong.
   *
   * Three numbers rather than a `vialId` FK deliberately — an FK points at a row that can be edited
   * afterwards, which is the rewrite this is here to prevent.
   */
  vialStrengthMg: doublePrecision('vial_strength_mg'),
  vialWaterMl:    doublePrecision('vial_water_ml'),
  vialUnitsPerMl: doublePrecision('vial_units_per_ml'),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
})

/**
 * One reconstituted vial (OR-102a, migration 267).
 *
 * **Concentration is derived, never stored.** `strengthMg / waterMl` is mg per ml; a stored
 * concentration is a third number that can disagree with the two it came from, and the first time
 * it does nothing says which is right.
 *
 * `syringeUnitsPerMl` is stored rather than assumed 100 because a barrel that is not U-100 is a
 * real possibility, and a wrong assumption here is a wrong dose.
 *
 * The newest un-deleted vial per supplement is the sticky default: reconstitution is stable in
 * practice — one vial is used for weeks — so opening a new one is an explicit act rather than a
 * form to refill at every dose.
 */
export const supplementVials = pgTable('supplement_vials', {
  id:                uuid('id').primaryKey().defaultRandom(),
  userId:            uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  supplementId:      uuid('supplement_id').notNull().references(() => supplements.id, { onDelete: 'cascade' }),
  strengthMg:        doublePrecision('strength_mg').notNull(),
  waterMl:           doublePrecision('water_ml').notNull(),
  syringeUnitsPerMl: doublePrecision('syringe_units_per_ml').notNull().default(100),
  openedOn:          date('opened_on', { mode: 'string' }).notNull(),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:         timestamp('deleted_at', { withTimezone: true }),
})

export const sessionPeriodization = pgTable('session_periodization', {
  id:                       uuid('id').primaryKey().defaultRandom(),
  userId:                   uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  programSessionId:         uuid('program_session_id').notNull().references(() => programSessions.id, { onDelete: 'cascade' }),

  phase:                    text('phase').notNull().default('baseline'),
  // 'baseline' | 'accumulation' | 'intensification' | 'realisation' | 'deload'
  phaseStartedAt:           timestamp('phase_started_at', { withTimezone: true }).notNull().defaultNow(),
  sessionsInPhase:          integer('sessions_in_phase').notNull().default(0),
  baselineComplete:         boolean('baseline_complete').notNull().default(false),
  baseline1rm:              jsonb('baseline_1rm').notNull().default({}),
  // { "<session_exercise_id UUID>": { kg: number, source: "amrap" | "personal_record" | "existing" | "estimate" } }

  prescription:                 jsonb('prescription'),
  prescriptionGeneratedAt:      timestamp('prescription_generated_at', { withTimezone: true }),
  prescriptionExpiresAt:        timestamp('prescription_expires_at', { withTimezone: true }),
  prescriptionStatus:           text('prescription_status').notNull().default('none'),
  // 'none' | 'pending' | 'accepted' | 'auto_applied' | 'dismissed' | 'consumed'
  lastSessionRanPrescription:   boolean('last_session_ran_prescription'),

  pendingTransition:            jsonb('pending_transition'),
  // { newPhase, reasoning, urgency } or null
  preEmergencyDeloadPhase:      text('pre_emergency_deload_phase'),

  updatedAt:                timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.programSessionId)])

export const programVolumeTargets = pgTable('program_volume_targets', {
  id:                 uuid('id').primaryKey().defaultRandom(),
  programId:          uuid('program_id').notNull().references(() => programs.id, { onDelete: 'cascade' }),
  muscleGroup:        text('muscle_group').notNull(),
  targetSetsPerWeek:  integer('target_sets_per_week').notNull(),
}, t => [unique().on(t.programId, t.muscleGroup)])

// ── Native app sign-in ────────────────────────────────────────────────────────

/**
 * #2076 (migration 202610071636). Refresh tokens for the native app's own short-lived sign-in
 * token, one `familyId` per sign-in on one device. **Only the SHA-256 of each token is stored**
 * (`tokenHash`, 64 lowercase hex): the token is shown to the app once and never kept. Rotated on
 * every use (`rotatedAt` + `replacedBy`); a rotated token presented again revokes its family.
 * Server-only, not exported, `tokenHash` withheld from claude_ro. Read and written only through
 * `slices/native-refresh-tokens.ts`.
 */
export const nativeRefreshTokens = pgTable('native_refresh_tokens', {
  id:            uuid('id').primaryKey().defaultRandom(),
  userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash:     text('token_hash').notNull(),
  familyId:      uuid('family_id').notNull(),
  deviceLabel:   text('device_label').notNull(),
  deviceId:      text('device_id'),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt:    timestamp('last_used_at', { withTimezone: true }),
  expiresAt:     timestamp('expires_at', { withTimezone: true }).notNull(),
  rotatedAt:     timestamp('rotated_at', { withTimezone: true }),
  replacedBy:    uuid('replaced_by').references((): AnyPgColumn => nativeRefreshTokens.id, { onDelete: 'set null' }),
  revokedAt:     timestamp('revoked_at', { withTimezone: true }),
  revokedReason: text('revoked_reason'),
}, (t) => ([
  unique('native_refresh_tokens_token_hash_key').on(t.tokenHash),
  index('native_refresh_tokens_user_idx').on(t.userId),
  index('native_refresh_tokens_family_idx').on(t.familyId),
  index('native_refresh_tokens_active_idx').on(t.userId, t.expiresAt).where(sql`revoked_at IS NULL AND rotated_at IS NULL`),
  check('native_refresh_tokens_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('native_refresh_tokens_device_label_check', sql`char_length(${t.deviceLabel}) BETWEEN 1 AND 80 AND btrim(${t.deviceLabel}) <> ''`),
  check('native_refresh_tokens_device_id_check', sql`${t.deviceId} IS NULL OR ${t.deviceId} ~ '^[A-Za-z0-9_-]{8,64}$'`),
  check('native_refresh_tokens_expiry_check', sql`${t.expiresAt} > ${t.createdAt} AND ${t.expiresAt} <= ${t.createdAt} + interval '90 days'`),
  check('native_refresh_tokens_revoked_check', sql`(${t.revokedAt} IS NULL) = (${t.revokedReason} IS NULL)`),
  check('native_refresh_tokens_revoked_reason_check', sql`${t.revokedReason} IN ('user', 'sign_out', 'rotation_reuse', 'password_change', 'admin', 'account_deactivated')`),
  check('native_refresh_tokens_replaced_check', sql`${t.replacedBy} IS NULL OR (${t.rotatedAt} IS NOT NULL AND ${t.replacedBy} <> ${t.id})`),
]))

// ── Assistant keys (#5019) ───────────────────────────────────────────────────
// The hash and name CHECKs live in the migration with the rest of the constraints.

export const assistantKeys = pgTable('assistant_keys', {
  id:         uuid('id').primaryKey().defaultRandom(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name:       text('name').notNull(),
  keyHash:    text('key_hash').notNull(),
  last4:      text('last4').notNull(),
  areas:      text('areas').array().notNull(),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt:  timestamp('expires_at', { withTimezone: true }),
  revokedAt:  timestamp('revoked_at', { withTimezone: true }),
}, (t) => ([
  unique('assistant_keys_key_hash_key').on(t.keyHash),
  index('assistant_keys_user_idx').on(t.userId),
  check('assistant_keys_key_hash_check', sql`${t.keyHash} ~ '^[0-9a-f]{64}$'`),
  check('assistant_keys_last4_check', sql`${t.last4} ~ '^[A-Za-z0-9_-]{4}$'`),
  check('assistant_keys_name_check', sql`char_length(${t.name}) BETWEEN 1 AND 80 AND btrim(${t.name}) <> ''`),
  check('assistant_keys_areas_check', sql`cardinality(${t.areas}) >= 1 AND (${t.areas} <@ ARRAY['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries']::text[] OR ${t.areas} = ARRAY['food_totals']::text[])`),
  check('assistant_keys_expiry_check', sql`${t.expiresAt} IS NULL OR ${t.expiresAt} > ${t.createdAt}`),
]))

// ── Oura Ring ─────────────────────────────────────────────────────────────────

export const ouraTokens = pgTable('oura_tokens', {
  userId:              uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  personalAccessToken: text('personal_access_token'),
  accessToken:         text('access_token'),
  refreshToken:        text('refresh_token'),
  expiresAt:           timestamp('expires_at', { withTimezone: true }),
  scope:               text('scope'),
  ouraUserId:          text('oura_user_id').unique(),  // Oura's own user ID — used for webhook lookup
  webhookSigningKey:   text('webhook_signing_key'),    // HMAC key from Oura webhook subscription response
  // #3204: when Oura refused the grant (`invalid_grant`, or a fresh token refused). Cleared by new tokens.
  reauthRequiredAt:    timestamp('reauth_required_at', { withTimezone: true }),
  // #2861: the last verified webhook event for this user, and the last Oura data written for them.
  lastWebhookAt:       timestamp('last_webhook_at', { withTimezone: true }),
  lastDataAt:          timestamp('last_data_at', { withTimezone: true }),
  createdAt:           timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:           timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const ouraDaily = pgTable('oura_daily', {
  id:     uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:   date('date', { mode: 'string' }).notNull(),

  // Readiness
  readinessScore:            integer('readiness_score'),
  temperatureDeviation:      doublePrecision('temperature_deviation'),
  temperatureTrendDeviation: doublePrecision('temperature_trend_deviation'),
  readinessContributors:     jsonb('readiness_contributors'),

  // Sleep score
  sleepScore:        integer('sleep_score'),
  sleepContributors: jsonb('sleep_contributors'),

  // Activity
  activityScore:             integer('activity_score'),
  activeCalories:            integer('active_calories'),
  totalCalories:             integer('total_calories'),
  equivalentWalkingDistance: integer('equivalent_walking_distance'),
  highActivityTimeSec:       integer('high_activity_time_sec'),
  mediumActivityTimeSec:     integer('medium_activity_time_sec'),
  lowActivityTimeSec:        integer('low_activity_time_sec'),
  sedentaryTimeSec:          integer('sedentary_time_sec'),
  nonWearTimeSec:            integer('non_wear_time_sec'),
  activityContributors:      jsonb('activity_contributors'),
  // migration 112
  restingTimeSec:              integer('resting_time_sec'),
  avgMetMinutes:                doublePrecision('avg_met_minutes'),
  highActivityMetMinutes:       doublePrecision('high_activity_met_minutes'),
  mediumActivityMetMinutes:     doublePrecision('medium_activity_met_minutes'),
  lowActivityMetMinutes:        doublePrecision('low_activity_met_minutes'),

  // Daily stress (GET /v2/usercollection/daily_stress)
  stressHigh:    integer('stress_high'),    // seconds in high stress (spec `PublicDailyStress`)
  recoveryHigh:  integer('recovery_high'),  // seconds in high recovery
  daySummary:    text('day_summary'),       // 'restored'|'normal'|'stressful' (spec `PublicDailyStressSummary`)

  // VO2 Max (GET /v2/usercollection/vO2_max) — Ring 4+ / Ring 5
  vo2Max:        doublePrecision('vo2_max'),  // ml/kg/min

  // Cardiovascular age (GET /v2/usercollection/daily_cardiovascular_age)
  vascularAge:         integer('vascular_age'),          // years [18, 100]
  pulseWaveVelocity:   doublePrecision('pulse_wave_velocity'), // m/s

  // Daily resilience (GET /v2/usercollection/daily_resilience)
  resilienceLevel:        text('resilience_level'),       // 'limited'|'adequate'|'solid'|'strong'|'exceptional' (spec `LongTermResilienceLevel`)
  resilienceContributors: jsonb('resilience_contributors'), // { sleep_recovery, daytime_recovery, stress }

  // sleep_time endpoint (GET /v2/usercollection/sleep_time) — migration 090
  // Units differ by row age: the 3 rows written before the re-key hold seconds; every row since
  // (`sleep_time` via the connector, #3077) holds minutes from the day's local midnight. The one reader,
  // the readiness payload, gates on `isPreRekey`, so the old rows are never read as minutes.
  recommendedBedtimeStart: integer('recommended_bedtime_start'),
  recommendedBedtimeEnd:   integer('recommended_bedtime_end'),
  sleepTimeStatus:         text('sleep_time_status'),
  sleepTimeRecommendation: text('sleep_time_recommendation'),

  // Breathing disturbance index (from GET /v2/usercollection/daily_spo2) — migration 106
  breathingDisturbanceIndex: doublePrecision('breathing_disturbance_index'),

  sourceMap: jsonb('source_map').$type<Record<string, string>>(),   // per-field provenance (migration 120)
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.date)])

// #2079 (migration 202610071656): keyed on (user_id, timestamp), the index every read and upsert
// uses. `id` is kept and still emitted by the full export, but has no index: nothing looks a row up
// by it, and the surrogate key it used to carry was never scanned once.
export const ouraHeartrate = pgTable('oura_heartrate', {
  id:        uuid('id').notNull().defaultRandom(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  timestamp: timestamp('timestamp', { withTimezone: true }).notNull(),
  bpm:       integer('bpm').notNull(),
  source:    text('source'),
  // #2982 (migration 202610180038) — Oura Cloud's own label for the sample (`awake`, `rest`, `sleep`,
  // `workout`, `live`, `session`; spec `PublicHeartRateSource`). `source` above stays our provenance,
  // which the source ladder ranks on.
  context:   text('context'),
  // migration 130 (Phase-2 B1) — cursor for the dedicated Track-B timeseries backup sync.
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ name: 'oura_heartrate_pkey', columns: [t.userId, t.timestamp] }),
  // #3793 (migration 202611150713): the "is this source connected" probes in `getRecentSourceFacts`.
  index('oura_heartrate_user_source_ts_idx').on(t.userId, t.source, t.timestamp),
])

// Server mirror of the on-device `oura_bucket` coarse-tier RRD trend ladder (migration 137,
// Phase-2 B1). Durable backup destination for Track-B — device-computed, never server-computed.
// Coarse tiers are forever-retained (no prune). Keyed `(user_id, tier, bucket_start_ms)`.
export const ouraBucket = pgTable('oura_bucket', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tier:           text('tier').notNull(),
  bucketStartMs:  bigint('bucket_start_ms', { mode: 'number' }).notNull(),
  bucketStartDs:  bigint('bucket_start_ds', { mode: 'number' }).notNull(),
  localDate:      date('local_date', { mode: 'string' }).notNull(),
  hrMean:         doublePrecision('hr_mean'),
  hrMin:          doublePrecision('hr_min'),
  hrMax:          doublePrecision('hr_max'),
  hrvRmssdMs:     doublePrecision('hrv_rmssd_ms'),
  spo2Pct:        doublePrecision('spo2_pct'),
  perfusionIndex: doublePrecision('perfusion_index'),
  skinTempC:      doublePrecision('skin_temp_c'),
  metMean:        doublePrecision('met_mean'),
  metMinutes:     doublePrecision('met_minutes'),
  motionMad:      doublePrecision('motion_mad'),
  ibiMs:          text('ibi_ms'),
  sampleCount:    integer('sample_count'),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.tier, t.bucketStartMs)])

// Server-side rollup cache of per-day time-in-HR-zone, derived from oura_heartrate (migration 129).
// NOT an offline-first user-write domain — recomputed on read (reconcile), never synced to the local
// store. One row per (user, local date).
export const dailyZoneMinutes = pgTable('daily_zone_minutes', {
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day:        date('day', { mode: 'string' }).notNull(),
  zone1Sec:   integer('zone1_sec').notNull().default(0),
  zone2Sec:   integer('zone2_sec').notNull().default(0),
  zone3Sec:   integer('zone3_sec').notNull().default(0),
  zone4Sec:   integer('zone4_sec').notNull().default(0),
  zone5Sec:   integer('zone5_sec').notNull().default(0),
  // Zone profile the split was computed under (migration 134). A mismatch vs the
  // current profile is a cache miss for days still inside HR retention (J-2/H-4).
  maxHr:      integer('max_hr'),
  restingHr:  integer('resting_hr'),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.day] })])

// Per-workout HR summary snapshot (migration 135, review H-3 / Lever W). Durable Tier-2 record of
// avg/peak/HRR1/workout-HRV, computed on first ready recap view and persisted, so old recaps keep
// their numbers after the 180d oura_heartrate / 90d rr_intervals prunes thin the raw series. Keyed
// by workout session; server-derived, not an offline-first sync domain.
export const workoutHrStats = pgTable('workout_hr_stats', {
  workoutSessionId: uuid('workout_session_id').primaryKey().references(() => workoutSessions.id, { onDelete: 'cascade' }),
  userId:           uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  avgBpm:           integer('avg_bpm'),
  peakBpm:          integer('peak_bpm'),
  hrr1Best:         integer('hrr1_best'),
  workoutHrvMs:     integer('workout_hrv_ms'),
  readingsCount:    integer('readings_count').notNull().default(0),
  source:           text('source'),
  computedAt:       timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  // #3150: the calorie gate's #2437 density verdict over the session's own series, frozen by the HR
  // prune just before it deletes that series, so the gate survives the 180-day prune. Null = not
  // judged: the prune has not reached the session yet, or there was no reading to judge. A frozen
  // `true` for a source the rule does not gate today stays `true` if that source is gated later
  // (#3114): the series it would be re-judged on is gone. Drizzle's INSERT names this column
  // (as `default`), so snapshot writes need the migration applied.
  hrDense:          boolean('hr_dense'),
})

// Per-SET HR metric snapshot (migration 139, plan 2026-07-21-per-set-hr-metrics). Sibling of
// workout_hr_stats: the durable per-set record of peak/avg HR, the drop-during-rest curve, and the
// three time-to-recover models, computed on first recap view (and by the admin backfill) so per-set /
// per-exercise HR trends survive the 180d oura_heartrate prune. Trend dimensions (exercise/phase/%1RM)
// are denormalised for single-table trend scans. Server-derived; not an offline-sync domain.
export const setHrStats = pgTable('set_hr_stats', {
  setLogId:          uuid('set_log_id').primaryKey().references(() => setLogs.id, { onDelete: 'cascade' }),
  userId:            uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workoutSessionId:  uuid('workout_session_id').notNull().references(() => workoutSessions.id, { onDelete: 'cascade' }),
  exerciseLogId:     uuid('exercise_log_id').references(() => exerciseLogs.id, { onDelete: 'cascade' }),
  exerciseId:        uuid('exercise_id'),
  exerciseName:      text('exercise_name').notNull(),
  phaseType:         text('phase_type'),
  setNumber:         integer('set_number').notNull(),
  intensityPct:      doublePrecision('intensity_pct'),
  plannedPct:        doublePrecision('planned_pct'),
  plannedReps:       integer('planned_reps'),
  restTakenSec:      integer('rest_taken_sec'),
  plannedRestSec:    integer('planned_rest_sec'),
  loggedAt:          timestamp('logged_at', { withTimezone: true }),
  peakBpm:           integer('peak_bpm'),
  avgBpm:            integer('avg_bpm'),
  bpmAtEnd:          integer('bpm_at_end'),
  drop30s:           integer('drop_30s'),
  drop60s:           integer('drop_60s'),
  drop90s:           integer('drop_90s'),
  drop120s:          integer('drop_120s'),
  troughBpm:         integer('trough_bpm'),
  secToPreset:       integer('sec_to_preset'),
  recoveredPreset:   boolean('recovered_preset'),
  secToResting:      integer('sec_to_resting'),
  recoveredResting:  boolean('recovered_resting'),
  pctHrrAtRestEnd:   doublePrecision('pct_hrr_at_rest_end'),
  secToHrr50:        integer('sec_to_hrr50'),
  // HRR60 from dense HR (migration 202610061533, #2457) — null when the series could not see it.
  hrr1Bpm:           integer('hrr1_bpm'),
  restAdequate:      boolean('rest_adequate'),
  readingsCount:     integer('readings_count').notNull().default(0),
  coverageOk:        boolean('coverage_ok').notNull().default(false),
  source:            text('source'),
  computedAt:        timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
})

// Beat-to-beat RR intervals from the chest strap (migration 124). Raw HRV
// material — rMSSD is derived on read, never stored.
export const rrIntervals = pgTable('rr_intervals', {
  id:     uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  at:     timestamp('at', { withTimezone: true }).notNull(),
  rrMs:   integer('rr_ms').notNull(),
  source: text('source').notNull().default('chest_strap'),
}, t => [unique().on(t.userId, t.at)])

// TN-3a — the 30-minute daytime-stress buckets, persisted (migration 212). `summarizeStressDay`
// reduces this series to three daily scalars on `oura_daily_derived`; those are too compressed to
// answer "which hours run hottest" (measured span −0.14 … +0.23 on a [−1,+1] scale), so the series
// itself is kept. Rows rather than a JSONB array because the read aggregates ACROSS days by hour.
// `bucketMid` is the instant, not a local hour — the hour is derived in the user's timezone at
// read time, so a timezone change does not strand rows keyed to the old one.
export const ouraDaytimeStressBuckets = pgTable('oura_daytime_stress_buckets', {
  userId:      uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day:         text('day').notNull(),
  /**
   * The bucket's MIDPOINT, not its start — `daytimeHrvEstimatesPerBucket` emits
   * `t = bStart + bucketMs / 2` and that is what is written here.
   *
   * The SQL column was `bucket_start` until LA-114 renamed it to `bucket_mid` (migration
   * 202609280647). A join against a series on the :00/:30 grid must subtract 15 minutes first.
   */
  bucketMid:   timestamp('bucket_mid', { withTimezone: true }).notNull(),
  level:       doublePrecision('level').notNull(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.bucketMid] })])

// D5 — own daytime-HRV: per-user regression replacing Oura's dhrv_imputation ONNX model
// (migration 149). One row per user, upserted on refit. See lib/health/daytime-hrv-model.ts.
export const ouraDaytimeHrvModel = pgTable('oura_daytime_hrv_model', {
  userId:      uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  intercept:   doublePrecision('intercept').notNull(),
  hrCoef:      doublePrecision('hr_coef').notNull(),
  tempCoef:    doublePrecision('temp_coef').notNull(),
  residualStd: doublePrecision('residual_std').notNull(),
  nSamples:    integer('n_samples').notNull(),
  fittedAt:    timestamp('fitted_at', { withTimezone: true }).notNull().defaultNow(),
})

// Direct-BLE raw ring event store (Phase 3+4 MVP, migration 114). One row per raw
// history event from the ring, kept re-decodable (body_hex) alongside a best-effort
// structured decode. Populated by the server-side ingest route, not the outbox.
export const ouraRawSamples = pgTable('oura_raw_samples', {
  id:              bigserial('id', { mode: 'number' }).primaryKey(), // BIGSERIAL in migration 114; DB fills it, inserts omit it
  userId:          uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ringTimestampDs: bigint('ring_timestamp_ds', { mode: 'number' }).notNull(),
  tag:             smallint('tag').notNull(),
  eventName:       text('event_name').notNull(),
  bodyHex:         text('body_hex').notNull(),
  decoded:         jsonb('decoded'),
  recordedAt:      timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  measuredAt:      timestamp('measured_at', { withTimezone: true }), // wall-clock via anchor (migration 115)
  epoch:           integer('epoch').notNull().default(0), // clock epoch this ds belongs to (migration 161)
}, t => [unique().on(t.userId, t.ringTimestampDs, t.tag, t.bodyHex)])

// Direct-BLE raw scale sample store (migration 155). One row per weigh-in, archival raw_hex
// kept forever (redecode-safe), decoded is the disposable best-effort snapshot. A weigh-in is
// synchronous/one-shot (no ring-clock-anchor complexity needed) — measured_at is wall-clock time
// at capture. `status` gates the multi-user weight-anomaly safety net (lib/scale-ble): a reading
// only reaches body_metrics once status is 'confirmed', either immediately (delta within
// threshold) or via the pending confirm/dismiss routes.
export const scaleRawSamples = pgTable('scale_raw_samples', {
  id:         bigserial('id', { mode: 'number' }).primaryKey(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  measuredAt: timestamp('measured_at', { withTimezone: true }).notNull(),
  rawHex:     text('raw_hex').notNull(),
  decoded:    jsonb('decoded'),
  status:     text('status').notNull().default('confirmed'), // 'confirmed' | 'pending' | 'dismissed'
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  // LA-71 (migration 202610071236): one archived frame per (user, instant, raw bytes) — a re-send
  // conflicts here and `insertScaleRawSample` returns the existing id.
  uniqueIndex('scale_raw_samples_user_measured_raw_uq').on(t.userId, t.measuredAt, t.rawHex),
])

// Live keepalive battery poll (migration 133) — the 5-min reqBattery() reading persisted
// so active-use drain rate is captured. measured_at is server-stamped (the poll is live).
export const ouraBleBatteryPoll = pgTable('oura_ble_battery_poll', {
  id:         bigserial('id', { mode: 'number' }).primaryKey(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  measuredAt: timestamp('measured_at', { withTimezone: true }).notNull().defaultNow(),
  percent:    integer('percent').notNull(),
  charging:   boolean('charging'),
  // Migration 202610252304: NULL = Bluetooth poll, 'oura_cloud' = Oura Cloud ring_battery_level (#3069).
  source:     text('source'),
})

// TN-54 (migration 278). One row per `PolarStrapService` connection attempt or state change.
// The service already knows its battery, state and failure count and kept all of it in memory —
// `status()` goes to the Capacitor event sink, so a strap that died was indistinguishable from one
// that was not worn unless the app happened to be open. `recorded_at` is server-stamped because
// every row describes a state the service is in as it posts; `lastSampleAt` is the device's own
// last good sample, which is the figure that answers "did last night count".
export const strapStatus = pgTable('strap_status', {
  id:                  bigserial('id', { mode: 'number' }).primaryKey(),
  userId:              uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  recordedAt:          timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  state:               text('state').notNull(),
  batteryPercent:      integer('battery_percent'),
  lastSampleAt:        timestamp('last_sample_at', { withTimezone: true }),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  worn:                boolean('worn'),
})

// #2469 (migration 202610061553). `OuraRingService`'s link counters, which it kept in memory only.
// Cumulative since `serviceStartedAt` — they reset with the service, so a reader groups by that
// instant (seconds tolerance) and differences within a group. `recordedAt` is server-stamped.
export const ouraBleLinkStats = pgTable('oura_ble_link_stats', {
  id:                   bigserial('id', { mode: 'number' }).primaryKey(),
  userId:               uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  recordedAt:           timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  serviceStartedAt:     timestamp('service_started_at', { withTimezone: true }).notNull(),
  serviceUptimeMs:      bigint('service_uptime_ms', { mode: 'number' }).notNull(),
  state:                text('state').notNull(),
  connectCount:         integer('connect_count').notNull(),
  dropCount:            integer('drop_count').notNull(),
  totalConnectedMs:     bigint('total_connected_ms', { mode: 'number' }).notNull(),
  lastTimeToConnectMs:  integer('last_time_to_connect_ms'),
  consecutiveFailures:  integer('consecutive_failures'),
})

// #2478 (migration 202610061648). Walk auto-detection's funnel, one row per kind per detection:
// candidate → confirmed → notified → offered → saved | dismissed, each with the gate that decided
// it. `detectionId` is minted on the phone when a probe starts; (user, detection, kind) is the
// natural key, so a retried post inserts nothing new. `occurredAt` is device time.
export const detectionEvents = pgTable('detection_events', {
  id:             bigserial('id', { mode: 'number' }).primaryKey(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  detectionId:    uuid('detection_id').notNull(),
  kind:           text('kind').notNull(),
  gate:           text('gate').notNull(),
  occurredAt:     timestamp('occurred_at', { withTimezone: true }).notNull(),
  recordedAt:     timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  triggerSource:  text('trigger_source'),
  activityType:   text('activity_type'),
  sessionStartAt: timestamp('session_start_at', { withTimezone: true }),
  distanceM:      doublePrecision('distance_m'),
  elapsedSec:     doublePrecision('elapsed_sec'),
  pointCount:     integer('point_count'),
  avgSpeedMs:     doublePrecision('avg_speed_ms'),
}, t => [
  uniqueIndex('detection_events_user_detection_kind_uq').on(t.userId, t.detectionId, t.kind),
  index('detection_events_user_time_idx').on(t.userId, t.occurredAt),
])

// One (anchor_ds ↔ anchor_utc) correspondence per ring-clock epoch (migration 115).
// A ring reset (re-key / dead battery) starts a new epoch → a new row; older rows
// keep dating their epoch's samples via created_at ordering.
export const ouraBleClockAnchors = pgTable('oura_ble_clock_anchors', {
  id:        bigserial('id', { mode: 'number' }).primaryKey(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  anchorDs:  bigint('anchor_ds', { mode: 'number' }).notNull(),
  anchorUtc: timestamp('anchor_utc', { withTimezone: true }).notNull(),
  // Migration 161: rows are append-only observations grouped by clock epoch.
  epoch:          integer('epoch').notNull().default(0),
  observedSource: text('observed_source').notNull().default('drain'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// Cold tier for raw BLE frames (migration 191, Q-541). One sealed blob per
// `(user_id, epoch, tag, ds_bucket)`, replacing ~1,135 rows each. `oura_raw_samples` above keeps the
// hot window and the ingest path untouched; a background packer moves everything older here and only
// deletes a hot row once it has re-read the blob and proven the frames equal. Sealed blobs are never
// updated, which is the property the row-per-frame table lacks and why it bloated (Q-534).
//
// `event_name`, `measured_at` and `decoded` are deliberately absent — derivable from `tag`, from the
// clock anchors, and from the body respectively. Dropping the stored `measured_at` is what removes
// the full-table re-stamp that caused the 2026-08-17 disk_full outage.
export const ouraRawPacked = pgTable('oura_raw_packed', {
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  epoch:      integer('epoch').notNull(),
  tag:        smallint('tag').notNull(),
  /** floor(ring_timestamp_ds / 864000) — a day of *ring* time, not a calendar day, so a change to
   *  the ds→wall-clock derivation never invalidates a bucket. */
  dsBucket:   bigint('ds_bucket', { mode: 'number' }).notNull(),
  frameCount: integer('frame_count').notNull(),
  minDs:      bigint('min_ds', { mode: 'number' }).notNull(),
  maxDs:      bigint('max_ds', { mode: 'number' }).notNull(),
  bodySha256: text('body_sha256').notNull(),
  blob:       bytea('blob').notNull(),
  packedAt:   timestamp('packed_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.epoch, t.tag, t.dsBucket] })])

// A deliberate ring re-key, declared by the owner (migration 194, Q-314). The next ingest batch
// consumes the pending row and opens the epoch it names, instead of the epoch being inferred from a
// ds regression — which a history re-drain produces too, and which re-timed the whole sleep history
// twice. At most one may be pending per user (partial unique index).
// One admin-triggered redecode run (migration 196, Q-535). The route returns this row's id
// immediately instead of awaiting the work, because awaiting it exceeded the gateway timeout and
// reported "failed" for a run that had completed — which invited a retry of the heaviest pair of
// calls in the app. In a table rather than process memory so a restart cannot silently lose a job.
export const ouraRedecodeJobs = pgTable('oura_redecode_jobs', {
  id:         bigserial('id', { mode: 'number' }).primaryKey(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startedAt:  timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  opts:       jsonb('opts').notNull().default({}),
  result:     jsonb('result'),
  error:      text('error'),
  /** LA-56: when the staleness reaper gave up on this job. NULL = never reaped. Kept alongside a
   *  late `result` so "this outran the window" survives the outcome eventually arriving. */
  reapedAt:   timestamp('reaped_at', { withTimezone: true }),
})

export const ouraBleRekeyDeclarations = pgTable('oura_ble_rekey_declarations', {
  id:          bigserial('id', { mode: 'number' }).primaryKey(),
  userId:      uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  declaredAt:  timestamp('declared_at', { withTimezone: true }).notNull().defaultNow(),
  note:        text('note'),
  consumedAt:  timestamp('consumed_at', { withTimezone: true }),
  openedEpoch: integer('opened_epoch'),
})

// Durable watermark for the BLE rollup's incremental window (migration 184). Stage 1 of Q-213 kept
// this in process memory, so every container restart re-derived the whole 35-day window once — six
// minutes of a pegged main thread, measured in production, on every deploy. `lastRolledDs` is a ring
// deciseconds counter, which restarts on a re-key, so the clock `epoch` is stored beside it and a
// watermark from a different epoch is ignored rather than trusted.
export const ouraRollupState = pgTable('oura_rollup_state', {
  userId:       uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  lastRolledDs: bigint('last_rolled_ds', { mode: 'number' }).notNull(),
  epoch:        integer('epoch').notNull(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

// Accurate live-counted step windows (migration 119) — the rollup's Tier-2-wins merge
// overrides the Tier-1 gate estimate for the ds span each row covers.
export const stepLiveWindows = pgTable('step_live_windows', {
  id:        bigserial('id', { mode: 'number' }).primaryKey(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startDs:   bigint('start_ds', { mode: 'number' }).notNull(),
  endDs:     bigint('end_ds', { mode: 'number' }).notNull(),
  steps:     integer('steps').notNull(),
  source:    text('source').notNull().default('live-accel'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.startDs)])

// Raw accel-magnitude chunks from the continuous daytime capture (migration 122).
// Gait-counted on ingest into step_live_windows; raw retained 7 days for
// recount/calibration, pruned opportunistically on ingest.
export const ouraAccelChunks = pgTable('oura_accel_chunks', {
  id:         bigserial('id', { mode: 'number' }).primaryKey(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startedAt:  timestamp('started_at', { withTimezone: true }).notNull(),
  sampleRate: integer('sample_rate').notNull(),
  n:          integer('n').notNull(),
  steps:      integer('steps').notNull(),
  magnitudes: integer('magnitudes').array().notNull(),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.startedAt)])

// Per-night daily summary + rolling personal baselines (migration 116, Oura BLE
// Phase 5 addendum A3) — the substrate for baseline-relative readiness contributors.
// Baseline state (ecore-style asymmetric EMA, ×8 fixed-point) is carried forward
// night to night; n_history is the shared age counter across all six metrics.
export const ouraDailySummary = pgTable('oura_daily_summary', {
  id:     uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:   date('date', { mode: 'string' }).notNull(),

  sleepDurationHours: doublePrecision('sleep_duration_hours'),
  sleepEfficiency:    doublePrecision('sleep_efficiency'),
  deepSleepHours:     doublePrecision('deep_sleep_hours'),
  remSleepHours:      doublePrecision('rem_sleep_hours'),
  restlessPeriods:    integer('restless_periods'),
  sleepLatencySec:    integer('sleep_latency_sec'),
  hrvAvgMs:           doublePrecision('hrv_avg_ms'),
  rhrLowBpm:          doublePrecision('rhr_low_bpm'),
  rhrAvgBpm:          doublePrecision('rhr_avg_bpm'),
  recoveryIndexHours: doublePrecision('recovery_index_hours'),
  tempMeanC:          doublePrecision('temp_mean_c'),
  tempDevC:           doublePrecision('temp_dev_c'),
  metAvg:             doublePrecision('met_avg'),
  breathAvgRpm:       doublePrecision('breath_avg_rpm'),

  hrvBaselineMeanX8:   integer('hrv_baseline_mean_x8'),
  hrvBaselineDevX8:    integer('hrv_baseline_dev_x8'),
  rhrBaselineMeanX8:   integer('rhr_baseline_mean_x8'),
  rhrBaselineDevX8:    integer('rhr_baseline_dev_x8'),
  tempBaselineMeanX8:  integer('temp_baseline_mean_x8'),
  tempBaselineDevX8:   integer('temp_baseline_dev_x8'),
  sleepBaselineMeanX8: integer('sleep_baseline_mean_x8'),
  sleepBaselineDevX8:  integer('sleep_baseline_dev_x8'),
  metBaselineMeanX8:   integer('met_baseline_mean_x8'),
  metBaselineDevX8:    integer('met_baseline_dev_x8'),
  breathBaselineMeanX8: integer('breath_baseline_mean_x8'),
  breathBaselineDevX8:  integer('breath_baseline_dev_x8'),
  nHistory:            integer('n_history').notNull().default(0),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.date)])


// Completed-form derived metrics — one row per user per local day (Oura on-device-models
// program, Sub-plan A / master §4.1). The scored/analysis layer on top of the measured
// physiology (oura_daily_summary / sleep_sessions / body_metrics): finished model outputs
// (scores + contributors, illness radar, stress, training load, energy, body comp, vascular
// age). Analysis-first + optional read-path acceleration; NOT authoritative over the measured
// tables. Server-side only (rollup writes, readiness route reads); every column nullable.
export const ouraDailyDerived = pgTable('oura_daily_derived', {
  id:     uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day:    date('day', { mode: 'string' }).notNull(),

  source:        text('source'),
  modelVersions: jsonb('model_versions'),

  sleepScore:        integer('sleep_score'),
  sleepContributors: jsonb('sleep_contributors'),

  readinessScore:        integer('readiness_score'),
  readinessContributors: jsonb('readiness_contributors'),
  readinessSource:       text('readiness_source'),

  activityScore:        integer('activity_score'),
  activityContributors: jsonb('activity_contributors'),
  trainingLoadOts:      doublePrecision('training_load_ots'),
  acwr:                 doublePrecision('acwr'),
  trainingLoadHigh:     boolean('training_load_high'),
  // Q-270. Why the route did not score this day: NULL = it never ran, 'ok' = it scored, else
  // the gate that refused. Written on every evaluation, which is what makes "never called"
  // and "called and gated" distinguishable from outside for the first time.
  trainingLoadGate:     text('training_load_gate'),
  // LA-161: the two numbers the gate evaluated, so `insufficient_met` can be checked against
  // what the grid actually was rather than against a replay of the same frames.
  trainingLoadGridLen:  integer('training_load_grid_len'),
  trainingLoadValidMin: integer('training_load_valid_min'),
  // LA-170: when the verdict above was computed, so a finished day can be told from a partial one.
  trainingLoadEvaluatedAt: timestamp('training_load_evaluated_at', { withTimezone: true }),

  recoveryIndexHours: doublePrecision('recovery_index_hours'),
  nightHrvBaselineMs: doublePrecision('night_hrv_baseline_ms'),

  illnessFlag:       text('illness_flag'),
  illnessScore:      integer('illness_score'),
  illnessBiomarkers: jsonb('illness_biomarkers'),

  daytimeStressScaled:       doublePrecision('daytime_stress_scaled'),
  stressHighMinutes:         integer('stress_high_minutes'),
  recoveryHighMinutes:       integer('recovery_high_minutes'),
  chronicStressScore:        integer('chronic_stress_score'),
  chronicStressContributors: jsonb('chronic_stress_contributors'),
  resilienceLevel:           doublePrecision('resilience_level'),
  resilienceDailyStress:          doublePrecision('resilience_daily_stress'),
  resilienceDailyRestorativeTime: doublePrecision('resilience_daily_restorative_time'),
  resilienceDailySleepRecovery:   doublePrecision('resilience_daily_sleep_recovery'),
  resilienceGranular:             doublePrecision('resilience_granular'),
  resilienceConfidence:           doublePrecision('resilience_confidence'),
  /** Q-510: minutes of daytime stress coverage, against the model's own gate. NULL means NOT
   *  evaluated (a contributor was missing), never zero coverage. */
  daytimeStressCoverageMin:       doublePrecision('daytime_stress_coverage_min'),
  /** TN-1: nights in the model's 31-night window carrying usable granular signals. NULL means NOT
   *  EVALUATED — only a `fullHistory` pass reaches the model at all. */
  chronicStressGranularNights:    integer('chronic_stress_granular_nights'),

  bdiDerived: doublePrecision('bdi_derived'),

  /** #2634: median HR of the day's still minutes (MET under the active threshold), and the minutes
   *  behind it. NULL means not computed or too thin to trust, never zero. */
  stillRhrBpm:         doublePrecision('still_rhr_bpm'),
  stillRhrCoverageMin: integer('still_rhr_coverage_min'),

  bodyComp:    jsonb('body_comp'),

  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.userId, t.day)])


export const ouraWorkouts = pgTable('oura_workouts', {
  id:             text('id').primaryKey(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day:            date('day', { mode: 'string' }).notNull(),
  activity:       text('activity').notNull(),
  startDatetime:  timestamp('start_datetime', { withTimezone: true }).notNull(),
  endDatetime:    timestamp('end_datetime', { withTimezone: true }).notNull(),
  calories:       doublePrecision('calories'),
  distanceM:      doublePrecision('distance_m'),
  intensity:      text('intensity'),
  source:         text('source'),
  label:          text('label'),     // the user's own name for it (spec `PublicWorkout.label`), migration 202610180038
  reviewed:       boolean('reviewed').notNull().default(false),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt:      timestamp('deleted_at', { withTimezone: true }),   // tombstone: deleted in the Oura app (#3087), migration 202610200123
})

// Oura enhanced tags, sessions (breathing/meditation/nap moments) and rest-mode
// periods — one row per Oura document, deduped on oura_id. Migration 106.
export const ouraTags = pgTable('oura_tags', {
  id:         uuid('id').primaryKey().defaultRandom(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ouraId:     text('oura_id').notNull().unique(),
  source:     text('source').notNull(),      // 'enhanced_tag' | 'session' | 'rest_mode'
  tagType:    text('tag_type'),
  customName: text('custom_name'),
  comment:    text('comment'),
  mood:       text('mood'),
  startDay:   date('start_day', { mode: 'string' }).notNull(),
  endDay:     date('end_day', { mode: 'string' }),
  startTime:  timestamp('start_time', { withTimezone: true }),
  endTime:    timestamp('end_time', { withTimezone: true }),
  syncedAt:   timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Oura's `PublicSample`: `items` taken every `interval` seconds from `timestamp`. Stored as sent. */
export interface OuraSampleSeries { interval: number; items: (number | null)[]; timestamp: string }

// #2982 (migration 202610180038) — what Oura Cloud sends, as Oura sent it. Mostly storage for
// #2860's later batches; three columns are read now: `oura_cloud_sleep_periods.sleep_type` (night
// composition, #3057), `oura_cloud_daily.readiness_contributors` (#2984) and `oura_cloud_daily.met`
// (#2985, with `class_5_min` as its wear gate). Kept out of `sleep_sessions` and `oura_daily`
// because both are read whole by routes and the device pull, and their `*_contributors` columns are
// ours. Field names are the pinned spec's.

/** One Oura sleep period (`PublicModifiedSleepModel`), every type including `rest`. `ouraId` is the
 *  id a Cloud night's `sleep_sessions.oura_id` holds. */
export const ouraCloudSleepPeriods = pgTable('oura_cloud_sleep_periods', {
  userId:                uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ouraId:                text('oura_id').notNull(),
  day:                   date('day', { mode: 'string' }).notNull(),
  bedtimeStart:          timestamp('bedtime_start', { withTimezone: true }),
  bedtimeEnd:            timestamp('bedtime_end', { withTimezone: true }),
  sleepType:             text('sleep_type'),               // 'long_sleep'|'sleep'|'late_nap'|'rest'
  heartRate:             jsonb('heart_rate').$type<OuraSampleSeries>(),
  hrv:                   jsonb('hrv').$type<OuraSampleSeries>(),
  sleepPhase30Sec:       text('sleep_phase_30_sec'),       // 1=deep 2=light 3=REM 4=awake
  movement30Sec:         text('movement_30_sec'),          // 1=no motion … 4=active
  sleepAlgorithmVersion: text('sleep_algorithm_version'),  // 'v1'|'v2'
  lowBatteryAlert:       boolean('low_battery_alert'),
  sleepAnalysisReason:   text('sleep_analysis_reason'),    // 'foreground_sleep_analysis'|'bedtime_edit'
  period:                integer('period'),
  ringId:                text('ring_id'),
  updatedAt:             timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.userId, t.ouraId] }),
  index('oura_cloud_sleep_periods_user_day_idx').on(t.userId, t.day),
])

/** Per day: `PublicDailyActivity`'s series and goals, Oura's own contributors (never ours) and its stress label. */
export const ouraCloudDaily = pgTable('oura_cloud_daily', {
  userId:                uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:                  date('date', { mode: 'string' }).notNull(),
  met:                   jsonb('met').$type<OuraSampleSeries>(),
  class5Min:             text('class_5_min'),              // 0=non-wear 1=rest 2=inactive 3=low 4=medium 5=high
  inactivityAlerts:      integer('inactivity_alerts'),
  sedentaryMetMinutes:   integer('sedentary_met_minutes'),
  targetCalories:        integer('target_calories'),
  targetMeters:          integer('target_meters'),
  metersToTarget:        integer('meters_to_target'),
  readinessContributors: jsonb('readiness_contributors').$type<Record<string, number | null>>(),
  sleepContributors:     jsonb('sleep_contributors').$type<Record<string, number | null>>(),
  activityContributors:  jsonb('activity_contributors').$type<Record<string, number | null>>(),
  // `daily_stress.day_summary`. Not `oura_daily.day_summary`: the Readiness screen and the AI
  // planner read that one.
  daySummary:            text('day_summary'),              // 'restored'|'normal'|'stressful'
  updatedAt:             timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.userId, t.date] })])

/** One Oura session (`PublicSession`: breathing, meditation, nap …) with its series and mood. */
export const ouraSessions = pgTable('oura_sessions', {
  userId:               uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ouraId:               text('oura_id').notNull(),
  day:                  date('day', { mode: 'string' }).notNull(),
  sessionType:          text('session_type'),
  startDatetime:        timestamp('start_datetime', { withTimezone: true }),
  endDatetime:          timestamp('end_datetime', { withTimezone: true }),
  mood:                 text('mood'),
  heartRate:            jsonb('heart_rate').$type<OuraSampleSeries>(),
  heartRateVariability: jsonb('heart_rate_variability').$type<OuraSampleSeries>(),
  motionCount:          jsonb('motion_count').$type<OuraSampleSeries>(),
  updatedAt:            timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  /** #3153: set when Oura reports the session deleted; the row is kept, and every reader skips it. */
  deletedAt:            timestamp('deleted_at', { withTimezone: true }),
}, t => [
  primaryKey({ columns: [t.userId, t.ouraId] }),
  index('oura_sessions_user_day_idx').on(t.userId, t.day),
])

/** #2210 (migration 202610242133) — one row each time Oura revised a night we already stored:
 *  `changes` holds only the fields that differ, as `{ field: { old, new } }` named as the
 *  `sleep_sessions` columns are. Append-only; `day` is the wake date after the revision. */
export const sleepSessionRevisions = pgTable('sleep_session_revisions', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sleepSessionId: uuid('sleep_session_id').notNull().references(() => sleepSessions.id, { onDelete: 'cascade' }),
  ouraId:         text('oura_id'),
  day:            date('day', { mode: 'string' }).notNull(),
  revisedAt:      timestamp('revised_at', { withTimezone: true }).notNull().defaultNow(),
  source:         text('source').notNull(),
  changes:        jsonb('changes').$type<Record<string, { old: unknown; new: unknown }>>().notNull(),
}, t => [
  index('sleep_session_revisions_user_day_idx').on(t.userId, t.day, t.revisedAt),
  index('sleep_session_revisions_session_idx').on(t.sleepSessionId),
])

export const bodyBatteryDaily = pgTable('body_battery_daily', {
  id:            uuid('id').primaryKey().defaultRandom(),
  userId:        uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date:          date('date', { mode: 'string' }).notNull(),
  anchor:        integer('anchor').notNull(),
  anchorSource:  text('anchor_source').notNull(),
  endValue:      integer('end_value').notNull(),
  dayMin:        integer('day_min').notNull(),
  dayMax:        integer('day_max').notNull(),
  totalCharged:  integer('total_charged').notNull(),
  totalDrained:  integer('total_drained').notNull(),
  restingHr:     integer('resting_hr').notNull(),
  hrMax:         integer('hr_max').notNull(),
  hrMaxObserved: integer('hr_max_observed'),
  hrSampleCount: integer('hr_sample_count').notNull().default(0),
  modelVersion:  text('model_version').notNull(),
  computedAt:    timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Every change AI Coach applied on the user's behalf — the source of Undo and of the
 *  "changes you've made" history. `beforeState` is captured in the same request that writes,
 *  because a value re-derived later is a value that may already have moved. */
export const coachChanges = pgTable('coach_changes', {
  id:          uuid('id').primaryKey().defaultRandom(),
  userId:      uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  domain:      text('domain').notNull(),
  targetId:    uuid('target_id').notNull(),
  patch:       jsonb('patch').notNull(),
  acceptedIds: text('accepted_ids').array().notNull().default([]),
  beforeState: jsonb('before_state').notNull().default({}),
  summary:     text('summary').notNull().default(''),
  appliedAt:   timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  undoneAt:    timestamp('undone_at', { withTimezone: true }),
})

/** An AI Coach conversation. Pruned to a 30-day window on write — there is no cron layer. */
export const coachThreads = pgTable('coach_threads', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title:     text('title').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Whole UI message *parts*, not just text — a thread rehydrated without them loses its widgets,
 *  which would make the scrollback a lie about what happened. */
export const coachMessages = pgTable('coach_messages', {
  id:        uuid('id').primaryKey().defaultRandom(),
  threadId:  uuid('thread_id').notNull().references(() => coachThreads.id, { onDelete: 'cascade' }),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role:      text('role').notNull(),
  parts:     jsonb('parts').notNull().default([]),
  position:  integer('position').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.threadId, t.position)])

// ── Colmi R09 ring — LEARNING MODE (migration 231, PS-8) ───────────────────────────────────
// Deliberately separate from body_metrics / sleep_sessions / oura_daily / oura_daily_derived /
// oura_heartrate. Every scoring read is source-blind, so a row in one of those IS a scored row
// however it is stamped; isolation comes from the data never landing there. `colmi_ble` is also
// absent from HEALTH_SOURCES on purpose, which makes a shared-table write a compile error.
// Enforced by scripts/check-learning-mode-isolation.js.

/** Point samples. `kind` distinguishes hr / steps / calories / distance / hrv / stress / spo2 /
 *  temperature / battery — one table because they differ only in unit and cadence, and their whole
 *  purpose is to be compared against another device. */
export const colmiReadings = pgTable('colmi_readings', {
  id:         uuid('id').primaryKey().defaultRandom(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind:       text('kind').notNull(),
  measuredAt: timestamp('measured_at', { withTimezone: true }).notNull(),
  localDate:  date('local_date', { mode: 'string' }).notNull(),
  value:      doublePrecision('value').notNull(),
  /** Upper bound where the ring reports a pair (SpO2 max against `value`'s min). */
  valueHigh:  doublePrecision('value_high'),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique('colmi_readings_unique').on(t.userId, t.kind, t.measuredAt)])

/** Every frame the ring sent, as hex, before any decoding — the archival source of truth.
 *
 *  The decoded tables are a reading of these bytes, and readings have been wrong: the ingest
 *  discards any heart-rate sample outside 20–250 bpm, which on 2026-08-27 was 119 of 140 per sync,
 *  and nothing recorded what those values were. This is what makes a decoder fix able to back-fill
 *  rather than only help from the day it ships. Never prune it. */
export const colmiRawFrames = pgTable('colmi_raw_frames', {
  id:         uuid('id').primaryKey().defaultRandom(),
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** When the PHONE received it — the ring's own clock is what these frames exist to decode. */
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  /** 'v1' = the 16-byte command channel, 'v2' = the reassembled big-data channel. */
  channel:    text('channel').notNull(),
  /** Command byte (v1) or big-data type (v2), so a query can filter without re-parsing the hex. */
  tag:        integer('tag'),
  hex:        text('hex').notNull(),
  /** Index within the request that carried it. All frames of one sync share a `received_at` (one
   *  insert, one transaction clock), so this is the only record of the order the ring sent them —
   *  which the heart-rate log's carried anchor needs to replay correctly. */
  seq:        integer('seq').notNull().default(0),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique('colmi_raw_frames_unique').on(t.userId, t.channel, t.hex)])

/** Sleep is an interval with a stage, so it cannot live in the point table. `stage` is the ring's
 *  own encoding: 2 light, 3 deep, 4 REM, 5 awake. */
export const colmiSleepSegments = pgTable('colmi_sleep_segments', {
  id:        uuid('id').primaryKey().defaultRandom(),
  userId:    uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  localDate: date('local_date', { mode: 'string' }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  endedAt:   timestamp('ended_at', { withTimezone: true }).notNull(),
  stage:     integer('stage').notNull(),
  minutes:   integer('minutes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique('colmi_sleep_segments_unique').on(t.userId, t.startedAt, t.stage)])

/** #2462 (migration 202610061624). Health Connect movement at the source's own resolution: `steps`
 *  and `active_kcal` one row per record over [startAt, endAt], `cadence_spm` one row per series
 *  sample (startAt = endAt). Keyed by Health Connect's record id, so a re-read window upserts. Rows
 *  from different apps covering the same minutes are all kept; overlap is resolved at read time
 *  (`stepCandidates` → `dedupeOverlappingWindows`). Server-only: Health Connect is the device copy. */
export const HEALTH_CONNECT_INTERVAL_KINDS = ['steps', 'active_kcal', 'cadence_spm'] as const
export const healthConnectIntervals = pgTable('health_connect_intervals', {
  userId:     uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind:       text('kind', { enum: HEALTH_CONNECT_INTERVAL_KINDS }).notNull(),
  recordId:   text('record_id').notNull(),
  startAt:    timestamp('start_at', { withTimezone: true }).notNull(),
  endAt:      timestamp('end_at', { withTimezone: true }).notNull(),
  value:      doublePrecision('value').notNull(),
  dataOrigin: text('data_origin'),
  deviceType: text('device_type'),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.userId, t.kind, t.recordId, t.startAt] }),
  check('health_connect_intervals_kind', sql`${t.kind} IN ('steps', 'active_kcal', 'cadence_spm')`),
  check('health_connect_intervals_record_id', sql`length(trim(${t.recordId})) > 0`),
  check('health_connect_intervals_span', sql`isfinite(${t.startAt}) AND isfinite(${t.endAt}) AND ${t.endAt} >= ${t.startAt}`),
  check('health_connect_intervals_value', sql`${t.value} >= 0 AND ${t.value} < 'Infinity'::double precision`),
  index('health_connect_intervals_range_idx').on(t.userId, t.kind, t.startAt),
])

/** issue 2169: how far back the user's explicit "Import more history" run has reached - the oldest
 *  local calendar day imported, one row per account. Only ever moves older (`LEAST` in the writer).
 *  Server-only: Health Connect is the device-side copy. */
export const healthConnectHistoryImport = pgTable('health_connect_history_import', {
  userId:     uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  oldestDate: date('oldest_date', { mode: 'string' }).notNull(),
  updatedAt:  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const appleHealthSamples = pgTable('apple_health_samples', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sampleId: uuid('sample_id').notNull(),
  sampleType: text('sample_type').notNull(),
  startAt: timestamp('start_at', { withTimezone: true }),
  endAt: timestamp('end_at', { withTimezone: true }),
  quantityValue: doublePrecision('quantity_value'),
  quantityUnit: text('quantity_unit'),
  categoryValue: integer('category_value'),
  sourceBundleId: text('source_bundle_id'),
  sourceName: text('source_name'),
  deviceName: text('device_name'),
  deviceModel: text('device_model'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.userId, t.sampleId] }),
  check('apple_health_samples_type', sql`length(trim(${t.sampleType})) > 0`),
  check('apple_health_samples_interval', sql`(${t.startAt} IS NULL OR isfinite(${t.startAt})) AND (${t.endAt} IS NULL OR isfinite(${t.endAt})) AND (${t.startAt} IS NULL OR ${t.endAt} IS NULL OR ${t.endAt} >= ${t.startAt})`),
  check('apple_health_samples_value', sql`${t.quantityValue} IS NULL OR (${t.quantityValue} > '-Infinity'::double precision AND ${t.quantityValue} < 'Infinity'::double precision)`),
  check('apple_health_samples_payload', sql`${t.deletedAt} IS NOT NULL OR (${t.startAt} IS NOT NULL AND ${t.endAt} IS NOT NULL AND ${t.sourceBundleId} IS NOT NULL AND length(trim(${t.sourceBundleId})) > 0 AND ((${t.quantityValue} IS NOT NULL AND ${t.quantityUnit} IS NOT NULL AND length(trim(${t.quantityUnit})) > 0 AND ${t.categoryValue} IS NULL) OR (${t.categoryValue} IS NOT NULL AND ${t.quantityValue} IS NULL AND ${t.quantityUnit} IS NULL)))`),
  index('apple_health_samples_history_idx').on(t.userId, t.sampleType, t.startAt).where(sql`${t.deletedAt} IS NULL`),
  index('apple_health_samples_rebuild_idx').on(t.userId, t.startAt).where(sql`${t.deletedAt} IS NULL`),
])


export const healthConnectRecords = pgTable('health_connect_records', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  recordId: text('record_id').notNull(),
  recordPayload: jsonb('record_payload').$type<import('@trainingai/shared/validation/health-connect-import').AcceptedHealthConnectRecord>(),
  recordType: text('record_type'),
  startAt: timestamp('start_at', { withTimezone: true }),
  endAt: timestamp('end_at', { withTimezone: true }),
  value: doublePrecision('value'),
  sourcePackage: text('source_package'),
  modifiedAt: timestamp('modified_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.userId, t.recordId] }),
  index('health_connect_records_range_idx').on(t.userId, t.recordType, t.startAt).where(sql`${t.deletedAt} IS NULL`),
  index('health_connect_records_rebuild_idx').on(t.userId, t.startAt).where(sql`${t.deletedAt} IS NULL`),
]);
export const nativeHealthProjectionDays = pgTable(
  'native_health_projection_days',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text('source', { enum: ['apple_health', 'health_connect_native'] }).notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    pending: boolean('pending').notNull().default(true),
    // The projected values, plus the rebuild's own marks (`owed`).
    daily: jsonb('daily').$type<Record<string, unknown>>(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.source, t.day] }),
    index('native_health_projection_pending_idx')
      .on(t.userId, t.source, t.day)
      .where(sql`${t.pending}`),
  ],
);
export const healthConnectProjectionState = pgTable('health_connect_projection_state', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  payload: jsonb('payload').notNull().$type<{
    daily: { date: string; weightKg?: number; restingHeartRate?: number; steps?: number; activeCalories?: number; hrvMs?: number }[];
    heart: { timestamp: string; bpm: number }[];
  }>(),
});

/**
 * #3739 — which native builds call the server: one row per user, build (Android versionCode, from
 * `X-App-Build`) and local day. `versionName` is the untrusted `X-App-Version` text, never
 * interpreted. The one writer is `lib/native-builds/record-sighting.ts`; nothing prunes it yet.
 */
export const nativeBuildSightings = pgTable('native_build_sightings', {
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  buildCode:    integer('build_code').notNull(),
  versionName:  text('version_name'),
  day:          date('day', { mode: 'string' }).notNull(),
  firstSeenAt:  timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt:   timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  requestCount: integer('request_count').notNull().default(1),
}, t => [primaryKey({ columns: [t.userId, t.buildCode, t.day] })])

/**
 * #3898 step 1 (migration 202611212239) — a connected source's rest periods: a span the person
 * marked as resting or ill. Generic shape (connector guide §3h); stored, no reader yet, no writer
 * until step 2. `source` is the connector id; one row per (user, source, source record id).
 * `deletedAt` is the tombstone for a record the source deleted.
 */
export const sourceRestPeriods = pgTable('source_rest_periods', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  source:         text('source').notNull(),
  sourceRecordId: text('source_record_id').notNull(),
  startDay:       date('start_day', { mode: 'string' }).notNull(),
  endDay:         date('end_day', { mode: 'string' }),
  startAt:        timestamp('start_at', { withTimezone: true }),
  endAt:          timestamp('end_at', { withTimezone: true }),
  episodes:       jsonb('episodes').$type<{ at: string; tags: string[] }[]>().notNull().default(sql`'[]'::jsonb`),
  deletedAt:      timestamp('deleted_at', { withTimezone: true }),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('source_rest_periods_record_key').on(t.userId, t.source, t.sourceRecordId),
  index('source_rest_periods_user_start_day_idx').on(t.userId, t.startDay),
  check('source_rest_periods_source_check', sql`${t.source} <> ''`),
  check('source_rest_periods_source_record_id_check', sql`${t.sourceRecordId} <> ''`),
])

/**
 * #3898 step 1 (migration 202611212239) — a connected source's day tags and notes, at an instant or
 * over a span. One shape holds the source's older single-note tag and its newer tag with a duration
 * (connector guide §3i). Stored, no reader yet, no writer until step 2. `tagCodes` is empty for a
 * text-only note; a custom tag keeps the source's own marker there and its name in `customName`.
 */
export const sourceDayTags = pgTable('source_day_tags', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  source:         text('source').notNull(),
  sourceRecordId: text('source_record_id').notNull(),
  startDay:       date('start_day', { mode: 'string' }).notNull(),
  endDay:         date('end_day', { mode: 'string' }),
  startAt:        timestamp('start_at', { withTimezone: true }).notNull(),
  endAt:          timestamp('end_at', { withTimezone: true }),
  tagCodes:       text('tag_codes').array().notNull().default([]),
  customName:     text('custom_name'),
  comment:        text('comment'),
  deletedAt:      timestamp('deleted_at', { withTimezone: true }),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('source_day_tags_record_key').on(t.userId, t.source, t.sourceRecordId),
  index('source_day_tags_user_start_day_idx').on(t.userId, t.startDay),
  check('source_day_tags_source_check', sql`${t.source} <> ''`),
  check('source_day_tags_source_record_id_check', sql`${t.sourceRecordId} <> ''`),
])

/**
 * #3896 step 3 (migration 202611212318) — what a person chose for one lift: a lasting rep range and
 * rest, and two one-shots (a lighter / heavier step and ±1 set) consumed by the next completed log.
 * Modelled on `exerciseEstimates`: one row per (user, exercise name) with `exerciseId` carried beside
 * it. Every preference is nullable; null means the program as written. Stored, no reader and no
 * writer until steps 4 and 5. `deletedAt` is the tombstone for a cleared preference.
 */
export const exercisePreferences = pgTable('exercise_preferences', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  exerciseId:   uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  exerciseName: text('exercise_name').notNull(),
  repMin:       smallint('rep_min'),
  repMax:       smallint('rep_max'),
  restSec:      integer('rest_sec'),
  nextLoadStep: text('next_load_step').$type<'lighter' | 'heavier'>(),
  setsDelta:    smallint('sets_delta').$type<-1 | 1>(),
  oneShotSetAt: timestamp('one_shot_set_at', { withTimezone: true }),
  source:       text('source').$type<'coach' | 'checkin' | 'editor'>().notNull(),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('exercise_preferences_lift_key').on(t.userId, t.exerciseName),
  uniqueIndex('exercise_preferences_user_exercise_id_key').on(t.userId, t.exerciseId).where(sql`exercise_id IS NOT NULL`),
  check('exercise_preferences_exercise_name_check', sql`${t.exerciseName} <> ''`),
  check('exercise_preferences_rep_range_check', sql`(${t.repMin} IS NULL AND ${t.repMax} IS NULL) OR (${t.repMin} IS NOT NULL AND ${t.repMax} IS NOT NULL AND ${t.repMin} >= 1 AND ${t.repMin} <= ${t.repMax} AND ${t.repMax} <= 30)`),
  check('exercise_preferences_rest_sec_check', sql`${t.restSec} IS NULL OR ${t.restSec} >= 0`),
  check('exercise_preferences_next_load_step_check', sql`${t.nextLoadStep} IS NULL OR ${t.nextLoadStep} IN ('lighter', 'heavier')`),
  check('exercise_preferences_sets_delta_check', sql`${t.setsDelta} IS NULL OR ${t.setsDelta} IN (-1, 1)`),
  check('exercise_preferences_one_shot_check', sql`((${t.nextLoadStep} IS NOT NULL OR ${t.setsDelta} IS NOT NULL) AND ${t.oneShotSetAt} IS NOT NULL) OR (${t.nextLoadStep} IS NULL AND ${t.setsDelta} IS NULL AND ${t.oneShotSetAt} IS NULL)`),
  check('exercise_preferences_source_check', sql`${t.source} IN ('coach', 'checkin', 'editor')`),
])

/**
 * #3890 step 1 (migration 202611221206) — one weekly check-in per user and training week.
 * `weekStart` is the local Monday of the week reviewed (a date, not an ISO week number). Stored, no
 * reader and no writer until step 2. Answers that are not about one lift live here; the lift answers
 * are in `weeklyCheckinExercises`. Pain goes to `injuries`, days off to `rest_days` (found by date),
 * so only a flag and an injury id are kept.
 * Every foreign key here is DEFERRABLE INITIALLY IMMEDIATE in the migration (Drizzle cannot say so):
 * two SET NULL keys into the account-deletion cascade, as `meal_plan_meals`. `deletedAt` is the tombstone for a removed check-in.
 */
export const weeklyCheckins = pgTable('weekly_checkins', {
  id:                uuid('id').primaryKey().defaultRandom(),
  userId:            uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  weekStart:         date('week_start', { mode: 'string' }).notNull(),
  /** Always `weekStart` + 7 (CHECK): the week the "next week" answers are for. */
  appliesWeekStart:  date('applies_week_start', { mode: 'string' }).notNull(),
  status:            text('status').$type<'offered' | 'saved' | 'dismissed'>().notNull().default('offered'),
  offeredAt:         timestamp('offered_at', { withTimezone: true }).notNull().defaultNow(),
  savedAt:           timestamp('saved_at', { withTimezone: true }),
  dismissedAt:       timestamp('dismissed_at', { withTimezone: true }),
  daysOffWeekdays:   smallint('days_off_weekdays').array(),
  /**
   * The dates the check-in ITSELF made rest days when it applied `daysOffWeekdays`: dates that were not
   * already a live rest day at that moment (migration 202611221523). NULL = it wrote none. Undo and redo
   * withdraw only these, so a rest day the person set themselves is never removed. At most 7 entries and
   * all inside the applies-to week (CHECKs). The engine fills it in the same transaction as the rest_days writes.
   */
  daysOffWritten:    date('days_off_written', { mode: 'string' }).array(),
  shorterSessionMin: smallint('shorter_session_min'),
  painRaised:        boolean('pain_raised'),
  painExerciseName:  text('pain_exercise_name'),
  painExerciseId:    uuid('pain_exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  /** User text. Any use in a prompt goes through lib/ai/prompt-guards.ts. */
  painWhere:         text('pain_where'),
  painOfferStatus:   text('pain_offer_status').$type<'open' | 'accepted' | 'declined'>(),
  /** Writer must ownership-check: a plain FK cannot say "same user". */
  painInjuryId:      uuid('pain_injury_id').references(() => injuries.id, { onDelete: 'set null' }),
  swapExerciseName:  text('swap_exercise_name'),
  swapExerciseId:    uuid('swap_exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  swapOfferStatus:   text('swap_offer_status').$type<'open' | 'accepted' | 'declined'>(),
  /** Writer must ownership-check: a plain FK cannot say "same user". */
  swapChangeId:      uuid('swap_change_id').references(() => coachChanges.id, { onDelete: 'set null' }),
  deletedAt:         timestamp('deleted_at', { withTimezone: true }),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('weekly_checkins_week_key').on(t.userId, t.weekStart),
  unique('weekly_checkins_applies_week_key').on(t.userId, t.appliesWeekStart),
  unique('weekly_checkins_id_user_key').on(t.id, t.userId),
  check('weekly_checkins_week_start_check', sql`EXTRACT(ISODOW FROM ${t.weekStart}) = 1`),
  check('weekly_checkins_applies_week_check', sql`${t.appliesWeekStart} = ${t.weekStart} + 7`),
  check('weekly_checkins_status_check', sql`${t.status} IN ('offered', 'saved', 'dismissed')`),
  check('weekly_checkins_status_times_check', sql`(${t.status} = 'offered' AND ${t.savedAt} IS NULL AND ${t.dismissedAt} IS NULL) OR (${t.status} = 'saved' AND ${t.savedAt} IS NOT NULL AND ${t.dismissedAt} IS NULL) OR (${t.status} = 'dismissed' AND ${t.savedAt} IS NULL AND ${t.dismissedAt} IS NOT NULL)`),
  check('weekly_checkins_days_off_check', sql`${t.daysOffWeekdays} IS NULL OR (${t.daysOffWeekdays} <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[] AND cardinality(${t.daysOffWeekdays}) <= 7)`),
  check('weekly_checkins_days_off_written_count_check', sql`${t.daysOffWritten} IS NULL OR cardinality(${t.daysOffWritten}) <= 7`),
  check('weekly_checkins_days_off_written_week_check', sql`${t.daysOffWritten} IS NULL OR ${t.daysOffWritten} <@ ARRAY[${t.appliesWeekStart}, ${t.appliesWeekStart} + 1, ${t.appliesWeekStart} + 2, ${t.appliesWeekStart} + 3, ${t.appliesWeekStart} + 4, ${t.appliesWeekStart} + 5, ${t.appliesWeekStart} + 6]`),
  check('weekly_checkins_shorter_session_check', sql`${t.shorterSessionMin} IS NULL OR (${t.shorterSessionMin} >= 1 AND ${t.shorterSessionMin} <= 240)`),
  check('weekly_checkins_pain_detail_check', sql`${t.painRaised} IS TRUE OR (${t.painExerciseName} IS NULL AND ${t.painExerciseId} IS NULL AND ${t.painWhere} IS NULL AND ${t.painOfferStatus} IS NULL)`),
  check('weekly_checkins_pain_lift_check', sql`(${t.painExerciseName} IS NULL OR ${t.painExerciseName} <> '') AND (${t.painExerciseId} IS NULL OR ${t.painExerciseName} IS NOT NULL) AND (${t.painWhere} IS NULL OR ${t.painExerciseName} IS NOT NULL)`),
  check('weekly_checkins_pain_where_check', sql`${t.painWhere} IS NULL OR char_length(${t.painWhere}) BETWEEN 1 AND 200`),
  check('weekly_checkins_pain_offer_status_check', sql`${t.painOfferStatus} IS NULL OR ${t.painOfferStatus} IN ('open', 'accepted', 'declined')`),
  check('weekly_checkins_pain_offer_check', sql`(${t.painExerciseName} IS NULL) = (${t.painOfferStatus} IS NULL)`),
  check('weekly_checkins_pain_injury_check', sql`${t.painInjuryId} IS NULL OR COALESCE(${t.painOfferStatus} = 'accepted', false)`),
  check('weekly_checkins_swap_lift_check', sql`(${t.swapExerciseName} IS NULL OR ${t.swapExerciseName} <> '') AND (${t.swapExerciseId} IS NULL OR ${t.swapExerciseName} IS NOT NULL)`),
  check('weekly_checkins_swap_offer_status_check', sql`${t.swapOfferStatus} IS NULL OR ${t.swapOfferStatus} IN ('open', 'accepted', 'declined')`),
  check('weekly_checkins_swap_offer_check', sql`(${t.swapExerciseName} IS NULL) = (${t.swapOfferStatus} IS NULL)`),
  check('weekly_checkins_swap_change_check', sql`${t.swapChangeId} IS NULL OR COALESCE(${t.swapOfferStatus} = 'accepted', false)`),
])

/**
 * #3890 step 1 (migration 202611221206) — one main lift answered in a weekly check-in: how it felt,
 * whether the engine saw a missed rep that week, and what the app did with the answer. Keyed like
 * `exercisePreferences` and `exerciseEstimates` (user + exercise name, `exerciseId` beside it), scoped
 * by check-in. `userId` is held with a composite foreign key so a row cannot belong to another
 * person's check-in. What the app wrote is a `coach_changes` row; only its id is kept. Stored, no reader and no
 * writer until step 2.
 */
export const weeklyCheckinExercises = pgTable('weekly_checkin_exercises', {
  id:           uuid('id').primaryKey().defaultRandom(),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  checkinId:    uuid('checkin_id').notNull(),
  exerciseId:   uuid('exercise_id').references(() => exerciseLibrary.id, { onDelete: 'set null' }),
  exerciseName: text('exercise_name').notNull(),
  answer:       text('answer').$type<'heavy' | 'about_right' | 'light'>().notNull(),
  missedRep:    boolean('missed_rep'),
  effect:       text('effect').$type<'held' | 'lowered_one_step' | 'offered_step_up' | 'none'>().notNull(),
  offerStatus:  text('offer_status').$type<'open' | 'accepted' | 'declined'>(),
  /** The coach_changes row written for this lift (a lowering, or an accepted step up). The writer
   *  must ownership-check it: a plain FK cannot say "same user". */
  appliedChangeId: uuid('applied_change_id').references(() => coachChanges.id, { onDelete: 'set null' }),
  deletedAt:    timestamp('deleted_at', { withTimezone: true }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  foreignKey({ name: 'weekly_checkin_exercises_checkin_fkey', columns: [t.checkinId, t.userId], foreignColumns: [weeklyCheckins.id, weeklyCheckins.userId] }).onDelete('cascade'),
  unique('weekly_checkin_exercises_lift_key').on(t.checkinId, t.exerciseName),
  uniqueIndex('weekly_checkin_exercises_checkin_exercise_id_key').on(t.checkinId, t.exerciseId).where(sql`exercise_id IS NOT NULL`),
  check('weekly_checkin_exercises_exercise_name_check', sql`${t.exerciseName} <> ''`),
  check('weekly_checkin_exercises_answer_check', sql`${t.answer} IN ('heavy', 'about_right', 'light')`),
  check('weekly_checkin_exercises_effect_check', sql`${t.effect} IN ('held', 'lowered_one_step', 'offered_step_up', 'none')`),
  check('weekly_checkin_exercises_offer_status_check', sql`${t.offerStatus} IS NULL OR ${t.offerStatus} IN ('open', 'accepted', 'declined')`),
  check('weekly_checkin_exercises_offer_check', sql`(${t.effect} = 'offered_step_up') = (${t.offerStatus} IS NOT NULL)`),
  check('weekly_checkin_exercises_applied_check', sql`${t.appliedChangeId} IS NULL OR ${t.effect} = 'lowered_one_step' OR (${t.effect} = 'offered_step_up' AND ${t.offerStatus} = 'accepted')`),
])
