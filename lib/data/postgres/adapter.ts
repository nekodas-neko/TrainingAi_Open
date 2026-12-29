import * as healthConnect from './slices/health-connect'
import * as nativeHealth from './slices/native-health'
import { sumSectionTotals } from './ai-usage-totals'
import type { BudgetWorkout, BudgetBodyMetric } from '@trainingai/shared/nutrition/day-budget'
import { stampNightHrvMethod } from './slices/night-hrv-method'
import { chooseNightHrv, nightHrvMethodFromProvenance, type NightHrvMethod } from '@trainingai/shared/health/night-hrv-method'
import { trackPendingWrite } from '@/lib/observability/pending-writes'
import { scrubErrorText, scrubErrorStack } from '@/lib/observability/scrub-params'
import * as appleHealth from './slices/apple-health'
import * as authData from './slices/auth'
import * as mealLogging from './slices/meal-logging-statuses'
import type { AuthProvider } from '@/lib/auth/identity'
import { randomUUID } from 'crypto'
import { rejectMealImage, mealImageRejectionMessage, FOOD_ITEM_IMAGE_MAX_BYTES } from '@trainingai/shared/nutrition/meal-image'
import { normalizeEmail } from '@trainingai/shared/validation/email'
import { QUANTITY_MULTIPLIER_MIN, QUANTITY_MULTIPLIER_MAX, quantityMultiplierInRange } from '@trainingai/shared/nutrition/quantity-bounds'
import { NotFoundError, UserFacingError, isBusyError, isSavedMealDeletedError, SAVED_MEAL_DELETED_WARNING, isFoodLogDeletedError, FOOD_LOG_DELETED_WARNING, SupplementDeletedError, isSupplementDeletedError, SUPPLEMENT_DELETED_WARNING, ActivityDeletedError, isActivityDeletedError, ACTIVITY_DELETED_WARNING, SLEEP_NIGHT_REMOVED_WARNING, VALUE_DISCARDED_WARNING_PREFIX, STORED_WITHOUT_READ_WARNING } from '@trainingai/shared/errors'
import { eq, and, or, inArray, notInArray, gt, gte, lt, lte, asc, desc, sql, ne, isNotNull, isNull, getTableColumns } from 'drizzle-orm'
import { getDb, getPool } from './client'
import { repointStoredExerciseNames, lockCollidingLiftWrites, lockRenameAccounts } from './exercise-name-tables'
import { lockProgramsUsingExerciseName } from './program-row-lock'
import { withUserLock } from './user-lock'
import { cloudNightShape, cloudNightRecording, toSleepSessions } from './sleep-session-rows'
import { withBoundedLockWait, lockLiftWrites, lockAccountRow, lockAccountThenWorkout } from '../../coach/lock-wait'
import { estWorkoutKcal, plausibleSessionActiveMin } from '@trainingai/shared/health/workout-energy'
import { ouraIdForActivityType } from '@trainingai/shared/health/daily-energy'
import { ageFromDob } from '@trainingai/shared/date-utils'
import { errorLog } from '@trainingai/shared/logger'
import { buildBodyFatCalibration } from '@/lib/health/body-fat-calibration-build'
import { mergePreferences, type UserPreferences } from '@trainingai/shared/user/preferences'
import * as s from './schema'
import { collapseOnConflict, keepLatestNonNull } from './collapse-conflicts'
import { invitedEmails } from './schema'
import { resolveSyncCursor } from '@trainingai/shared/sync/cursor'
import { isRetryableWriteError } from '@trainingai/shared/sync/retryable-error'
import { ingestDayRejection } from '@trainingai/shared/validation/ingest-clock'
import { isSupersededEdit, editStampFromPayload, SUPERSEDED_WARNING, UNSTAMPED_WARNING, type EditStamp } from '@trainingai/shared/sync/edited-at'
import { shouldPrune } from './retention-throttle'
import { inSequence } from './in-sequence'
import { pageWithTies } from './sync-page'

/** Q-481 — at most one `applied_mutations` prune per day per process. */
/** Spent one-offs whose stored plans one preferences read restates; the rest wait for the next read (#4007). */
const MAX_RESTATES_PER_READ = 3
const APPLIED_MUTATIONS_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000
import { measuredAtMs, cadenceSecFromDs, decodeEventBody, hexToBytes, eventName, motionLowIntensity } from '@/lib/oura-ble/decode'

/** Hard cap on `getOuraRawSamplesForTags`' lookback — the scan is over the biggest table in the DB
 *  (812k rows). Exported so callers size their own lookback against it rather than asking for more
 *  and being silently clamped, which is what `maybeRefitDaytimeHrvModel` was doing at 60 days. */
export const MAX_RAW_SAMPLE_WINDOW_DAYS = 31
import { classifyClockRegression, resolveDsToMs, resolveMsToDs, dsToMs, msToDs, type ClockAnchor, type ClockOffsets } from '@/lib/oura-ble/clock'
import { spo2PctFromR } from '@/lib/oura-ble/spo2'
import { numericField as numArr } from '@trainingai/shared/health/night-vitals'
import { dayStepCountsByDate } from '@trainingai/shared/health/activity-steps'
import { applyDaySteps } from './slices/day-steps'
import { readSwitchDay } from '@trainingai/shared/health/switch-day-read'
import { latestIllnessFromDerived } from '@trainingai/shared/health/illness-radar'
import { liveReadinessReadingForDay } from '@trainingai/shared/health/live-readiness'
import { extractNightlyTrainingSamples, fitDaytimeHrvModel, MIN_TRAINING_SAMPLES } from '@trainingai/shared/health/daytime-hrv-model'
import { restTrendsFromRows } from '@trainingai/shared/ai-periodization/daily-rest-inputs'
import { DayCheckinScalesSchema, DayCheckinExtrasSchema, dayCheckinHasAnswers, resolveVsAnswer, dayCheckinColumnsNotGiven, type DayCheckinColumn } from '@trainingai/shared/validation/day-checkin'
import { answeredEveningScales, answeredMorningScales } from '@trainingai/shared/health/self-report'
import { MoodFieldsSchema } from '@trainingai/shared/validation/mood-log'
import { FoodItemPushSchema } from '@trainingai/shared/validation/food-item'
import { sanitiseFoodItemNutrition } from '@trainingai/shared/nutrition/scan-totals'
import { normalizeMealGroupName } from '@trainingai/shared/nutrition/meal-group-name'
import { summariseSupplementDay } from '@trainingai/shared/nutrition/supplement-day-totals'
import { resolveLoggedDose } from '@trainingai/shared/nutrition/supplement-dose-freeze'
import { OuraDailySummaryPushSchema, OuraDailyDerivedPushSchema } from '@trainingai/shared/validation/oura-summary'
import { SessionRpeSchema } from '@trainingai/shared/validation/session-rpe'
import {
  validMeasurementCmOrNull,
  validWeightKgOrNull,
  validBodyFatPctOrNull,
  validCaloriesOrNull,
  validMacroGOrNull,
  validStepsOrNull,
  validDistanceKmOrNull,
  validRestingHrOrNull,
  validHrvMsOrNull,
  validSpo2PctOrNull,
  validWaterMlOrNull,
  validWaterMlDeltaOrNull,
  WATER_ML_MAX,
} from '@trainingai/shared/validation/body-metrics'
import { sleepImplausibleReason, oneRmImplausible, MAX_PLAUSIBLE_ONE_RM_KG } from '@trainingai/shared/validation/plausibility'
import { perMinuteMovementSeries } from './slices/movement-series'
import { sourceActivitySessions } from './slices/activity-sessions'
import { ouraDaytimeHighStress } from '@/lib/oura/cloud/readiness-signals-map'
import { overnightRecoveryHours, recoveryContributors } from './slices/readiness-signals'
import { parseManualNight, isManualSleepRemoval, ManualSleepRemovePayloadSchema } from '@trainingai/shared/health/manual-sleep'
import { PartialNightPayloadSchema } from '@trainingai/shared/health/partial-night'
import { withNightRescore, partialNightRescore, scoreNightForDate, RESCORE_WINDOW_DAYS } from '@/lib/health/rescore-nights'
import { withImportRescore } from '@/lib/health/rescore-imported-days'
import { fillMissingOvernightHrv } from './overnight-hrv-backfill'
import { SLEEP_SCORE_HISTORY_DAYS } from '@trainingai/shared/health/sleep-score-for-date'
import { ActivityLogBody, activityClashMessage, deriveEndTime, sameActivity } from '@trainingai/shared/validation/activity-log'
import { averagePaceSecPerKm } from '@trainingai/shared/activity/route-summary'
import { HEALTH_CONNECT_SOURCE } from '@trainingai/shared/health/health-connect-workouts'
import { describeZodFailure } from './push-error-detail'
import { isBlankInjuryArea, normalizeInjuryArea } from '@trainingai/shared/injury-area'
import type { WorkoutRepository, HealthConnectActivityLogInput, HealthConnectActivityLogOutcome, UserGoals, EnsuredWorkoutSession, SessionLoad, SessionVolume, YearReviewTotals, YearReviewTopExercise, UnitFixResult, SyncDelta, IncomingMutation, PushResult, OuraRawSampleInput, OuraRawSampleSummary, OuraRawSampleLatest, OuraRawSampleRow, FitnessTest, RunningPlan, PrescribedRun, PrescribedRunUpdate, AiCallLogInput, AiCallUsageSummary, ScaleRawSampleInput, ScalePendingSample, LastRealOneRm, BloodPanel, BloodPanelInput, BloodAnalyte, StrapStatusWrite, StrapStatusRow, OuraLinkStatsWrite, DetectionEventWrite } from '../repository'
import { FitnessTestBody } from '@trainingai/shared/validation/fitness-test'
import { PrescribedRunPatchBody } from '@trainingai/shared/validation/prescribed-run'
import type {
  User,
  Program,
  ProgressionStyle,
  WorkoutSession,
  ExerciseLog,
  SetLog,
  ExerciseHistoryLogRow,
  BodyMetrics,
  ActivityLog,
  ActivityType,
  SleepSession,
  SleepVerdictRecord,
  ReadinessVerdictRecord,
  NextSessionRecommendation,
  ActivityLevel,
  FitnessGoal,
  MoodLog,
  GoalRecommendation,
} from '@trainingai/shared/types'
import type { ExerciseLibraryEntry, MuscleAssignment, ProgramPhase, ProgramPhaseType, PhaseSetWithPhases, ExerciseType } from '@trainingai/shared/types/program'
import type {
  MealType, FoodItem, FoodLog, NutritionTargetsInput,
  DietarySeverity,
} from '@trainingai/shared/types/nutrition'
import type { Injury } from '@trainingai/shared/types/injury'
import type { Supplement, SupplementWithStatus, SupplementDose, SupplementVial } from '@trainingai/shared/types/supplement'
import * as n from './slices/nutrition'
import { isUuid } from '@trainingai/shared/validation/uuid'
import * as coverageSlice from './slices/input-coverage'
import * as mp from './slices/meal-plans'
import * as social from './slices/social'
import * as friendReactions from './slices/friend-reactions'
import * as friendChallenges from './slices/friend-challenges'
import type { CreateChallengeBody } from '@trainingai/shared/validation/friend-challenges'
import * as trainer from './slices/trainer'
import type { AssignProgramBody, HeldRelationship } from '@trainingai/shared/validation/trainer'
import type { AddReactionBody } from '@trainingai/shared/validation/friend-reactions'
import * as prog from './slices/programs'
import * as period from './slices/periodization'
import { getSessionReadLogs } from './slices/session-read'
import { listExercisePreferences, consumeLiftOneShot, type ClearedOneShot } from './slices/exercise-preferences'
import { getCheckinSessionBudgetMin, listCheckinHeldLifts, writeRestDay } from './slices/weekly-checkin'
import * as userStatsSlice from './slices/user-stats'
import * as oura from './slices/oura'
import { dropSessionHrr } from './session-hrr-memo'
import { readRawFrames, readRecentRawFrames, DS_BUCKET_SPAN } from './slices/oura-raw-frames'
import { runOuraRollup } from '@/lib/oura-ble/rollup/run'
import { createPostgresRollupIO } from './rollup-io'
import { nodeModelRuntime } from '@/lib/oura-models/inference/runtime-node'
import { ensureServerOuraConstants } from '@/lib/oura-models/constants-inject'
import { getDaytimeStressConstants } from '@/lib/oura-models/constants'
import { hasDaytimeStressConstants, setDaytimeStressConstants } from '@/lib/health/daytime-stress'
import { runStressBackfill } from '@/lib/oura-ble/stress-backfill'
import { packOuraRawBuckets, countPackableBuckets, claimAutoPackSlot, AUTOPACK_MAX_BUCKETS } from './slices/oura-raw-pack'
import * as bodyBattery from './slices/body-battery'
import * as agentActions from './slices/agent-actions'
import * as accountDeletion from './slices/account-deletion'
import * as adminGrants from './slices/admin-grants'
import type { AccountDeletionResult } from './slices/account-deletion'
import * as colmi from './slices/colmi'
import * as hcIntervals from './slices/health-connect-intervals'
import { getNativeMovementIntervals } from './slices/native-movement'
import * as hcHistory from './slices/health-connect-history-import'
import * as shadowReadinessSlice from './slices/shadow-readiness'
import * as nativeRefreshTokens from './slices/native-refresh-tokens'
import * as assistantKeys from './slices/assistant-keys'
import * as ouraCloudTokens from './slices/oura-cloud-tokens'
import * as sourceNotes from './slices/source-notes'
import { assignFriendCode } from './friend-code'
import { mergeSet, initialSourceMap, HEALTH_SOURCES, type HealthSource, type SourceColumn } from '@/lib/data/health-source'
import type {
  PeriodizationPhase,
  AiPrescription,
  Baseline1rmEntry,
  PendingTransition,
  PrescriptionStatus,
} from '@trainingai/shared/types/ai-periodization'

// Per-field provenance columns for body_metrics (migration 120). One place; shared with the merge.
const BODY_METRICS_SOURCE_COLS: SourceColumn[] = [
  { prop: 'weightKg', col: 'weight_kg' }, { prop: 'bodyFatPct', col: 'body_fat_pct' },
  { prop: 'calories', col: 'calories' }, { prop: 'proteinG', col: 'protein_g' },
  { prop: 'carbsG', col: 'carbs_g' }, { prop: 'fatG', col: 'fat_g' },
  { prop: 'steps', col: 'steps' }, { prop: 'distanceKm', col: 'distance_km' },
  { prop: 'restingHeartRate', col: 'resting_heart_rate' }, { prop: 'hrvMs', col: 'hrv_ms' },
  { prop: 'spo2Pct', col: 'spo2_pct' }, { prop: 'waterMl', col: 'water_ml' },
  { prop: 'activeCalories', col: 'active_calories' }, { prop: 'waistCm', col: 'waist_cm' },
  { prop: 'chestCm', col: 'chest_cm' }, { prop: 'armCm', col: 'arm_cm' },
  { prop: 'thighCm', col: 'thigh_cm' }, { prop: 'hipCm', col: 'hip_cm' },
  { prop: 'neckCm', col: 'neck_cm' },
  { prop: 'skeletalMusclePct', col: 'skeletal_muscle_pct' }, { prop: 'fatFreeMassKg', col: 'fat_free_mass_kg' },
  { prop: 'subcutaneousFatPct', col: 'subcutaneous_fat_pct' }, { prop: 'visceralFatIndex', col: 'visceral_fat_index' },
  { prop: 'bodyWaterPct', col: 'body_water_pct' }, { prop: 'muscleMassKg', col: 'muscle_mass_kg' },
  { prop: 'boneMassKg', col: 'bone_mass_kg' }, { prop: 'proteinPct', col: 'protein_pct' },
  { prop: 'bmrKcal', col: 'bmr_kcal' }, { prop: 'metabolicAge', col: 'metabolic_age' },
]
import { aestMidnight, toAestDay, todayInTz, todayDayOfWeek, dateStrMidnightInTz, shiftDateStr, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { isPreRekey } from '@/lib/oura/cloud-freshness'
import { beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { loadNightTemperature } from '@/lib/health/night-temperature'
import { clampWindowStart } from '@trainingai/shared/workout/time-audit'
import { computeAiDynamicNextSession, TEMP_ALERT_THRESHOLD_C, type AiDynamicInput } from '@trainingai/shared/ai-periodization/ai-dynamic'
import { loggedAsSession, programSessionFor } from '@trainingai/shared/workout/session-identity'
import { NO_PROGRAM_PHASE, collectDayNames } from '@trainingai/shared/workout/no-program'
import { computeMuscleRecovery } from '@trainingai/shared/ai-periodization/muscle-recovery'
import { suggestedSoreMuscles } from '@trainingai/shared/checkin/suggested-soreness'
import { resolveSelfReportedSick } from '@trainingai/shared/ai-periodization/signals'
import { mround } from '@trainingai/shared/1rm'
import { computeSetAggregates, computeIntensityPct } from '@trainingai/shared/workout/set-aggregates'
import {
  DEFAULT_CALIBRATED_SOURCE,
  type BodyFatCalibration,
} from '@trainingai/shared/health/body-fat-calibration'
// 1 lb = 0.45359237 kg exactly. Shared since BF-141, because the lb/kg toggle needs the same
// number on the client and a second copy is how two implementations of one metric begin.
import { LBS_TO_KG } from '@trainingai/shared/workout/units'
import { logError, logWarn } from '@/lib/observability/log-error'
import { notEmptiedWorkoutSql } from '@/lib/data/postgres/emptied-workout'
import { finishWorkoutSessionRow } from '@/lib/workout/delete-session'

/** #3044. How long a Health Connect session is safe from a window sweep after it is stored. */
const SWEEP_MIN_AGE_MS = 15 * 60_000

/** The push domains whose writes can move a day's workout windows, so drop cached zone minutes
 *  (#3850). A push holding any of them collects its drops into one write (#3862). */
const ZONE_DROP_DOMAINS: ReadonlySet<string> = new Set(['activity_logs', 'complete_workout', 'workout_session_delete', 'exercise_log_delete'])

interface LbsToKgLogRow {
  id: string
  exerciseName: string
  loggedAt: Date
  estimated1rm: number | null
  target80: number | null
  volume: number | null
  /** Set once the lbs-to-kg fix has converted this log (issue 2383). */
  unitFixAppliedAt: Date | null
}

interface LbsToKgSetRow {
  id: string
  exerciseLogId: string
  setNumber: number
  weightKg: number
  reps: number
}

interface LbsToKgFixSet {
  id: string
  setNumber: number
  reps: number
  oldWeightKg: number
  newWeightKg: number
  newIntensityPct: number | null
}

interface LbsToKgFixLog {
  exerciseLogId: string
  exerciseName: string
  loggedAt: Date
  oldEstimated1rm: number | null
  newEstimated1rm: number | null
  oldTarget80: number | null
  newTarget80: number | null
  oldVolume: number | null
  newVolume: number | null
  sets: LbsToKgFixSet[]
}

interface LbsToKgFixExercise {
  exerciseName: string
  oldPersonalRecord: number | null
  newPersonalRecord: number | null
  newPersonalRecordAchievedAt: Date | null
}

interface LbsToKgFix {
  logs: LbsToKgFixLog[]
  exercises: LbsToKgFixExercise[]
  /** In-range logs left alone because an earlier Apply already converted them (issue 2383). */
  alreadyConverted: number
}

type SqlTx = { execute: (query: ReturnType<typeof sql>) => Promise<{ rows: unknown[]; rowCount?: number | null }> }

/**
 * Issue 2721: lock a log this user owns and read its stamp. `null` when the log is absent or not
 * this user's. exercise_logs has no user_id, so ownership is through the session, as everywhere.
 */
async function lockOwnedExerciseLogStamp(
  tx: SqlTx,
  userId: string,
  exerciseLogId: string,
): Promise<{ clientEditedAt: Date | null } | null> {
  const locked = await tx.execute(sql`
    SELECT client_edited_at FROM exercise_logs
    WHERE id = ${exerciseLogId}
      AND workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = ${userId})
    FOR UPDATE
  `)
  const row = locked.rows[0] as { client_edited_at: Date | string | null } | undefined
  if (!row) return null
  return { clientEditedAt: row.client_edited_at == null ? null : new Date(row.client_edited_at) }
}

/**
 * Issue 2721: move `updated_at` on a log and every one of its sets without changing their content,
 * so the delta pull (which cursors `exercise_logs` and `set_logs` separately, each on its own
 * `updated_at`) carries the server's copy back to a device whose stale push was just skipped.
 * Scoped to the user's own log, which the caller has already locked.
 * `lib/workout/exercise-log-edits.ts` runs the same two statements on its own pg client.
 */
async function touchExerciseLogTree(tx: SqlTx, userId: string, exerciseLogId: string): Promise<void> {
  const touched = await tx.execute(sql`
    UPDATE exercise_logs SET updated_at = now()
    WHERE id = ${exerciseLogId}
      AND workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = ${userId})
  `)
  if (touched.rowCount !== 1) throw new NotFoundError('Exercise log')
  await tx.execute(sql`
    UPDATE set_logs SET updated_at = now()
    WHERE exercise_log_id IN (
      SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
      WHERE el.id = ${exerciseLogId} AND ws.user_id = ${userId}
    )
  `)
}

/**
 * Issue 2952: rewrite a renamed exercise in every program that uses it, and move `updated_at` on
 * each of those programs in the same statement. The delta re-sends a program's whole subtree only
 * when the program's own `updated_at` moved (LB-66), so without the bump a phone's program mirror
 * kept the old name until the program was next edited. The bump covers exactly the programs whose
 * rows this rewrite changed, whoever owns them, because the rewrite itself is by name across the
 * shared exercise library; a program that does not use the exercise is left alone.
 *
 * #4096: those programs are locked first, in id order, then the exercise rows are changed. The editor's
 * save locks its program and then the exercise rows; this used to go the other way round and could end in
 * a deadlock with it (and with a second rename over the same programs).
 *
 * That wait is bounded by `lockWait`, like the Coach's program locks: behind a long holder (a save of a big program,
 * an account deletion's cascade) it ends as 55P03, which both rename routes answer as the clean "busy" 409, with
 * nothing written yet, instead of running into the pool's 15 s statement timeout (57014).
 */
async function renameSessionExercises(tx: SqlTx, oldName: string, newName: string): Promise<void> {
  await withBoundedLockWait(tx as never, () => lockProgramsUsingExerciseName(tx, oldName))
  await tx.execute(sql`
    WITH renamed AS (
      UPDATE session_exercises SET exercise_name = ${newName}
      WHERE exercise_name = ${oldName}
      RETURNING session_id
    )
    UPDATE programs SET updated_at = now()
    WHERE id IN (SELECT ps.program_id FROM program_sessions ps JOIN renamed r ON r.session_id = ps.id)
  `)
}

// Pure computation shared by preview and apply — converts each affected set's
// weight from lbs (mistakenly stored as kg) to true kg, rounds to the nearest
// 0.5kg dumbbell increment, and rescales the derived estimated1rm/target80/
// volume/intensity figures by the same factor. The per-exercise personal
// record is then recomputed as the max estimated1rm across both the
// (rescaled) in-range logs and the untouched out-of-range logs.
function computeLbsToKgFix(
  exerciseNames: string[],
  allLogs: LbsToKgLogRow[],
  allSets: LbsToKgSetRow[],
  currentPRs: Map<string, number>,
  cutoff: Date,
): LbsToKgFix {
  // Issue 2383: a log the fix already converted is never converted again. Its stored figures are the
  // corrected ones, so it still counts toward the personal record, as an untouched log does.
  const inRangeLogs = allLogs.filter(l => l.loggedAt < cutoff && !l.unitFixAppliedAt)
  const outOfRangeLogs = allLogs.filter(l => l.loggedAt >= cutoff || l.unitFixAppliedAt)

  const setsByLog = new Map<string, LbsToKgSetRow[]>()
  for (const set of allSets) {
    const arr = setsByLog.get(set.exerciseLogId) ?? []
    arr.push(set)
    setsByLog.set(set.exerciseLogId, arr)
  }

  const logs: LbsToKgFixLog[] = inRangeLogs.map(log => {
    const sets: LbsToKgFixSet[] = (setsByLog.get(log.id) ?? []).map(set => ({
      id: set.id,
      setNumber: set.setNumber,
      reps: set.reps,
      oldWeightKg: set.weightKg,
      newWeightKg: mround(set.weightKg * LBS_TO_KG, 0.5),
      newIntensityPct: null,
    }))

    const newEstimated1rm = log.estimated1rm && log.estimated1rm > 0
      ? mround(log.estimated1rm * LBS_TO_KG, 0.25)
      : log.estimated1rm
    const newTarget80 = newEstimated1rm && newEstimated1rm > 0
      ? mround(newEstimated1rm * 0.8, 0.25)
      : log.target80
    const newVolume = sets.length > 0
      ? computeSetAggregates(sets.map(set => set.newWeightKg), sets.map(set => set.reps)).volume
      : log.volume

    for (const set of sets) {
      set.newIntensityPct = newEstimated1rm ? computeIntensityPct(set.newWeightKg, newEstimated1rm) : null
    }

    return {
      exerciseLogId: log.id,
      exerciseName: log.exerciseName,
      loggedAt: log.loggedAt,
      oldEstimated1rm: log.estimated1rm,
      newEstimated1rm,
      oldTarget80: log.target80,
      newTarget80,
      oldVolume: log.volume,
      newVolume,
      sets,
    }
  })

  const exercises: LbsToKgFixExercise[] = exerciseNames.map(exerciseName => {
    const candidates: { value: number; achievedAt: Date }[] = []
    for (const log of outOfRangeLogs) {
      if (log.exerciseName === exerciseName && log.estimated1rm && log.estimated1rm > 0) {
        candidates.push({ value: log.estimated1rm, achievedAt: log.loggedAt })
      }
    }
    for (const log of logs) {
      if (log.exerciseName === exerciseName && log.newEstimated1rm && log.newEstimated1rm > 0) {
        candidates.push({ value: log.newEstimated1rm, achievedAt: log.loggedAt })
      }
    }
    const best = candidates.reduce<{ value: number; achievedAt: Date } | null>(
      (max, c) => (!max || c.value > max.value) ? c : max, null,
    )

    return {
      exerciseName,
      oldPersonalRecord: currentPRs.get(exerciseName) ?? null,
      newPersonalRecord: best?.value ?? null,
      newPersonalRecordAchievedAt: best?.achievedAt ?? null,
    }
  })

  const alreadyConverted = allLogs.filter(l => l.loggedAt < cutoff && l.unitFixAppliedAt).length
  return { logs, exercises, alreadyConverted }
}

function toUnitFixResult(fix: LbsToKgFix): UnitFixResult {
  return {
    alreadyConverted: fix.alreadyConverted,
    logs: fix.logs.map(log => ({
      exerciseLogId: log.exerciseLogId,
      exerciseName: log.exerciseName,
      loggedAt: log.loggedAt,
      oldEstimated1rm: log.oldEstimated1rm,
      newEstimated1rm: log.newEstimated1rm,
      oldVolume: log.oldVolume,
      newVolume: log.newVolume,
      sets: log.sets.map(set => ({
        setNumber: set.setNumber, reps: set.reps,
        oldWeightKg: set.oldWeightKg, newWeightKg: set.newWeightKg,
      })),
    })),
    exercises: fix.exercises.map(ex => ({
      exerciseName: ex.exerciseName,
      oldPersonalRecord: ex.oldPersonalRecord,
      newPersonalRecord: ex.newPersonalRecord,
    })),
  }
}

// Throttled retention prune for error_events — fires at most once per 24h,
// fire-and-forget, mirroring the oura_heartrate prune pattern.
let lastErrorEventPrune = 0
const ERROR_EVENT_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

// Throttled retention prune for app_load_metrics (BF-19, same pattern). Kept **14 days**, not 30:
// this is one row per page load rather than one per exception, so it is the highest-volume
// observability table in the app, and its whole question — "is this route slower this week than
// last" — needs two weeks, not four. The entry asked for a cap "from day one, not later" because
// error_events reached 52 MB before anyone looked.
let lastAppLoadPrune = 0
const APP_LOAD_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

// Throttled retention prune for ai_call_log (same pattern) — observability
// metadata, kept 30 days like error_events.
let lastAiCallLogPrune = 0
const AI_CALL_LOG_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

// step_live_windows retention (Oura data-culling, Sub-plan A Lever 3): the table was unbounded
// (schema comment claimed 7-day but nothing enforced it). Their steps are folded into
// body_metrics/oura_daily_derived long before this, so 30 days is ample. Throttled once/24h.
let lastStepWindowPrune = 0
const STEP_WINDOW_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

// oura_accel_chunks retention (7-day recount/calibration window). Was awaited on every insert (H-5c)
// — a transient delete lock would 500 an accel POST that already succeeded semantically; now
// throttled + fire-and-forget like its siblings.
let lastAccelChunkPrune = 0
const ACCEL_CHUNK_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

/** TN-54. One mapper for both strap-status read paths — same reason as `rowToAnalyte` below: a
 *  field missed in a row→object map fails silently, and here it would fail as "the strap looks
 *  fine", which is the exact reading this table exists to make impossible. */
function rowToStrapStatus(r: {
  id: number; recordedAt: Date; state: string; batteryPercent: number | null
  lastSampleAt: Date | null; consecutiveFailures: number; worn: boolean | null
}): StrapStatusRow {
  return {
    id: r.id,
    recordedAt: r.recordedAt,
    state: r.state,
    batteryPercent: r.batteryPercent,
    lastSampleAt: r.lastSampleAt,
    consecutiveFailures: r.consecutiveFailures,
    worn: r.worn,
  }
}

/**
 * BF-1. One mapper for both read paths, per the standing rule that a missed field in a row→object
 * map fails silently as "the save does not persist" — and this shape has eight nullable columns.
 */
function rowToAnalyte(r: {
  analyteKey: string; label: string; unit: string | null; valueNum: number | null
  valueOperator: string | null; refLow: number | null; refHigh: number | null; flagText: string | null
}): BloodAnalyte {
  return {
    analyteKey: r.analyteKey,
    label: r.label,
    unit: r.unit,
    valueNum: r.valueNum,
    valueOperator: r.valueOperator === '<' || r.valueOperator === '>' ? r.valueOperator : null,
    refLow: r.refLow,
    refHigh: r.refHigh,
    flagText: r.flagText,
  }
}

/** Maps a unique violation (23505) on the library name to the 409 the pre-check gives; any other error passes through. */
function libraryNameTaken(err: unknown, name: string): unknown {
  const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code
  return code === '23505' ? new UserFacingError(`An exercise named "${name}" already exists`, 409) : err
}

/** The answer for a workout item held behind an earlier item of the same workout that was held (#4581). */
const HELD_BEHIND_TEXT = 'An earlier set of this workout is waiting to be saved, so this one waits behind it. Try again in a moment.'

function workoutSessionIdOf(payload: unknown): string | null {
  const id = (payload as { workoutSessionId?: unknown } | null | undefined)?.workoutSessionId
  // Lower-cased: the schema takes a uuid in either case and the database folds it, so two spellings are one workout.
  return typeof id === 'string' && id.length > 0 ? id.toLowerCase() : null
}

export class PostgresWorkoutRepository implements WorkoutRepository {
  async applyHealthConnectBatch(userId:string,batch:import('@trainingai/shared/validation/health-connect-import').AcceptedHealthConnectBatch,timezone?:string){return healthConnect.applyHealthConnectBatch(this.db,userId,batch,timezone)}
  async listOwedImportDays(userId: string) { return nativeHealth.listOwedImportDays(this.db, userId) }
  async clearOwedImportDay(userId: string, day: string) { return nativeHealth.clearOwedImportDay(this.db, userId, day) }
  async setOwedImportDay(userId: string, day: string, owed: import('../repository').OwedImportDay | null) { return nativeHealth.setOwedImportDay(this.db, userId, day, owed) }
  async rebuildHealthConnect(userId:string,timezone:string){return withImportRescore(this,userId,timezone,'health_connect_native',owe=>healthConnect.rebuildHealthConnect(this.db,userId,timezone,owe))}
  async applyAppleHealthBatch(userId:string,batch:import('@trainingai/shared/validation/apple-health-import').AppleImportBatch,timezone?:string){return appleHealth.applyAppleHealthBatch(this.db,userId,batch,timezone)}
  async rebuildAppleHealth(userId:string,timezone:string){return withImportRescore(this,userId,timezone,'apple_health',owe=>appleHealth.rebuildAppleHealth(this.db,userId,timezone,owe))}

  /** Last daytime-HRV refit ATTEMPT per user (see maybeRefitDaytimeHrvModel). Static because the
   *  throttle must outlive any single repository instance within the process. */
  private static readonly lastHrvRefitAttemptMs = new Map<string, number>()

  /** Q-481 — last opportunistic `applied_mutations` prune. Static for the same reason. */
  private static lastAppliedMutationsPrune = 0

  private get db() { return getDb() }

  // ── Users ─────────────────────────────────────────────────────────────────
  private rowToUser(r: typeof s.users.$inferSelect): User {
    return {
      id: r.id,
      oauthSub: r.oauthSub ?? undefined,
      email: r.email,
      name: r.name ?? undefined,
      isActive: r.isActive,
      isAdmin: r.isAdmin,
      createdAt: r.createdAt,
      displayName: r.displayName ?? undefined,
      heightCm: r.heightCm ?? undefined,
      dateOfBirth: r.dateOfBirth ?? undefined,
      // LB-42. The API field keeps its name and now reads the ONE column: `target_weight_kg`, the
      // one the Health page renders. `weight_goal_kg` has no reader left. Keeping the field name
      // is what lets the Edit Profile sheet and the Goals accordion converge on one value without
      // a coordinated client change — the two editors were the whole bug.
      weightGoalKg: r.targetWeightKg ?? undefined,
      avatar: r.avatar ?? undefined,
      timezone: r.timezone ?? DEFAULT_TZ,
      sex: r.sex ?? undefined,
      friendCode: r.friendCode ?? null,
      equippedTitle: r.equippedTitle ?? null,
      activityLevel: (r.activityLevel as ActivityLevel | null) ?? undefined,
      fitnessGoal: (r.fitnessGoal as FitnessGoal | null) ?? undefined,
      lastGoalReviewAt: r.lastGoalReviewAt ?? undefined,
      sessionsValidFrom: r.sessionsValidFrom ?? null,
      signInsValidFrom: r.signInsValidFrom ?? null,
    }
  }

  private rowToGoalRecommendation(r: typeof s.goalRecommendations.$inferSelect): GoalRecommendation {
    return {
      id: r.id,
      userId: r.userId,
      createdAt: r.createdAt,
      source: r.source as GoalRecommendation['source'],
      recommendedStepsGoal: r.recommendedStepsGoal ?? undefined,
      recommendedCalories: r.recommendedCalories ?? undefined,
      recommendedProteinG: r.recommendedProteinG ?? undefined,
      recommendedCarbsG: r.recommendedCarbsG ?? undefined,
      recommendedFatG: r.recommendedFatG ?? undefined,
      recommendedWaterMl: r.recommendedWaterMl ?? undefined,
      recommendedActivityLevel: (r.recommendedActivityLevel as ActivityLevel | null) ?? null,
      reasoning: r.reasoning ?? undefined,
      insights: r.insights ?? undefined,
      dataQualityNote: r.dataQualityNote ?? undefined,
      status: r.status as GoalRecommendation['status'],
      appliedAt: r.appliedAt ?? undefined,
      dismissedAt: r.dismissedAt ?? undefined,
    }
  }

  async upsertUser(user: Omit<User, 'id' | 'createdAt' | 'isActive' | 'isAdmin'>, forceActive?: boolean): Promise<User> {
    // LA-61: normalised here, at the boundary, so no caller can store or match a raw provider value.
    const email = normalizeEmail(user.email)
    const invited = forceActive ?? await this.isInvited(email)
    const r = await this.db.transaction(async x => {
      // #3797: this upsert is also a link, when a password account registered the address between
      // sign-in's lookup and here. A password it clears ends that password's native sign-ins, as
      // `linkOAuthAccount` does. Read without a lock to find whose families to lock first (see
      // `lockEveryNativeFamily`); a row registered after this read is new and inactive, and an
      // inactive account is never issued a native sign-in.
      const [prior] = user.oauthSub
        ? await x.select({ id: s.users.id, passwordHash: s.users.passwordHash, oauthSub: s.users.oauthSub }).from(s.users)
          .where(eq(sql`lower(${s.users.email})`, email)).limit(1)
        : []
      if (prior) await nativeRefreshTokens.lockEveryNativeFamily(x, prior.id)
      let [r] = await x.insert(s.users)
        .values({ oauthSub: user.oauthSub ?? null, email, name: user.name ?? null, isActive: invited })
        .onConflictDoUpdate({
          target: s.users.email,
          set: {
            name: sql`EXCLUDED.name`,
            oauthSub: sql`COALESCE(${s.users.oauthSub}, EXCLUDED.oauth_sub)`,
            passwordHash: sql`CASE WHEN ${s.users.oauthSub} IS NULL AND EXCLUDED.oauth_sub IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE user_id = users.id)
              THEN NULL ELSE ${s.users.passwordHash} END`,
          },
          setWhere: or(isNull(s.users.oauthSub), eq(s.users.oauthSub, user.oauthSub ?? '')),
        })
        .returning()
      if (!r) {
        throw new Error('Email is already linked to another Google account')
      }

      // #3797 item 3: linking onto an existing row activates it when the address is invited and
      // verified, as the insert above does for a new row. It never deactivates. #5038: the invite is
      // read again under the row's lock, and the switch is Activate's (`switchOnByInvite`).
      const switchedOn = invited && !r.isActive && !!user.oauthSub && !prior?.oauthSub
        && await authData.switchOnByInvite(x, r.id)
      if (switchedOn) {
        ;[r] = await x.select().from(s.users).where(eq(s.users.id, r.id))
      } else if (prior?.passwordHash && r.id === prior.id && r.passwordHash === null) {
        await nativeRefreshTokens.revokeEveryNativeSignIn(x, r.id)
        await authData.endSignInsBefore(x, r.id) // #3829: and its web sessions
        await assistantKeys.revokeEveryAssistantKey(x, r.id) // #5019: and its assistant keys
      }
      if (user.oauthSub) {
        await x.insert(s.authIdentities).values({ userId: r.id, provider: 'google', subject: user.oauthSub, email }).onConflictDoNothing()
      }
      return r
    })
    return this.ensureUserDefaults(this.rowToUser(r))
  }

  /**
   * #5022. The code for an account that has none, or the one it already has. A failure is logged and
   * answered with nothing: the account or the link is already written, and the next profile read tries
   * again.
   */
  async giveMissingFriendCode(userId: string): Promise<string | undefined> {
    try {
      return await assignFriendCode(this.db, userId, { onlyIfMissing: true }) ?? undefined
    } catch (err) {
      logError('[friend code] could not give one', err)
      return undefined
    }
  }

  async regenerateFriendCode(userId: string): Promise<string | null> {
    return assignFriendCode(this.db, userId)
  }

  private async ensureUserDefaults(returnedUser: User): Promise<User> {
    if (!returnedUser.friendCode) {
      returnedUser.friendCode = await assignFriendCode(this.db, returnedUser.id, { onlyIfMissing: true }) ?? undefined
    }

    // Gate all seeding behind a single existence check — established users skip 4+ queries per login.
    const [hasStyles] = await this.db
      .select({ id: s.progressionStyles.id })
      .from(s.progressionStyles)
      .where(eq(s.progressionStyles.userId, returnedUser.id))
      .limit(1)

    if (!hasStyles) {
      const uid = returnedUser.id
      const allStyleDefs = [
        { name: 'Hypertrophy', sets: [
          { setNumber: 1, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 2, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 3, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 4, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
        ]},
        { name: 'Strength', sets: [
          { setNumber: 1, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 2, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 3, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 4, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 5, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
        ]},
        { name: 'Peak', sets: [
          { setNumber: 1, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 2, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 3, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
        ]},
        { name: 'Deload', sets: [
          { setNumber: 1, pct: 50, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 2, pct: 50, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 3, pct: 50, reps: 10, restSec: 60,  useFor1rm: false },
        ]},
        { name: 'General', sets: [
          { setNumber: 1, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
          { setNumber: 2, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
          { setNumber: 3, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
        ]},
        { name: 'Hypertrophy 3-set', sets: [
          { setNumber: 1, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 2, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
          { setNumber: 3, pct: 65, reps: 10, restSec: 60,  useFor1rm: false },
        ]},
        { name: 'Strength 3-set', sets: [
          { setNumber: 1, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 2, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 3, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
        ]},
        { name: 'Strength 4-set', sets: [
          { setNumber: 1, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 2, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 3, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
          { setNumber: 4, pct: 80, reps: 5,  restSec: 120, useFor1rm: true },
        ]},
        { name: 'Peak 4-set', sets: [
          { setNumber: 1, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 2, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 3, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 4, pct: 90, reps: 3,  restSec: 180, useFor1rm: true },
        ]},
        { name: 'General 4-set', sets: [
          { setNumber: 1, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
          { setNumber: 2, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
          { setNumber: 3, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
          { setNumber: 4, pct: 60, reps: 12, restSec: 60,  useFor1rm: false },
        ]},
        { name: 'Powerbuilding', sets: [
          { setNumber: 1, pct: 80, reps: 6,  restSec: 120, useFor1rm: true },
          { setNumber: 2, pct: 80, reps: 6,  restSec: 120, useFor1rm: true },
          { setNumber: 3, pct: 80, reps: 6,  restSec: 120, useFor1rm: true },
          { setNumber: 4, pct: 80, reps: 6,  restSec: 120, useFor1rm: true },
        ]},
        { name: 'Hypertrophy Plus', sets: [
          { setNumber: 1, pct: 70, reps: 8,  restSec: 75,  useFor1rm: false },
          { setNumber: 2, pct: 70, reps: 8,  restSec: 75,  useFor1rm: false },
          { setNumber: 3, pct: 70, reps: 8,  restSec: 75,  useFor1rm: false },
          { setNumber: 4, pct: 70, reps: 8,  restSec: 75,  useFor1rm: false },
        ]},
        { name: 'Heavy Strength', sets: [
          { setNumber: 1, pct: 85, reps: 5,  restSec: 180, useFor1rm: true },
          { setNumber: 2, pct: 85, reps: 5,  restSec: 180, useFor1rm: true },
          { setNumber: 3, pct: 85, reps: 5,  restSec: 180, useFor1rm: true },
          { setNumber: 4, pct: 85, reps: 5,  restSec: 180, useFor1rm: true },
          { setNumber: 5, pct: 85, reps: 5,  restSec: 180, useFor1rm: true },
        ]},
        { name: 'Strength Plus', sets: [
          { setNumber: 1, pct: 87, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 2, pct: 87, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 3, pct: 87, reps: 3,  restSec: 180, useFor1rm: true },
          { setNumber: 4, pct: 87, reps: 3,  restSec: 180, useFor1rm: true },
        ]},
        { name: 'Max Strength', sets: [
          { setNumber: 1, pct: 92, reps: 3,  restSec: 240, useFor1rm: true },
          { setNumber: 2, pct: 92, reps: 3,  restSec: 240, useFor1rm: true },
          { setNumber: 3, pct: 92, reps: 3,  restSec: 240, useFor1rm: true },
        ]},
        { name: 'Testing', sets: [
          { setNumber: 1, pct: 55, reps: 5,  restSec: 90,  useFor1rm: false },
          { setNumber: 2, pct: 70, reps: 3,  restSec: 120, useFor1rm: false },
          { setNumber: 3, pct: 87, reps: 5,  restSec: 180, useFor1rm: true  },
        ]},
      ]

      // Generate IDs upfront so sets can reference them without extra queries.
      const styleIdMap: Record<string, string> = {}
      const styleRows = allStyleDefs.map(def => {
        const id = randomUUID()
        styleIdMap[def.name] = id
        return { id, userId: uid, name: def.name }
      })
      await this.db.insert(s.progressionStyles).values(styleRows)

      const setRows = allStyleDefs.flatMap(def =>
        def.sets.map(set => ({
          id: randomUUID(),
          styleId: styleIdMap[def.name],
          setNumber: set.setNumber, pct: set.pct, reps: set.reps,
          restSec: set.restSec, useFor1rm: set.useFor1rm,
        }))
      )
      await this.db.insert(s.styleSets).values(setRows)

      // Phase sets — wrapped in try-catch so a partially-applied migration doesn't crash login.
      try {
        const find = (name: string) => styleIdMap[name] ?? null

        const phaseSetId = randomUUID()
        await this.db.insert(s.phaseSets).values({ id: phaseSetId, userId: uid, name: 'Phase-Based Progression', isDefault: true })
        await this.db.insert(s.programPhases).values([
          { phaseSetId, position: 0, name: 'Accumulation',    durationCycles: 4, phaseType: 'normal',    primaryStyleId: find('Hypertrophy'), secondaryStyleId: find('Hypertrophy') },
          { phaseSetId, position: 1, name: 'Intensification', durationCycles: 3, phaseType: 'normal',    primaryStyleId: find('Strength'),    secondaryStyleId: find('Strength') },
          { phaseSetId, position: 2, name: 'Peak',            durationCycles: 2, phaseType: 'peak',      primaryStyleId: find('Peak'),        secondaryStyleId: null },
          { phaseSetId, position: 3, name: 'Testing',         durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),     secondaryStyleId: find('Testing') },
          { phaseSetId, position: 4, name: 'Deload',          durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),      secondaryStyleId: null },
          { phaseSetId, position: 5, name: 'Accessory',       durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),     secondaryStyleId: null },
        ])

        const builtInSets = [
          { name: 'Baselining', phases: [
            { position: 0, name: 'Accumulation',    durationCycles: 2, phaseType: 'normal',    primaryStyleId: find('Hypertrophy'),      secondaryStyleId: find('Hypertrophy') },
            { position: 1, name: 'Intensification', durationCycles: 2, phaseType: 'normal',    primaryStyleId: find('Strength'),         secondaryStyleId: find('Strength') },
            { position: 2, name: 'Peak',            durationCycles: 2, phaseType: 'peak',      primaryStyleId: find('Peak'),             secondaryStyleId: null },
            { position: 3, name: 'Testing',         durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),          secondaryStyleId: find('Testing') },
            { position: 4, name: 'Deload',          durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),           secondaryStyleId: null },
            { position: 5, name: 'Accessory',       durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),          secondaryStyleId: null },
          ]},
          { name: 'Linear Progression', phases: [
            { position: 0, name: 'Build',     durationCycles: 8, phaseType: 'normal',    primaryStyleId: find('Strength'),  secondaryStyleId: find('Strength') },
            { position: 1, name: 'Testing',   durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),   secondaryStyleId: find('Testing') },
            { position: 2, name: 'Deload',    durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),    secondaryStyleId: null },
            { position: 3, name: 'Accessory', durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),   secondaryStyleId: null },
          ]},
          { name: 'Hypertrophy Progression', phases: [
            { position: 0, name: 'Accumulation',    durationCycles: 4, phaseType: 'normal',    primaryStyleId: find('General 4-set'),    secondaryStyleId: find('General 4-set') },
            { position: 1, name: 'Intensification', durationCycles: 3, phaseType: 'normal',    primaryStyleId: find('Hypertrophy'),      secondaryStyleId: find('Hypertrophy') },
            { position: 2, name: 'Peak',            durationCycles: 2, phaseType: 'normal',    primaryStyleId: find('Hypertrophy Plus'), secondaryStyleId: find('Hypertrophy Plus') },
            { position: 3, name: 'Testing',         durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),          secondaryStyleId: find('Testing') },
            { position: 4, name: 'Deload',          durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),           secondaryStyleId: null },
            { position: 5, name: 'Accessory',       durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),          secondaryStyleId: null },
          ]},
          { name: 'S+H Progression', phases: [
            { position: 0, name: 'Accumulation',    durationCycles: 4, phaseType: 'normal',    primaryStyleId: find('Hypertrophy'),      secondaryStyleId: find('Hypertrophy') },
            { position: 1, name: 'Intensification', durationCycles: 3, phaseType: 'normal',    primaryStyleId: find('Hypertrophy Plus'), secondaryStyleId: find('Hypertrophy Plus') },
            { position: 2, name: 'Peak',            durationCycles: 2, phaseType: 'normal',    primaryStyleId: find('Strength 4-set'),  secondaryStyleId: find('Strength 4-set') },
            { position: 3, name: 'Testing',         durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),          secondaryStyleId: find('Testing') },
            { position: 4, name: 'Deload',          durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),           secondaryStyleId: null },
            { position: 5, name: 'Accessory',       durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),          secondaryStyleId: null },
          ]},
          { name: 'Powerbuilding Progression', phases: [
            { position: 0, name: 'Accumulation',    durationCycles: 4, phaseType: 'normal',    primaryStyleId: find('Powerbuilding'),    secondaryStyleId: find('Powerbuilding') },
            { position: 1, name: 'Intensification', durationCycles: 3, phaseType: 'normal',    primaryStyleId: find('Heavy Strength'),   secondaryStyleId: find('Heavy Strength') },
            { position: 2, name: 'Peak',            durationCycles: 2, phaseType: 'peak',      primaryStyleId: find('Peak'),             secondaryStyleId: null },
            { position: 3, name: 'Testing',         durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),          secondaryStyleId: find('Testing') },
            { position: 4, name: 'Deload',          durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),           secondaryStyleId: null },
            { position: 5, name: 'Accessory',       durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),          secondaryStyleId: null },
          ]},
          { name: 'Strength Progression', phases: [
            { position: 0, name: 'Accumulation',    durationCycles: 5, phaseType: 'normal',    primaryStyleId: find('Strength'),         secondaryStyleId: find('Strength') },
            { position: 1, name: 'Intensification', durationCycles: 3, phaseType: 'normal',    primaryStyleId: find('Strength Plus'),    secondaryStyleId: find('Strength Plus') },
            { position: 2, name: 'Peak',            durationCycles: 2, phaseType: 'peak',      primaryStyleId: find('Max Strength'),     secondaryStyleId: null },
            { position: 3, name: 'Testing',         durationCycles: 1, phaseType: 'testing',   primaryStyleId: find('Testing'),          secondaryStyleId: find('Testing') },
            { position: 4, name: 'Deload',          durationCycles: 1, phaseType: 'deload',    primaryStyleId: find('Deload'),           secondaryStyleId: null },
            { position: 5, name: 'Accessory',       durationCycles: 0, phaseType: 'accessory', primaryStyleId: find('General'),          secondaryStyleId: null },
          ]},
        ]

        for (const builtIn of builtInSets) {
          const setId = randomUUID()
          await this.db.insert(s.phaseSets).values({ id: setId, userId: uid, name: builtIn.name, isDefault: true })
          if (builtIn.phases.length > 0) {
            await this.db.insert(s.programPhases).values(builtIn.phases.map(p => ({ phaseSetId: setId, ...p })))
          }
        }
      } catch (err) {
        logWarn('[upsertUser] phase-set seeding skipped (migration pending?):', err)
      }
    }

    return returnedUser
  }

  async listUsers(limit = 100, offset = 0): Promise<User[]> {
    const rows = await this.db.select().from(s.users).orderBy(asc(s.users.createdAt)).limit(limit).offset(offset)
    return rows.map(r => this.rowToUser(r))
  }

  // #4141: the badge counts what waits for a decision. An inactive account with data was in and was
  // deactivated; only one with none is a sign-up. Same `usersWithData` split the console lists by.
  async countPendingApprovalUsers(): Promise<number> {
    return accountDeletion.countPendingApprovalUsers(this.db)
  }

  // RV-48: the result tells an activation from an id that matched nobody. #4990: it also ends any
  // sign-in from before, and if that fails the account stays off (`setAccountActive`).
  async activateUser(userId: string): Promise<boolean> {
    return authData.setAccountActive(this.db, userId, true)
  }

  // #4990: ends the account's sign-ins with the switch-off. If that fails the account is still
  // switched off, and the caller is told by `SignInsNotEndedError`.
  async deactivateUser(userId: string): Promise<boolean> {
    try {
      return await authData.setAccountActive(this.db, userId, false)
    } catch (cause) {
      if (!await authData.switchOffOnly(this.db, userId)) return false
      await social.leaveTeamWeeks(this.db, sql`m.user_id = ${userId}::uuid`).catch(() => {})
      throw new authData.SignInsNotEndedError(cause)
    }
  }

  async setUserAdmin(args: { actingAdminId: string; targetUserId: string; makeAdmin: boolean; ownerId: string | null }) {
    return adminGrants.setUserAdmin(this.db, args)
  }

  async getUserById(userId: string): Promise<User | null> {
    const [r] = await this.db.select().from(s.users).where(eq(s.users.id, userId)).limit(1)
    return r ? this.rowToUser(r) : null
  }

  async getUserByOAuthSub(oauthSub: string): Promise<User | null> {
    const linked = await this.getUserByProvider('google', oauthSub)
    if (linked) {
      return linked
    }
    const [row] = await this.db.select().from(s.users).where(eq(s.users.oauthSub, oauthSub)).limit(1)
    return row ? this.rowToUser(row) : null
  }

  async getUserByProvider(provider: AuthProvider, subject: string): Promise<User | null> {
    const row = await authData.getUserByProvider(this.db, provider, subject)
    return row ? this.rowToUser(row) : null
  }

  async getUserProviders(userId: string) { return authData.getUserProviders(this.db, userId) }
  async getLatestIdentityLinkedAt(userId: string) { return authData.getLatestIdentityLinkedAt(this.db, userId) }
  async linkIdentity(userId: string, provider: AuthProvider, subject: string, email?: string) {
    return authData.linkIdentity(this.db, userId, provider, subject, email)
  }
  async createProviderUser(provider: AuthProvider, subject: string, email: string, name?: string, opts: { activate?: boolean } = {}): Promise<User> {
    // #3830: whether the invite applies is the caller's call (it knows how far the provider vouches
    // for the address); absent, nothing is activated.
    const row = await authData.createProviderUser(this.db, provider, subject, email, name, opts.activate === true)
    return this.ensureUserDefaults(this.rowToUser(row))
  }
  async createAppleAuthAttempt(nonceHash: string, userId: string | null) { return authData.createAppleAuthAttempt(this.db, nonceHash, userId) }
  async getAppleAuthAttempt(id: string) { return authData.getAppleAuthAttempt(this.db, id) }
  async consumeAppleAuthAttempt(id: string) { return authData.consumeAppleAuthAttempt(this.db, id) }

  async getUserCredentials(userId: string): Promise<(User & { passwordHash?: string }) | null> {
    const [r] = await this.db.select().from(s.users).where(eq(s.users.id, userId)).limit(1)
    return r ? { ...this.rowToUser(r), passwordHash: r.passwordHash ?? undefined } : null
  }

  async deleteAccount(
    userId: string,
    opts: { onlyIfNoData?: boolean; guard?: accountDeletion.AdminWipeGuard; audit?: accountDeletion.AdminWipeAudit } = {},
  ): Promise<AccountDeletionResult> {
    return accountDeletion.deleteAccount(this.db, userId, opts)
  }

  /** #3369: an admin's reset — everything an account holds goes, the account and its sign-ins stay. */
  async resetAccountData(
    userId: string,
    opts: { guard: accountDeletion.AdminWipeGuard; audit: accountDeletion.AdminWipeAudit },
  ): Promise<AccountDeletionResult> {
    const result = await accountDeletion.resetAccountData(this.db, userId, opts)
    if (result.deleted) {
      // A new signup is seeded with the built-in progression styles, phase sets and a friend code by
      // `ensureUserDefaults`, which runs when the row is created. A reset is a fresh start, and the
      // person's next sign-in finds the existing row and seeds nothing, so seed here. It is
      // idempotent, and it is outside the reset's transaction on purpose: a failure must not undo a
      // reset that already happened. The caller is told, and a second reset seeds again.
      try {
        const user = await this.getUserById(userId)
        if (!user) throw new Error('reset account not found after commit')
        await this.ensureUserDefaults(user)
        result.defaultsSeeded = true
      } catch (err) {
        logError('[account reset] seeding the defaults failed', err)
        result.defaultsSeeded = false
      }
    }
    return result
  }

  /** issue 2695: which of these accounts hold data (the admin Users screen's Pending / Deactivated split). */
  async usersWithData(userIds: readonly string[]): Promise<Set<string>> {
    return accountDeletion.usersWithData(this.db, userIds)
  }

  // #2076 — native app refresh tokens. Only a hash is stored and no method returns one.
  async createNativeRefreshToken(input: nativeRefreshTokens.CreateNativeRefreshTokenInput) { return nativeRefreshTokens.createNativeRefreshToken(this.db, input) }
  async findNativeRefreshTokenByHash(tokenHash: import('@/lib/auth/refresh-token-hash').RefreshTokenHash) { return nativeRefreshTokens.findNativeRefreshTokenByHash(this.db, tokenHash) }
  async findNativeRefreshTokenById(userId: string, id: string) { return nativeRefreshTokens.findNativeRefreshTokenById(this.db, userId, id) }
  async rotateNativeRefreshToken(input: nativeRefreshTokens.RotateNativeRefreshTokenInput) { return nativeRefreshTokens.rotateNativeRefreshToken(this.db, input) }
  async regrantNativeRefreshToken(input: nativeRefreshTokens.RegrantNativeRefreshTokenInput) { return nativeRefreshTokens.regrantNativeRefreshToken(this.db, input) }
  async revokeNativeRefreshToken(userId: string, id: string, reason: nativeRefreshTokens.NativeRefreshTokenRevokedReason) { return nativeRefreshTokens.revokeNativeRefreshToken(this.db, userId, id, reason) }
  async revokeNativeRefreshTokenFamily(userId: string, familyId: string, reason: nativeRefreshTokens.NativeRefreshTokenRevokedReason) { return nativeRefreshTokens.revokeNativeRefreshTokenFamily(this.db, userId, familyId, reason) }
  async listActiveNativeRefreshTokens(userId: string) { return nativeRefreshTokens.listActiveNativeRefreshTokens(this.db, userId) }
  async listNativeDevices(userId: string) { return nativeRefreshTokens.listNativeDevices(this.db, userId) }

  // #5019 — assistant keys. Only a hash is stored and no method returns one.
  async createAssistantKey(input: assistantKeys.CreateAssistantKeyInput) { return assistantKeys.createAssistantKey(this.db, input) }
  async listAssistantKeys(userId: string) { return assistantKeys.listAssistantKeys(this.db, userId) }
  async revokeAssistantKey(userId: string, id: string) { return assistantKeys.revokeAssistantKey(this.db, userId, id) }
  async findLiveAssistantKeyByHash(keyHash: import('@/lib/auth/assistant-key-hash').AssistantKeyHash) { return assistantKeys.findLiveAssistantKeyByHash(this.db, keyHash) }
  async touchAssistantKeyLastUsed(userId: string, id: string) { return assistantKeys.touchAssistantKeyLastUsed(this.db, userId, id) }

  // #2858 — Oura Cloud OAuth tokens, stored encrypted.
  async getOuraCloudTokens(userId: string) { return ouraCloudTokens.getOuraCloudTokens(this.db, userId) }
  async saveOuraCloudTokens(userId: string, input: ouraCloudTokens.SaveOuraCloudTokensInput) { return ouraCloudTokens.saveOuraCloudTokens(this.db, userId, input) }
  async saveRefreshedOuraCloudTokens(userId: string, input: ouraCloudTokens.SaveOuraCloudTokensInput, unchangedSince: Date) { return ouraCloudTokens.saveRefreshedOuraCloudTokens(this.db, userId, input, unchangedSince) }
  async markOuraCloudReauthRequired(userId: string, unchangedSince: Date) { return ouraCloudTokens.markOuraCloudReauthRequired(this.db, userId, unchangedSince) }
  async touchOuraCloudWebhook(userId: string) { return ouraCloudTokens.touchOuraCloudWebhook(this.db, userId) }
  async touchOuraCloudData(userId: string) { return ouraCloudTokens.touchOuraCloudData(this.db, userId) }
  async deleteOuraCloudTokens(userId: string) { return ouraCloudTokens.deleteOuraCloudTokens(this.db, userId) }
  async getUserIdByOuraUserId(ouraUserId: string) { return ouraCloudTokens.getUserIdByOuraUserId(this.db, ouraUserId) }
  async getOuraCloudSwitchDay(userId: string) { return ouraCloudTokens.getOuraCloudSwitchDay(this.db, userId) }
  async listOuraCloudConnectedUserIds() { return ouraCloudTokens.listOuraCloudConnectedUserIds(this.db) }

  async getUserByEmail(email: string): Promise<(User & { passwordHash?: string }) | null> {
    // lower(), not eq: it matches a row stored before LA-61's backfill (or one a collision kept it
    // from normalising) as well as a normalised one. It can only gain matches, never lose one.
    const [r] = await this.db.select().from(s.users).where(eq(sql`lower(${s.users.email})`, normalizeEmail(email))).limit(1)
    if (!r) return null
    return { ...this.rowToUser(r), passwordHash: r.passwordHash ?? undefined }
  }

  async updateUserProfile(userId: string, profile: Partial<Pick<User, 'displayName' | 'heightCm' | 'dateOfBirth' | 'weightGoalKg' | 'timezone' | 'sex' | 'activityLevel' | 'fitnessGoal'>>): Promise<User> {
    // BF-78. EVERY column is presence-guarded. Four of them used to be written unconditionally as
    // `?? null`, which made this a PUT wearing a PATCH's name: any body that omitted display name,
    // height, date of birth or weight goal erased them. One caller already sent a one-field body
    // (accepting an activity-level recommendation), so a single tap would have taken height with
    // it — and height feeds the BMR fallback, so the damage would have reached the calorie model
    // rather than stopping at the profile screen.
    const set: Record<string, unknown> = {}
    for (const key of ['displayName', 'heightCm', 'dateOfBirth', 'sex', 'activityLevel', 'fitnessGoal'] as const) {
      if (key in profile) set[key] = profile[key] ?? null
    }
    // LB-42. `weightGoalKg` writes `target_weight_kg` — the column the Health page renders and the
    // Goals accordion edits. Two editors filling two columns is what let the goal the user saw and
    // the goal the AI was told diverge with nothing reconciling them. Presence-guarded like the
    // rest (BF-78), so an omitted field still leaves the value alone.
    if ('weightGoalKg' in profile) set.targetWeightKg = profile.weightGoalKg ?? null
    // Timezone is the one field a null must NOT clear: it keys every day window in the app, and a
    // user with no timezone has no "today". Absent and null both leave it alone.
    if (profile.timezone) set.timezone = profile.timezone

    // A PATCH naming no known field is a no-op, not an empty UPDATE — Drizzle rejects `.set({})`.
    if (Object.keys(set).length === 0) {
      const [current] = await this.db.select().from(s.users).where(eq(s.users.id, userId)).limit(1)
      return this.rowToUser(current)
    }

    const [r] = await this.db.update(s.users)
      .set(set)
      .where(eq(s.users.id, userId))
      .returning()
    // #3793 ⑥: the switch day is dated in the user's timezone.
    if (set.timezone) ouraCloudTokens.dropOuraCloudSwitchDay(userId)
    return this.rowToUser(r)
  }

  async touchLastGoalReviewAt(userId: string): Promise<void> {
    await this.db.update(s.users).set({ lastGoalReviewAt: new Date() }).where(eq(s.users.id, userId))
  }

  async updateUserAvatar(userId: string, avatar: string): Promise<User> {
    const [r] = await this.db.update(s.users)
      .set({ avatar })
      .where(eq(s.users.id, userId))
      .returning()
    return this.rowToUser(r)
  }

  /**
   * #3673 item 5: a new password ends every other sign-in of the account, in one transaction with
   * the write, so a password someone else learned stops working everywhere it was used:
   * - every native sign-in is revoked (`revokeEveryNativeSignIn`, reason `password_change`);
   * - every web session signed in up to now is refused from here on (`endSignInsBefore`,
   *   `users.sign_ins_valid_from`, #3829's column, written from the database clock). Not
   *   `sessions_valid_from`: that is the data epoch, and moving it would make every device wipe its
   *   store and read everything again.
   * The route then gives the caller's own browser a fresh cookie, stamped by `signInStampFor` after
   * this commits, so at or after the cut-off. Families are locked before the user row, the order
   * `linkOAuthAccount` uses against a rotation. Throws unless exactly one row was set.
   */
  async updateUserPassword(userId: string, passwordHash: string): Promise<void> {
    await this.db.transaction(async x => {
      await nativeRefreshTokens.lockEveryNativeFamily(x, userId)
      const rows = await x.update(s.users).set({ passwordHash }).where(eq(s.users.id, userId)).returning({ id: s.users.id })
      if (rows.length !== 1) throw new Error('password was not updated')
      await nativeRefreshTokens.revokeEveryNativeSignIn(x, userId)
      await authData.endSignInsBefore(x, userId)
      await assistantKeys.revokeEveryAssistantKey(x, userId) // #5019
    })
  }

  /**
   * #3854 item 1: a web sign-out ends every sign-in of the account made up to now
   * (`endSignInsBefore`), so a session cookie a late response sets again after the sign-out cleared
   * it is refused, whatever its timing.
   *
   * #3949 review S3: serialised against a native refresh in flight. Every native family of the
   * account is locked first (`lockEveryNativeFamily`, the locks `rotateNativeRefreshToken` and
   * `regrantNativeRefreshToken` take before they read the cut-off), then the cut-off is written from
   * the database clock. A rotation that holds its family's lock first commits before this writes, so
   * its successor's `created_at` (and the access token stamped from it) is below the cut-off and is
   * ended by it; one that comes second waits, then reads the committed cut-off and is refused.
   * Families before the user row, the order `updateUserPassword` and `linkOAuthAccount` use.
   */
  async endSignInsBefore(userId: string): Promise<void> {
    await this.db.transaction(async x => {
      await nativeRefreshTokens.lockEveryNativeFamily(x, userId)
      await authData.endSignInsBefore(x, userId)
    })
  }

  /** #3949 review N1: the database-clock `signedInAt` for a new web sign-in (`signInStampFor`). */
  async signInStampFor(userId: string): Promise<number> {
    return authData.signInStampFor(this.db, userId)
  }

  async getTimingBaselineDate(userId: string): Promise<string | null> {
    const [r] = await this.db.select({ timingBaselineDate: s.users.timingBaselineDate }).from(s.users).where(eq(s.users.id, userId)).limit(1)
    return r?.timingBaselineDate ?? null
  }

  async setTimingBaselineDate(userId: string, date: string | null): Promise<void> {
    await this.db.update(s.users).set({ timingBaselineDate: date }).where(eq(s.users.id, userId))
  }

  /**
   * Link a Google identity onto an account found by its address (`lib/auth/sign-in.ts`).
   *
   * The password is cleared when the account has no other sign-in method: registration never proved
   * the registrant owned the address (RV-192), Google just did. #3797: whoever signed in with that
   * password is signed out in the same transaction, so a sign-in the address's owner never made
   * cannot outlive the link. Every native sign-in is revoked (`revokeEveryNativeSignIn`). Web
   * sessions are stateless cookies: `users.sign_ins_valid_from` is set to now (#3829), so a cookie
   * signed in before the link is refused; the request making this link is the one that gets the next
   * cookie, and a first password then needs a sign-in no older than this link
   * (`app/api/user/password/route.ts`). When the password is kept (another method was linked
   * already), nobody is signed out.
   *
   * `activate` (#3797 item 3): the address is invited and Google verified it, so the account is
   * activated, as a new Google account for an invited address is. It never deactivates.
   */
  async linkOAuthAccount(userId: string, oauthSub: string, opts: { activate?: boolean } = {}): Promise<boolean> {
    const linked = await this.db.transaction(async x => {
      // Families before the user row: see `lockEveryNativeFamily`.
      await nativeRefreshTokens.lockEveryNativeFamily(x, userId)
      const [before] = await x.select({ passwordHash: s.users.passwordHash }).from(s.users)
        .where(and(eq(s.users.id, userId), isNull(s.users.oauthSub))).for('update')
      if (!before) {
        return false
      }
      const rows = await x.update(s.users).set({
        oauthSub,
        passwordHash: sql`CASE WHEN EXISTS (SELECT 1 FROM auth_identities WHERE user_id = ${s.users.id}) THEN ${s.users.passwordHash} ELSE NULL END`,
      })
        .where(and(eq(s.users.id, userId), isNull(s.users.oauthSub)))
        .returning({ id: s.users.id, email: s.users.email, passwordHash: s.users.passwordHash })
      if (rows.length !== 1) {
        return false
      }
      // #5038: the invite is read again under the row's lock; the switch also ends every sign-in.
      const switchedOn = !!opts.activate && await authData.switchOnByInvite(x, userId)
      if (!switchedOn && before.passwordHash !== null && rows[0].passwordHash === null) {
        await nativeRefreshTokens.revokeEveryNativeSignIn(x, userId)
        // #3829: and its web sessions, which are stateless cookies: refused from here on by their
        // `signedInAt`. The sign-in making this link is stamped after it and keeps its session.
        await authData.endSignInsBefore(x, userId)
        await assistantKeys.revokeEveryAssistantKey(x, userId) // #5019
      }
      const linked = await x.insert(s.authIdentities)
        .values({ userId, provider: 'google', subject: oauthSub, email: rows[0].email })
        .returning({ userId: s.authIdentities.userId })
      if (linked.length !== 1) throw new Error('Google identity was not linked')
      return true
    })
    if (linked) await this.giveMissingFriendCode(userId)
    return linked
  }


  // An invite is not proof that the registrant owns that inbox (RV-192). This defaulted to
  // `isInvited(email)`, so anyone who knew an invited address got an ACTIVE account for it, and the
  // real invitee's later Google sign-in linked onto the row. Google's own sign-in still honours the
  // invite — see upsertUser — because there the address is verified by Google. Here nothing
  // verifies it, so a password account starts inactive and the owner activates it.
  async createEmailUser(email: string, passwordHash: string, name?: string, isActive?: boolean): Promise<User> {
    const [r] = await this.db.insert(s.users)
      .values({ email: normalizeEmail(email), passwordHash, name: name ?? null, isActive: isActive ?? false })
      .returning()
    const user = this.rowToUser(r)
    user.friendCode = await this.giveMissingFriendCode(r.id)
    return user
  }

  // ── Invites ───────────────────────────────────────────────────────────────
  async listInvites(): Promise<string[]> {
    const rows = await this.db.select().from(invitedEmails).orderBy(asc(invitedEmails.createdAt))
    return rows.map(r => r.email)
  }

  async addInvite(email: string): Promise<void> {
    await this.db.insert(invitedEmails).values({ email: normalizeEmail(email) }).onConflictDoNothing()
  }

  async removeInvite(email: string): Promise<void> {
    await this.db.delete(invitedEmails).where(eq(sql`lower(${invitedEmails.email})`, normalizeEmail(email)))
  }

  async isInvited(email: string): Promise<boolean> {
    const [r] = await this.db.select().from(invitedEmails).where(eq(sql`lower(${invitedEmails.email})`, normalizeEmail(email))).limit(1)
    return !!r
  }

  // ── Programs ──────────────────────────────────────────────────────────────
  async getActiveProgram(userId: string): Promise<Program | null> { return prog.getActiveProgram(this.db, userId) }
  async listPrograms(userId: string): Promise<Program[]> { return prog.listPrograms(this.db, userId) }
  async saveProgram(userId: string, program: Program, opts?: { voidPrescriptions?: boolean; editedFrom?: string }): Promise<Program> { return prog.saveProgram(this.db, userId, program, opts) }
  async deleteProgram(userId: string, programId: string): Promise<void> { return prog.deleteProgram(this.db, userId, programId) }
  async restoreProgram(userId: string, programId: string): Promise<Program> { return prog.restoreProgram(this.db, userId, programId) }
  async removeSessionExercise(userId: string, sessionExerciseId: string): Promise<boolean> { return prog.removeSessionExercise(this.db, userId, sessionExerciseId) }

  // ── Block Periodization ───────────────────────────────────────────────────
  async listProgramPhases(userId: string, programId: string): Promise<ProgramPhase[]> { return prog.listProgramPhases(this.db, userId, programId) }
  async getProgramPhaseState(userId: string, programId: string): Promise<{ phases: ProgramPhase[]; sessionCounts: Map<string, number> }> { return prog.getProgramPhaseState(this.db, userId, programId) }
  async listPhaseSets(userId: string): Promise<PhaseSetWithPhases[]> { return prog.listPhaseSets(this.db, userId) }
  async createPhaseSet(userId: string, name: string, phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[]): Promise<PhaseSetWithPhases> { return prog.createPhaseSet(this.db, userId, name, phases) }

  async createOwnedPhaseSetClone(userId: string, templateBaseName: string, programName: string, phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[]): Promise<PhaseSetWithPhases> { return prog.createOwnedPhaseSetClone(this.db, userId, templateBaseName, programName, phases) }
  async linkPhaseSetOwnership(phaseSetId: string, programId: string, userId: string): Promise<void> { return prog.linkPhaseSetOwnership(this.db, phaseSetId, programId, userId) }
  async updatePhaseSet(phaseSetId: string, userId: string, name: string, phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[]): Promise<PhaseSetWithPhases> { return prog.updatePhaseSet(this.db, phaseSetId, userId, name, phases) }
  async deletePhaseSet(phaseSetId: string, userId: string): Promise<void> { return prog.deletePhaseSet(this.db, phaseSetId, userId) }
  async updateProgramPhaseSettings(programId: string, userId: string, settings: { phaseMode?: 'manual' | 'automatic' | 'ai_dynamic'; startedAt?: string | null; sessionsPerCycle?: number | null; phaseSetId?: string | null }): Promise<void> { return prog.updateProgramPhaseSettings(this.db, programId, userId, settings) }
  async countSessionsSinceStart(userId: string, programId: string): Promise<number> { return prog.countSessionsSinceStart(this.db, userId, programId) }
  async countAllSessionsSinceStart(userId: string, programId: string, opts?: { includeDeleted?: boolean; before?: Date }): Promise<Map<string, number>> { return prog.countAllSessionsSinceStart(this.db, userId, programId, opts) }
  async listCountedWorkouts(userId: string, programId: string, opts?: { before?: Date }): Promise<{ sessionId: string; startedAt: Date }[]> { return prog.listCountedWorkouts(this.db, userId, programId, opts) }
  async getProgramForLateLog(userId: string, programId: string) { return prog.getProgramForLateLog(this.db, userId, programId) }
  async autoRecalibrateCycleAnchor(userId: string, programId: string): Promise<void> { return prog.autoRecalibrateCycleAnchor(this.db, userId, programId) }
  async getCycleAnchor(userId: string, programId: string) { return prog.getCycleAnchor(this.db, userId, programId) }
  async startNewBlock(userId: string, programId: string, seenAnchor: string | null, at: Date) { return prog.startNewBlock(this.db, userId, programId, seenAnchor, at) }
  async getActiveProgramWithPhases(userId: string) { return prog.getActiveProgramWithPhases(this.db, userId) }
  async confirmEarlyDeload(userId: string, programId: string, today: string, timezone = DEFAULT_TZ): Promise<void> { return prog.confirmEarlyDeload(this.db, userId, programId, today, timezone) }

  // ── Progression Styles ────────────────────────────────────────────────────
  async listProgressionStyles(userId: string): Promise<ProgressionStyle[]> { return prog.listProgressionStyles(this.db, userId) }
  async programSessionIdOwned(userId: string, id: string): Promise<boolean> { return prog.programSessionIdOwned(this.db, userId, id) }
  async getProgramSessionContext(userId: string, id: string, workoutSessionId?: string) { return prog.getProgramSessionContext(this.db, userId, id, workoutSessionId) }
  async phaseSetIdOwned(userId: string, id: string | null | undefined): Promise<boolean> { return prog.phaseSetIdOwned(this.db, userId, id) }
  async progressionStyleIdsOwned(userId: string, ids: (string | null | undefined)[]): Promise<boolean> { return prog.progressionStyleIdsOwned(this.db, userId, ids) }
  async saveProgressionStyle(userId: string, style: ProgressionStyle): Promise<ProgressionStyle> { return prog.saveProgressionStyle(this.db, userId, style) }
  async deleteProgressionStyle(userId: string, styleId: string): Promise<void> { return prog.deleteProgressionStyle(this.db, userId, styleId) }

  // ── Logging ───────────────────────────────────────────────────────────────
  async createWorkoutSession(
    userId: string, programSessionId: string | undefined, sessionName: string, startedAt: Date,
    phaseId?: string, phaseType?: ProgramPhaseType, isEarlyDeload = false,
    // #3888: the same two fields `ensureWorkoutSession` stores, so a session started without a
    // client id still records the lifter's Deload/Full choice.
    intensityMode?: 'full' | 'deload' | null, wasOverride = false,
  ): Promise<WorkoutSession> {
    const [r] = await this.db.insert(s.workoutSessions)
      .values({ userId, programSessionId: programSessionId ?? null, sessionName, startedAt, phaseId: phaseId ?? null, phaseType: phaseType ?? null, isEarlyDeload, intensityMode: intensityMode ?? null, wasOverride })
      .returning()
    if (!r) throw new Error('createWorkoutSession: insert returned no row')
    return {
      id: r.id, userId: r.userId, sessionId: r.programSessionId ?? undefined,
      sessionName: r.sessionName, startedAt: r.startedAt,
      phaseId: r.phaseId ?? undefined, phaseType: (r.phaseType as ProgramPhaseType | null) ?? undefined,
      isEarlyDeload: r.isEarlyDeload,
      wasOverride: r.wasOverride,
      intensityMode: (r.intensityMode as 'full' | 'deload' | null) ?? null,
      sessionRpe: r.sessionRpe ?? null,
      exercises: [],
    }
  }

  async ensureWorkoutSession(
    userId: string, workoutSessionId: string, programSessionId: string | undefined,
    sessionName: string, startedAt: Date,
    phaseId?: string, phaseType?: ProgramPhaseType, isEarlyDeload = false,
    intensityMode?: 'full' | 'deload' | null, wasOverride = false,
  ): Promise<EnsuredWorkoutSession> {
    const inserted = await this.db.insert(s.workoutSessions)
      .values({ id: workoutSessionId, userId, programSessionId: programSessionId ?? null, sessionName, startedAt, phaseId: phaseId ?? null, phaseType: phaseType ?? null, isEarlyDeload, wasOverride, intensityMode: intensityMode ?? null })
      .onConflictDoNothing()
      .returning({ id: s.workoutSessions.id, phaseId: s.workoutSessions.phaseId, phaseType: s.workoutSessions.phaseType, isEarlyDeload: s.workoutSessions.isEarlyDeload })
    if (inserted.length > 0) {
      const r = inserted[0]
      return { id: r.id, wasInserted: true, phaseId: r.phaseId ?? undefined, phaseType: (r.phaseType as ProgramPhaseType | null) ?? undefined, isEarlyDeload: r.isEarlyDeload }
    }
    // Row already existed (re-sync or a later exercise in the same session) — return its
    // already-stamped phase context instead of the (possibly different) values just computed,
    // so every exercise in a session is scored against the same phase the session was created in.
    // Scoped to user_id: a sessionId belonging to another user must never be silently adopted
    // (the caller would go on to log exercise/set rows into someone else's session).
    const [existing] = await this.db
      .select({ phaseId: s.workoutSessions.phaseId, phaseType: s.workoutSessions.phaseType, isEarlyDeload: s.workoutSessions.isEarlyDeload })
      .from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.id, workoutSessionId), eq(s.workoutSessions.userId, userId), isNull(s.workoutSessions.deletedAt)))
    if (!existing) {
      // Q-462: typed, so the route can answer 404 instead of 500. The block itself is correct and
      // unchanged — nothing is written — but a permanent, correctly-refused condition was reported
      // as a transient server error and logged with a full stack trace as though the server faulted.
      //
      // 404 rather than 403, for the same reason `meal-plans/[id]` gives: a session owned by someone
      // else must not be distinguishable from one that does not exist, or the route becomes a
      // membership oracle for other users' session ids. The id stays in the message for the log; the
      // client sees only "Workout session not found".
      throw new NotFoundError('Workout session')
    }
    return {
      id: workoutSessionId, wasInserted: false,
      phaseId: existing.phaseId ?? undefined,
      phaseType: (existing.phaseType as ProgramPhaseType | null) ?? undefined,
      isEarlyDeload: existing.isEarlyDeload ?? false,
    }
  }

  /**
   * Q-473 — returns whether this call is the one that stamped `completed_at`.
   *
   * The `isNull(completedAt)` guard already made exactly one concurrent request the winner; the
   * affected-row count that says *which* one was thrown away. `completeWorkoutFromPayload` was
   * therefore deciding idempotence from a read taken before the write, so four simultaneous
   * completions of one session each believed they were first and `sessions_in_phase` advanced up
   * to three times off a single workout.
   *
   * Note this is the opposite reading of zero rows from `setSessionRpe` above: there it means "no
   * such session for this user" and is an error; here the guard makes it mean "someone else got
   * there first", which is the normal idempotent path.
   */
  async completeWorkoutSession(workoutSessionId: string, userId: string, completedAt: Date, pausedSec?: number, planPhase?: PeriodizationPhase): Promise<boolean> {
    // #5206: decided and written in one transaction holding the workout row (`finishWorkoutSessionRow`),
    // so a set upload or an exercise delete of this workout waits for it, or it waits for them.
    const stamped = await finishWorkoutSessionRow(userId, workoutSessionId, completedAt, pausedSec, planPhase)
    // #3850: completing is what gives the session its heart-rate window, so a past day it falls on
    // (a workout finished offline and synced later) recomputes its zone minutes.
    if (stamped) {
      dropSessionHrr(userId)   // #4338: completing a session is what gives it a recovery to derive
      await this.dropZoneMinutesForWorkoutSessions(userId, [workoutSessionId])
    }
    return stamped
  }

  /**
   * Q-460 — returns whether a row was actually updated.
   *
   * The UPDATE is user-scoped, which is correct and is why a cross-account call changes nothing.
   * What was missing is that **both callers treated "matched nothing" as success**: the route
   * answered `200 {"success":true}` for a fabricated session id, and `pushMutations` counted the
   * mutation processed and removed it from the outbox. Local kept the RPE, the server never got it,
   * and nothing retried.
   *
   * Zero rows here is an error, not idempotence. Contrast `setWorkoutSessionWarmupEnd` below, which
   * carries `isNull(warmupEndedAt)` — zero rows there means "already set" and must stay silent. The
   * question to ask of any user-scoped UPDATE is which of the two it is; do not copy this shape
   * without answering it.
   */
  async setSessionRpe(userId: string, workoutSessionId: string, rpe: number): Promise<boolean> {
    const rows = await this.db.update(s.workoutSessions)
      .set({ sessionRpe: rpe, updatedAt: new Date() })
      .where(and(eq(s.workoutSessions.id, workoutSessionId), eq(s.workoutSessions.userId, userId)))
      .returning({ id: s.workoutSessions.id })
    return rows.length > 0
  }

  async setWorkoutSessionWarmupEnd(userId: string, workoutSessionId: string, warmupEndedAt: Date): Promise<void> {
    await this.db.update(s.workoutSessions)
      .set({ warmupEndedAt })
      .where(and(
        eq(s.workoutSessions.id, workoutSessionId),
        eq(s.workoutSessions.userId, userId),
        isNull(s.workoutSessions.warmupEndedAt),
      ))
  }

  async skipSupersededExerciseLogPush(
    userId: string,
    exerciseLogId: string,
    stamp: EditStamp,
  ): Promise<{ workoutSessionId: string; estimated1rm: number; target80: number } | null> {
    if (stamp.kind !== 'client') return null
    return this.db.transaction(async tx => {
      const locked = await lockOwnedExerciseLogStamp(tx, userId, exerciseLogId)
      if (!locked || !isSupersededEdit(locked.clientEditedAt, stamp)) return null
      await touchExerciseLogTree(tx, userId, exerciseLogId)
      const [row] = await tx.select({
        workoutSessionId: s.exerciseLogs.workoutSessionId,
        estimated1rm: s.exerciseLogs.estimated1rm,
        target80: s.exerciseLogs.target80,
      }).from(s.exerciseLogs).where(eq(s.exerciseLogs.id, exerciseLogId))
      return { workoutSessionId: row.workoutSessionId, estimated1rm: row.estimated1rm ?? 0, target80: row.target80 ?? 0 }
    })
  }

  async logExerciseAndSets(
    userId: string,
    log: Omit<ExerciseLog, 'id' | 'sets'> & { exerciseLogId?: string },
    sets: (Omit<SetLog, 'id' | 'exerciseLogId'> & { id?: string })[],
    stamp: EditStamp = { kind: 'server' },
  ): Promise<{ exerciseLog: ExerciseLog; setLogs: SetLog[]; superseded?: true; inserted?: boolean; deleted?: true }> {
    const written = await this.db.transaction(async tx => {
      // #5124 and #5206: the account row, then the workout row, before the first row (docs/lift-write-lock-order.md).
      const sessionOwned = await lockAccountThenWorkout(tx as never, userId, log.workoutSessionId)
      // Resolve exercise_id from library (best-effort; NULL for custom exercises)
      const [libRow] = await tx.select({ id: s.exerciseLibrary.id })
        .from(s.exerciseLibrary)
        .where(eq(s.exerciseLibrary.name, log.exerciseName))
        .limit(1)

      const clientExerciseLogId = log.exerciseLogId ?? crypto.randomUUID()
      // Replay detection AND ownership: an existing exercise_log id must belong to a
      // workout_session owned by this user. A colliding id under someone else's session
      // would otherwise be overwritten (and reassigned into this user's session) by the
      // bare-id upsert below — a cross-user row theft. exercise_logs has no user_id, so
      // ownership is via the workout_sessions join (the assertOwnership pattern).
      //
      // The same statement also proves the session this log is filed under is the caller's (#4666),
      // so a log aimed at another account's session, or at none, writes no log, no sets and no totals
      // and answers as not found. It reads without a lock, so the lock rules further down stand, and it
      // also covers a replay that would re-file the caller's own log under another account's session
      // through the upsert's `workout_session_id` update. A deleted session counts as not owned (#4671), so the
      // data layer refuses it on its own. One statement, as the replay read alone was.
      const probeRes = await tx.execute(sql`SELECT
          (SELECT ws.user_id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id WHERE el.id = ${clientExerciseLogId} LIMIT 1) AS owner_id,
          EXISTS (SELECT 1 FROM exercise_logs WHERE id = ${clientExerciseLogId}) AS existed`)
      const probe = (probeRes.rows as { owner_id: string | null; existed: boolean }[])[0]
      const existing = probe.existed ? { ownerId: probe.owner_id } : undefined
      if (existing && existing.ownerId !== userId) {
        throw new NotFoundError('Exercise log')
      }
      if (!sessionOwned) throw new NotFoundError('Workout session')
      const seenBefore = !!existing

      // Issue 2721: a push stamped older than the row's last decided edit is a stale copy — a phone
      // that edited offline before a server-side fix. Skip the write, and touch the row and its sets
      // so `updated_at` moves: the phone's pull cursor may already be past the fix (its local row was
      // pending and refused it), and without the touch the newer copy would never come back down.
      // Locked so a fix landing between this read and the upsert cannot be overwritten either.
      if (seenBefore && stamp.kind === 'client') {
        const locked = await lockOwnedExerciseLogStamp(tx, userId, clientExerciseLogId)
        if (!locked) throw new NotFoundError('Exercise log')
        if (isSupersededEdit(locked.clientEditedAt, stamp)) {
          await touchExerciseLogTree(tx, userId, clientExerciseLogId)
          return { exerciseLog: { ...log, id: clientExerciseLogId, sets: [] }, setLogs: [], superseded: true as const }
        }
      }
      const clientEditedAt = stamp.kind === 'client' ? stamp.at : stamp.kind === 'server' ? new Date() : null

      // Same guard for client-supplied set ids: reject any that already exist under
      // another user's exercise log.
      const clientSetIds = sets.map(st => st.id).filter((v): v is string => !!v)
      if (clientSetIds.length > 0) {
        const foreign = await tx.select({ id: s.setLogs.id })
          .from(s.setLogs)
          .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.id, s.setLogs.exerciseLogId))
          .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
          .where(and(inArray(s.setLogs.id, clientSetIds), ne(s.workoutSessions.userId, userId)))
          .limit(1)
        if (foreign.length > 0) throw new NotFoundError('Set log')
      }

      const [r] = await tx.insert(s.exerciseLogs)
        .values({
          id: clientExerciseLogId,
          workoutSessionId: log.workoutSessionId,
          exerciseName: log.exerciseName,
          exerciseId: libRow?.id ?? null,
          styleId: log.styleId ?? null,
          styleName: log.styleName ?? null,
          estimated1rm: log.estimated1rm ?? null,
          target80: log.target80 ?? null,
          volume: log.volume ?? null,
          avgReps: log.avgReps ?? null,
          timeToComplete: log.timeToComplete ?? null,
          muscleGroups: log.muscleGroups,
          loggedAt: log.loggedAt,
          interExerciseRestSec: log.interExerciseRestSec ?? null,
          prepTimeSec: log.prepTimeSec ?? null,
          exerciseDeloaded: log.exerciseDeloaded ?? false,
          effortVsPlan: log.effortVsPlan ?? null,
          effortSource: log.effortSource ?? null,
          clientEditedAt,
        })
        .onConflictDoUpdate({
          target: s.exerciseLogs.id,
          set: {
            clientEditedAt: sql`EXCLUDED.client_edited_at`,
            workoutSessionId: sql`EXCLUDED.workout_session_id`,
            exerciseName: sql`EXCLUDED.exercise_name`,
            exerciseId: sql`EXCLUDED.exercise_id`,
            styleId: sql`EXCLUDED.style_id`,
            styleName: sql`EXCLUDED.style_name`,
            estimated1rm: sql`EXCLUDED.estimated_1rm`,
            target80: sql`EXCLUDED.target_80`,
            volume: sql`EXCLUDED.volume`,
            avgReps: sql`EXCLUDED.avg_reps`,
            timeToComplete: sql`EXCLUDED.time_to_complete`,
            muscleGroups: sql`EXCLUDED.muscle_groups`,
            loggedAt: sql`EXCLUDED.logged_at`,
            interExerciseRestSec: sql`EXCLUDED.inter_exercise_rest_sec`,
            prepTimeSec: sql`EXCLUDED.prep_time_sec`,
            exerciseDeloaded: sql`EXCLUDED.exercise_deloaded`,
            // #3745: a replay without an answer (an older build, or a re-push from a store that
            // never held one) keeps the stored pair; one with an answer replaces it, both halves
            // together so a value never sits beside another answer's source.
            effortVsPlan: sql`CASE WHEN EXCLUDED.effort_vs_plan IS NULL THEN ${s.exerciseLogs.effortVsPlan} ELSE EXCLUDED.effort_vs_plan END`,
            effortSource: sql`CASE WHEN EXCLUDED.effort_vs_plan IS NULL THEN ${s.exerciseLogs.effortSource} ELSE EXCLUDED.effort_source END`,
          },
          // #4601: the owner is in the write itself. The ownership read above and this upsert are
          // separate statements; the row it updates must sit under a workout session of this user.
          setWhere: sql`EXISTS (SELECT 1 FROM workout_sessions ws WHERE ws.id = exercise_logs.workout_session_id AND ws.user_id = ${userId})`,
        })
        // #4586: `xmax = 0` is true only for a row this statement inserted. A write that waited on a copy
        // of the same log running at the same instant takes the update branch and reads false, so the
        // totals below are added once however many copies race (the read above cannot tell: both run
        // before either commits).
        .returning({ ...getTableColumns(s.exerciseLogs), wasInserted: sql<boolean>`(xmax = 0)` })
      if (!r) throw new NotFoundError('Exercise log')
      const exerciseLogId = r.id
      const isReplay = !r.wasInserted
      const exerciseLog: ExerciseLog = { ...log, id: exerciseLogId, sets: [] }
      // #3896: a log this write created, not a re-push of one already stored. Only a new log may
      // consume a lift's one-shot, so a retry after a newer one-shot was set cannot take it.
      if (sets.length === 0) return { exerciseLog, setLogs: [], inserted: !isReplay, ...(r.deletedAt != null ? { deleted: true as const } : {}) }
      // #4188 review: a replay under an exercise log the person deleted writes no sets, revives none and
      // counts none. The log's own upsert above never clears its `deleted_at`, so its sets stay with it.
      // #4316: `deleted` tells the caller this log is a tombstone, so it mints no personal record.
      if (r.deletedAt != null) return { exerciseLog, setLogs: [], inserted: false, deleted: true as const }
      // Collapsed once and reused: `.returning()` is zipped against this array by index below, and
      // `total_sets` is counted from it — collapsing inline would misalign the first and inflate
      // the second whenever a payload repeats a set id.
      //
      // #4168: a set sent without an id (a caller with no `setLogIds`) takes the id of the live set
      // this log already holds at that number, so a re-upload updates it instead of inserting a second
      // row at `(exercise_log_id, set_number)`.
      //
      // #4188 item 3: two first uploads of one log with no ids run at once. The second waited on the
      // exercise log's primary key above, so it read `existing` before the first committed; the live
      // sets it sees now are the first's. Reading them also for a "new" log turns it into a replay, so
      // it updates those rows instead of inserting a second one at each number (the unique key's 500).
      const liveIdAtNumber = new Map<number, string>()
      let replayed = isReplay
      if (sets.some(set => !set.id)) {
        const live = await tx.select({ id: s.setLogs.id, setNumber: s.setLogs.setNumber })
          .from(s.setLogs)
          .where(and(eq(s.setLogs.exerciseLogId, exerciseLogId), isNull(s.setLogs.deletedAt)))
        for (const row of live) liveIdAtNumber.set(row.setNumber, row.id)
        if (live.length > 0) replayed = true
      }
      const deduped = collapseOnConflict(
        sets.map(set => ({ ...set, id: set.id ?? liveIdAtNumber.get(set.setNumber) ?? crypto.randomUUID() })),
        set => set.id,
      )
      // #4168: make room for the numbers this upload uses, in ONE statement, so the upsert below never
      // meets `(exercise_log_id, set_number)`. A row of this log that the upload moves to another number
      // (a set dropped from the middle shifts the ones after it; a reorder swaps two) is parked above
      // every number in play. A row the upload no longer names that holds a number it needs is parked
      // too, and tombstoned (never a hard delete: a device that has not pulled yet would not see it,
      // SYNC-3) with its answers cleared as the edit path does. Rows with no clash are left alone.
      // #4188 item 1: a set this upload names that is tombstoned comes back (the phone says it exists),
      // so the upsert below clears `deleted_at`.
      // The counter moves by the change in this log's live sets, read before and after the writes. The
      // exercise log's row is held by this transaction from its upsert above, so a concurrent upload of
      // the same log has finished or not started: the delta is this upload's alone (four at once that
      // share set ids add the sets once, not four times).
      const liveSetCount = async () => Number((await tx.select({ n: sql<number>`COUNT(*)::int` }).from(s.setLogs)
        .where(and(eq(s.setLogs.exerciseLogId, exerciseLogId), isNull(s.setLogs.deletedAt))))[0]?.n ?? 0)
      const liveBefore = await liveSetCount()
      if (replayed) {
        await tx.execute(sql`
          WITH incoming AS (
            SELECT id, n FROM jsonb_to_recordset(${JSON.stringify(deduped.map(set => ({ id: set.id, n: set.setNumber })))}::jsonb)
              AS t(id uuid, n int)
          ), moving AS (
            SELECT sl.id, (i.id IS NULL) AS dropped, (sl.deleted_at IS NULL) AS was_live,
                   row_number() OVER (ORDER BY sl.set_number, sl.id) AS rn
            FROM set_logs sl LEFT JOIN incoming i ON i.id = sl.id
            WHERE sl.exercise_log_id = ${exerciseLogId}
              AND ((i.id IS NOT NULL AND i.n <> sl.set_number)
                -- #4188 item 2: a live set the upload no longer names is dropped wherever it sits, the
                -- last one too; an already-tombstoned one only moves when it holds a number in play.
                OR (i.id IS NULL AND (sl.deleted_at IS NULL OR sl.set_number IN (SELECT n FROM incoming))))
          ), base AS (
            SELECT COALESCE(MAX(set_number), 0) + ${deduped.length} AS b FROM set_logs WHERE exercise_log_id = ${exerciseLogId}
          )
          UPDATE set_logs sl SET
            set_number = base.b + moving.rn,
            updated_at = now(),
            deleted_at = CASE WHEN moving.dropped THEN COALESCE(sl.deleted_at, now()) ELSE sl.deleted_at END,
            rpe = CASE WHEN moving.dropped THEN NULL ELSE sl.rpe END,
            rpe_source = CASE WHEN moving.dropped THEN NULL ELSE sl.rpe_source END,
            effort_vs_plan = CASE WHEN moving.dropped THEN NULL ELSE sl.effort_vs_plan END,
            effort_source = CASE WHEN moving.dropped THEN NULL ELSE sl.effort_source END
          FROM moving, base WHERE sl.id = moving.id
          RETURNING (moving.dropped AND moving.was_live) AS newly_dropped
        `)
      }
      const setRows = await tx.insert(s.setLogs)
        .values(deduped.map(set => ({
          id: set.id,
          exerciseLogId, setNumber: set.setNumber, weightKg: set.weightKg,
          reps: set.reps, setTimeSec: set.setTimeSec ?? null,
          restTimeSec: set.restTimeSec ?? null, intensityPct: set.intensityPct ?? null,
          useFor1rm: set.useFor1rm,
          setStartMs: set.setStartMs ?? null,
          setEndMs: set.setEndMs ?? null,
          rpe: set.rpe ?? null,
          plannedPct: set.plannedPct ?? null,
          plannedReps: set.plannedReps ?? null,
          plannedRestSec: set.plannedRestSec ?? null,
          plannedWeightKg: set.plannedWeightKg ?? null,
          rpeSource: set.rpeSource ?? null,
          // #4159: both halves or neither, so a half-pair can never reach the table's CHECK.
          effortVsPlan: set.effortVsPlan != null && set.effortSource != null ? set.effortVsPlan : null,
          effortSource: set.effortVsPlan != null && set.effortSource != null ? set.effortSource : null,
        })))
        .onConflictDoUpdate({
          target: s.setLogs.id,
          set: {
            exerciseLogId: sql`EXCLUDED.exercise_log_id`,
            setNumber: sql`EXCLUDED.set_number`,
            weightKg: sql`EXCLUDED.weight_kg`,
            reps: sql`EXCLUDED.reps`,
            setTimeSec: sql`EXCLUDED.set_time_sec`,
            restTimeSec: sql`EXCLUDED.rest_time_sec`,
            intensityPct: sql`EXCLUDED.intensity_pct`,
            useFor1rm: sql`EXCLUDED.use_for_1rm`,
            setStartMs: sql`EXCLUDED.set_start_ms`,
            setEndMs: sql`EXCLUDED.set_end_ms`,
            rpe: sql`EXCLUDED.rpe`,
            plannedPct: sql`EXCLUDED.planned_pct`,
            plannedReps: sql`EXCLUDED.planned_reps`,
            plannedRestSec: sql`EXCLUDED.planned_rest_sec`,
            plannedWeightKg: sql`EXCLUDED.planned_weight_kg`,
            rpeSource: sql`EXCLUDED.rpe_source`,
            deletedAt: sql`NULL`,
            updatedAt: sql`now()`,
            // #4159: as the exercise's own pair (#3745): a re-upload without an answer keeps the
            // stored one; one with an answer replaces both halves together.
            effortVsPlan: sql`CASE WHEN EXCLUDED.effort_vs_plan IS NULL THEN ${s.setLogs.effortVsPlan} ELSE EXCLUDED.effort_vs_plan END`,
            effortSource: sql`CASE WHEN EXCLUDED.effort_vs_plan IS NULL THEN ${s.setLogs.effortSource} ELSE EXCLUDED.effort_source END`,
          },
          // #4601: as the exercise log's upsert: the row it updates sits under this user's exercise log.
          setWhere: sql`EXISTS (SELECT 1 FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
            WHERE el.id = set_logs.exercise_log_id AND ws.user_id = ${userId})`,
        })
        .returning()
      // A row skipped by the owner check is missing here, and the rows are zipped by index below.
      if (setRows.length !== deduped.length) throw new NotFoundError('Set log')
      const setLogs: SetLog[] = setRows.map((sr, i) => ({ ...deduped[i], id: sr.id, exerciseLogId }))

      // Maintain running totals — count exercise_logs for this session before our insert
      // to detect first exercise (increments total_sessions once per session).
      // #4659: two different new logs of one session written at once each saw none of the other's
      // (uncommitted) log and both counted the session. Lock the session row first so one writer at a
      // time reaches the count; the count below is a later statement, so after the wait it sees the
      // winner's committed log. NO KEY UPDATE (not UPDATE): the exercise_logs insert already holds a
      // key-share lock on this row for its foreign key, and two writers each asking for FOR UPDATE would
      // wait on each other's key-share and deadlock; NO KEY UPDATE does not conflict with key-share.
      // Lock order: exercise_logs row (upsert above) -> set_logs rows -> this session row. Taken only
      // for a NEW log: a replay updates an existing log row, and `deleteWorkoutSession`
      // (lib/workout/delete-session.ts) and the last-log tombstone (exercise-log-edits-core.ts) lock
      // the session row and then that log row, so a replay holding the log row and asking for the
      // session row would close a cycle (40P01). A new log's row is uncommitted and invisible to them,
      // so it cannot be waited on, and only a new log reaches the count that needs the lock.
      const wsQ = tx.select({ userId: s.workoutSessions.userId })
        .from(s.workoutSessions)
        .where(and(
          eq(s.workoutSessions.id, log.workoutSessionId),
          eq(s.workoutSessions.userId, userId),
          isNull(s.workoutSessions.deletedAt),
        ))
        .limit(1)
      const [ws] = replayed ? await wsQ : await wsQ.for('no key update')
      const [{ prevExCount }] = await tx.select({ prevExCount: sql<number>`COUNT(*)::int` })
        .from(s.exerciseLogs)
        .where(and(
          eq(s.exerciseLogs.workoutSessionId, log.workoutSessionId),
          ne(s.exerciseLogs.id, exerciseLogId),
          isNull(s.exerciseLogs.deletedAt),
        ))
      const setsDelta = (await liveSetCount()) - liveBefore
      if (ws && replayed && setsDelta !== 0) {
        // #4188 item 2: the counter follows the live sets: a set tombstoned here takes one off, a set
        // brought back or added adds one. Never below zero (an older counter may already be short).
        await tx.execute(sql`
          UPDATE user_stats SET total_sets = GREATEST(total_sets + ${setsDelta}, 0), updated_at = NOW()
          WHERE user_id = ${ws.userId}::uuid
        `)
      }
      if (ws && !replayed) {
        const sessionDelta = Number(prevExCount) === 0 ? 1 : 0
        const volumeDelta = log.volume ?? 0
        await tx.execute(sql`
          INSERT INTO user_stats (user_id, total_sessions, total_volume_kg, total_sets, updated_at)
          VALUES (${ws.userId}::uuid, ${sessionDelta}, ${volumeDelta}, ${setsDelta}, NOW())
          ON CONFLICT (user_id) DO UPDATE SET
            total_sessions  = user_stats.total_sessions  + ${sessionDelta},
            total_volume_kg = user_stats.total_volume_kg + ${volumeDelta},
            total_sets      = user_stats.total_sets      + ${setsDelta},
            updated_at      = NOW()
        `)
      }

      return { exerciseLog, setLogs, inserted: !replayed }
    })
    // #4338: set times for a finished workout may have changed; its remembered recovery goes.
    dropSessionHrr(userId)
    return written
  }

  // ── Queries ───────────────────────────────────────────────────────────────
  async getCalendarData(userId: string, year: number, month: number, timezone: string = DEFAULT_TZ): Promise<{ trainedDays: Record<string, string[]>; completedDays: Record<string, string[]>; activityDays: Record<string, string[]>; emptyOnlyDays?: Record<string, string[]>; emptyOnlyCompletedDays?: Record<string, string[]> }> {
    // Boundaries are local midnight in the user's own zone, so a session logged in the evening
    // doesn't land on the next calendar day. `aestMidnight` normalises month overflow, so
    // `month + 1` rolls December → January safely (the hand-rolled `Date.UTC(...) - 10h` this
    // replaced also hardcoded the AEST offset).
    const from = aestMidnight(year, month, 1, timezone)
    const to   = aestMidnight(year, month + 1, 1, timezone)
    const rows = await this.db.select({
      dateKey: sql<string>`to_char(${s.workoutSessions.startedAt} AT TIME ZONE ${timezone}, 'YYYY/MM/DD')`,
      // Use current program session name (via FK) so renames are reflected; fall back to stored name
      sessionName: sql<string>`COALESCE(${s.programSessions.name}, ${s.workoutSessions.sessionName})`,
      phaseType: s.workoutSessions.phaseType,
    })
      .from(s.workoutSessions)
      // The current name is taken only from a session in one of the caller's own programs; a link
      // to any other session falls back to the stored name.
      .leftJoin(s.programSessions, and(
        eq(s.workoutSessions.programSessionId, s.programSessions.id),
        sql`EXISTS (SELECT 1 FROM ${s.programs} WHERE ${s.programs.id} = ${s.programSessions.programId} AND ${s.programs.userId} = ${userId})`,
      ))
      // Only include sessions that have at least one logged exercise
      .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.startedAt, from),
        lt(s.workoutSessions.startedAt, to),
        isNull(s.workoutSessions.deletedAt),
        isNull(s.exerciseLogs.deletedAt),
      ))

    const { days: trainedDays, emptyOnly: emptyOnlyDays } = collectDayNames(rows)

    // #4610: what the Training calendar dots. "Trained" is a completed workout on the local day it was
    // completed, as the "last done" cards read it: a workout never finished has no day, and one that
    // crossed midnight belongs to the day it finished. `trainedDays` above (started, with a logged
    // lift) still feeds the streak, the week strip and the trials, which this does not change.
    const completedRows = await this.db.select({
      dateKey: sql<string>`to_char(${s.workoutSessions.completedAt} AT TIME ZONE ${timezone}, 'YYYY/MM/DD')`,
      sessionName: sql<string>`COALESCE(${s.programSessions.name}, ${s.workoutSessions.sessionName})`,
      phaseType: s.workoutSessions.phaseType,
    })
      .from(s.workoutSessions)
      .leftJoin(s.programSessions, and(
        eq(s.workoutSessions.programSessionId, s.programSessions.id),
        sql`EXISTS (SELECT 1 FROM ${s.programs} WHERE ${s.programs.id} = ${s.programSessions.programId} AND ${s.programs.userId} = ${userId})`,
      ))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.completedAt, from),
        lt(s.workoutSessions.completedAt, to),
        isNull(s.workoutSessions.deletedAt),
      ))
      .orderBy(asc(s.workoutSessions.completedAt))

    const { days: completedDays, emptyOnly: emptyOnlyCompletedDays } = collectDayNames(completedRows)

    // activity_logs.date is a plain 'YYYY-MM-DD' already in the user's local day
    const nextMonth = month === 12 ? 1 : month + 1
    const nextYear  = month === 12 ? year + 1 : year
    const fromDate = `${year}-${String(month).padStart(2, '0')}-01`
    const toDate   = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`
    const activityRows = await this.db.select({
      date: s.activityLogs.date,
      activityType: s.activityLogs.activityType,
    })
      .from(s.activityLogs)
      .where(and(
        eq(s.activityLogs.userId, userId),
        gte(s.activityLogs.date, fromDate),
        lt(s.activityLogs.date, toDate),
        isNull(s.activityLogs.deletedAt),
      ))

    const activityDays: Record<string, string[]> = {}
    for (const r of activityRows) {
      const dateKey = r.date.replace(/-/g, '/')
      if (!activityDays[dateKey]) activityDays[dateKey] = []
      if (!activityDays[dateKey].includes(r.activityType)) activityDays[dateKey].push(r.activityType)
    }

    return {
      trainedDays, completedDays, activityDays,
      // #5150: sent only when there is something in them, so the answer otherwise reads as it did.
      ...(Object.keys(emptyOnlyDays).length > 0 && { emptyOnlyDays }),
      ...(Object.keys(emptyOnlyCompletedDays).length > 0 && { emptyOnlyCompletedDays }),
    }
  }

  async getRecentTrainedDays(userId: string, days: number, timezone: string = DEFAULT_TZ): Promise<{ trainedDays: Record<string, string[]>; emptyOnlyDays?: Record<string, string[]> }> {
    // Shifted on the date string (which normalises month ends) and turned back into the local
    // midnight instant, so a clock change inside the window does not move either edge (#3222).
    const todayStr = todayInTz(timezone)
    const from = dateStrMidnightInTz(shiftDateStr(todayStr, -days), timezone)
    const to   = dateStrMidnightInTz(shiftDateStr(todayStr, 1), timezone)

    const rows = await this.db.select({
      dateKey: sql<string>`to_char(${s.workoutSessions.startedAt} AT TIME ZONE ${timezone}, 'YYYY/MM/DD')`,
      sessionName: sql<string>`COALESCE(${s.programSessions.name}, ${s.workoutSessions.sessionName})`,
      phaseType: s.workoutSessions.phaseType,
    })
      .from(s.workoutSessions)
      .leftJoin(s.programSessions, eq(s.workoutSessions.programSessionId, s.programSessions.id))
      .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.startedAt, from),
        lt(s.workoutSessions.startedAt, to),
        isNull(s.workoutSessions.deletedAt),
        isNull(s.exerciseLogs.deletedAt),
      ))

    const { days: trainedDays, emptyOnly: emptyOnlyDays } = collectDayNames(rows)
    return { trainedDays, ...(Object.keys(emptyOnlyDays).length > 0 && { emptyOnlyDays }) }
  }

  async listTrainedDayKeys(userId: string, timezone: string = DEFAULT_TZ): Promise<string[]> {
    // Same definition of "trained" as `getRecentTrainedDays` — a session with at least one
    // surviving exercise log — but distinct days over ALL history and no session names, because the
    // collection fold spawns once per day and replays from the beginning. `DISTINCT` in SQL rather
    // than in JS: this is the one read here with no window, and a few hundred date strings is the
    // whole result rather than a row per set.
    const rows = await this.db.selectDistinct({
      dateKey: sql<string>`to_char(${s.workoutSessions.startedAt} AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`,
    })
      .from(s.workoutSessions)
      .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        isNull(s.workoutSessions.deletedAt),
        isNull(s.exerciseLogs.deletedAt),
      ))
    return rows.map(r => r.dateKey).sort()
  }

  private async buildWorkoutSessions(wsRows: typeof s.workoutSessions.$inferSelect[]): Promise<WorkoutSession[]> {
    if (!wsRows.length) return []
    const wsIds = wsRows.map(r => r.id)

    const elRows = await this.db.select().from(s.exerciseLogs)
      .where(and(inArray(s.exerciseLogs.workoutSessionId, wsIds), isNull(s.exerciseLogs.deletedAt)))
      .orderBy(asc(s.exerciseLogs.loggedAt))
    const elIds = elRows.map(r => r.id)

    const setRows = elIds.length
      ? await this.db.select().from(s.setLogs)
          .where(and(inArray(s.setLogs.exerciseLogId, elIds), isNull(s.setLogs.deletedAt)))
          .orderBy(asc(s.setLogs.exerciseLogId), asc(s.setLogs.setNumber))
      : []

    // RV-219: the type decides whether a lift is shown in kg or as bodyweight. A separate lookup
    // rather than a join on the query above, so the log rows keep the shape every caller reads.
    const libIds = [...new Set(elRows.map(e => e.exerciseId).filter((id): id is string => !!id))]
    const typeById = new Map(libIds.length
      ? (await this.db.select({ id: s.exerciseLibrary.id, exerciseType: s.exerciseLibrary.exerciseType })
          .from(s.exerciseLibrary).where(inArray(s.exerciseLibrary.id, libIds)))
          .map(r => [r.id, r.exerciseType] as const)
      : [])

    // Grouped once, in the query's own order, so each workout and each exercise takes its rows
    // without a scan of every row (#4450). A filter keeps relative order, and so does a push.
    const logsBySession = new Map<string, typeof elRows>()
    for (const e of elRows) {
      const list = logsBySession.get(e.workoutSessionId)
      if (list) list.push(e); else logsBySession.set(e.workoutSessionId, [e])
    }
    const setsByLog = new Map<string, typeof setRows>()
    for (const ss of setRows) {
      const list = setsByLog.get(ss.exerciseLogId)
      if (list) list.push(ss); else setsByLog.set(ss.exerciseLogId, [ss])
    }

    return wsRows.map(ws => ({
      id: ws.id, userId: ws.userId, sessionId: ws.programSessionId ?? undefined,
      sessionName: ws.sessionName, startedAt: ws.startedAt,
      completedAt: ws.completedAt ?? undefined,
      phaseId: ws.phaseId ?? undefined,
      phaseType: (ws.phaseType as ProgramPhaseType | null) ?? undefined,
      isEarlyDeload: ws.isEarlyDeload,
      wasOverride: ws.wasOverride,
      intensityMode: (ws.intensityMode as 'full' | 'deload' | null) ?? null,
      sessionRpe: ws.sessionRpe ?? null,
      pausedSec: ws.pausedSec ?? null,
      exercises: (logsBySession.get(ws.id) ?? [])
        .map<ExerciseLog>(e => ({
          id: e.id, workoutSessionId: e.workoutSessionId,
          exerciseName: e.exerciseName, styleId: e.styleId ?? undefined,
          styleName: e.styleName ?? undefined, estimated1rm: e.estimated1rm ?? undefined,
          target80: e.target80 ?? undefined, volume: e.volume ?? undefined,
          avgReps: e.avgReps ?? undefined, timeToComplete: e.timeToComplete ?? undefined,
          muscleGroups: e.muscleGroups ?? [], loggedAt: e.loggedAt,
          interExerciseRestSec: e.interExerciseRestSec ?? undefined,
          prepTimeSec: e.prepTimeSec ?? undefined,
          exerciseType: (e.exerciseId && typeById.get(e.exerciseId)) ?? null,
          sets: (setsByLog.get(e.id) ?? [])
            .map<SetLog>(ss => ({
              id: ss.id, exerciseLogId: ss.exerciseLogId, setNumber: ss.setNumber,
              weightKg: ss.weightKg, reps: ss.reps,
              setTimeSec: ss.setTimeSec ?? undefined, restTimeSec: ss.restTimeSec ?? undefined,
              intensityPct: ss.intensityPct ?? undefined, useFor1rm: ss.useFor1rm,
              rpe: ss.rpe ?? undefined, rpeSource: ss.rpeSource ?? undefined,
              plannedRestSec: ss.plannedRestSec ?? undefined,
            })),
        })),
    }))
  }

  async getDayLog(userId: string, date: string, timezone = DEFAULT_TZ): Promise<WorkoutSession[]> {
    const [y, m, d] = date.split('/').map(Number)
    const from = aestMidnight(y, m, d, timezone)
    const to   = aestMidnight(y, m, d + 1, timezone)
    const wsRows = await this.db.select().from(s.workoutSessions)
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.startedAt, from),
        lt(s.workoutSessions.startedAt, to),
        isNull(s.workoutSessions.deletedAt),
        sql.raw(notEmptiedWorkoutSql()),
      ))
      .orderBy(asc(s.workoutSessions.startedAt))
    return this.buildWorkoutSessions(wsRows)
  }

  async getDayExerciseNames(userId: string, date: string, timezone = DEFAULT_TZ): Promise<{ sessionId?: string; exerciseName: string }[]> {
    const [y, m, d] = date.split('/').map(Number)
    const from = aestMidnight(y, m, d, timezone)
    const to   = aestMidnight(y, m, d + 1, timezone)
    const rows = await this.db.select({
      sessionId: s.workoutSessions.programSessionId,
      exerciseName: s.exerciseLogs.exerciseName,
    })
      .from(s.exerciseLogs)
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.startedAt, from),
        lt(s.workoutSessions.startedAt, to),
        isNull(s.workoutSessions.deletedAt),
        isNull(s.exerciseLogs.deletedAt),
      ))
    return rows.map(r => ({ sessionId: r.sessionId ?? undefined, exerciseName: r.exerciseName }))
  }

  async getDaySessionSummaries(userId: string, date: string, timezone = DEFAULT_TZ): Promise<{ sessionId?: string; sessionName: string; startedAt: Date; completedAt?: Date }[]> {
    const [y, m, d] = date.split('/').map(Number)
    const from = aestMidnight(y, m, d, timezone)
    const to   = aestMidnight(y, m, d + 1, timezone)
    const rows = await this.db.select({
      sessionId:   s.workoutSessions.programSessionId,
      sessionName: s.workoutSessions.sessionName,
      startedAt:   s.workoutSessions.startedAt,
      completedAt: s.workoutSessions.completedAt,
    })
      .from(s.workoutSessions)
      .where(and(
        eq(s.workoutSessions.userId, userId),
        gte(s.workoutSessions.startedAt, from),
        lt(s.workoutSessions.startedAt, to),
        isNull(s.workoutSessions.deletedAt),
        sql`EXISTS (SELECT 1 FROM exercise_logs el WHERE el.workout_session_id = ${s.workoutSessions.id} AND el.deleted_at IS NULL)`,
      ))
      .orderBy(asc(s.workoutSessions.startedAt))
    return rows.map(r => ({ sessionId: r.sessionId ?? undefined, sessionName: r.sessionName, startedAt: r.startedAt, completedAt: r.completedAt ?? undefined }))
  }

  async listFinishedSessionsByProgram(userId: string, from: Date) { return prog.listFinishedSessionsByProgram(this.db, userId, from) }
  async programExerciseIds(userId: string, programId: string) { return prog.programExerciseIds(this.db, userId, programId) }
  async getWorkoutSessionsFrom(userId: string, from: Date, to?: Date): Promise<WorkoutSession[]> {
    const wsRows = await this.db.select().from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), ...(to ? [lt(s.workoutSessions.startedAt, to)] : []), isNull(s.workoutSessions.deletedAt), sql.raw(notEmptiedWorkoutSql())))
      .orderBy(asc(s.workoutSessions.startedAt))
    return this.buildWorkoutSessions(wsRows)
  }

  async getBudgetWorkoutsFrom(userId: string, from: Date): Promise<BudgetWorkout[]> {
    // The same rows as `getWorkoutSessionsFrom` (same owner, window, tombstone and order), read from
    // `workout_sessions` alone: the budget uses these five columns and never an exercise or a set (#4480).
    const rows = await this.db
      .select({
        id: s.workoutSessions.id, startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt,
        sessionRpe: s.workoutSessions.sessionRpe, pausedSec: s.workoutSessions.pausedSec,
      })
      .from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), isNull(s.workoutSessions.deletedAt)))
      .orderBy(asc(s.workoutSessions.startedAt))
    return rows.map(r => ({
      id: r.id, startedAt: r.startedAt, completedAt: r.completedAt ?? undefined,
      sessionRpe: r.sessionRpe ?? null, pausedSec: r.pausedSec ?? null,
    }))
  }

  async getWorkoutSessionDetail(userId: string, id: string): Promise<WorkoutSession | null> {
    const wsRows = await this.db.select().from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.userId, userId), eq(s.workoutSessions.id, id), isNull(s.workoutSessions.deletedAt), sql.raw(notEmptiedWorkoutSql())))
    const sessions = await this.buildWorkoutSessions(wsRows)
    return sessions[0] ?? null
  }

  async getSessionLoadsFrom(userId: string, from: Date, to?: Date): Promise<SessionLoad[]> {
    const rows = await this.db
      .select({
        startedAt: s.workoutSessions.startedAt,
        isEarlyDeload: s.workoutSessions.isEarlyDeload,
        phaseType: s.workoutSessions.phaseType,
        volume: sql<number>`COALESCE(SUM(${s.exerciseLogs.volume}), 0)`,
      })
      .from(s.workoutSessions)
      .leftJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), ...(to ? [lt(s.workoutSessions.startedAt, to)] : []), isNull(s.workoutSessions.deletedAt), sql.raw(notEmptiedWorkoutSql())))
      .groupBy(s.workoutSessions.id)
      .orderBy(asc(s.workoutSessions.startedAt))
    return rows.map(r => ({
      startedAt: r.startedAt,
      isEarlyDeload: r.isEarlyDeload,
      phaseType: (r.phaseType as ProgramPhaseType | null) ?? null,
      volume: Number(r.volume),
    }))
  }

  async getSessionVolumesFrom(userId: string, from: Date): Promise<SessionVolume[]> {
    const rows = await this.db
      .select({
        id: s.workoutSessions.id,
        startedAt: s.workoutSessions.startedAt,
        completedAt: s.workoutSessions.completedAt,
        pausedSec: s.workoutSessions.pausedSec,
        // Summed in logged order, from zero, as the route's `reduce` over the hydrated exercises did:
        // doubles add in order, so the total is the same to the last bit.
        volume: sql<number>`COALESCE(SUM(${s.exerciseLogs.volume} ORDER BY ${s.exerciseLogs.loggedAt} ASC, ${s.exerciseLogs.id} ASC), 0)`,
        exerciseCount: sql<number>`COUNT(${s.exerciseLogs.id})`,
      })
      .from(s.workoutSessions)
      .leftJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), isNull(s.workoutSessions.deletedAt), sql.raw(notEmptiedWorkoutSql())))
      .groupBy(s.workoutSessions.id)
      .orderBy(asc(s.workoutSessions.startedAt))
    return rows.map(r => ({
      id: r.id, startedAt: r.startedAt, completedAt: r.completedAt ?? null,
      pausedSec: r.pausedSec ?? null, volume: Number(r.volume), exerciseCount: Number(r.exerciseCount),
    }))
  }

  async getYearReviewTotals(userId: string, from: Date, to?: Date): Promise<YearReviewTotals> {
    // #3801: only completed workouts count, and only a span the shared plausibility rule accepts
    // adds minutes (less the time paused, #3266). A workout never finished, or one whose start or
    // end was stored wrongly, used to count and carry its whole span.
    const sessions = await this.db
      .select({ startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt, pausedSec: s.workoutSessions.pausedSec })
      .from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), ...(to ? [lt(s.workoutSessions.startedAt, to)] : []),
        isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt)))
    const totalMinutes = sessions.reduce(
      (sum, r) => sum + (plausibleSessionActiveMin(r.startedAt, r.completedAt, r.pausedSec) ?? 0), 0)

    const [setRow] = await this.db
      .select({
        totalSets: sql<number>`COUNT(${s.setLogs.id})`,
      })
      .from(s.setLogs)
      .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.id, s.setLogs.exerciseLogId))
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(
        eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), ...(to ? [lt(s.workoutSessions.startedAt, to)] : []),
        // #3801: finished workouts only, as the session count above.
        isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt),
        isNull(s.exerciseLogs.deletedAt), isNull(s.setLogs.deletedAt),
      ))

    // #4315: the stored, priced volume of the live logs (bodyweight sets at body mass), summed from
    // `exercise_logs` so a set is never counted once per join row. Same finished-workout filter.
    const [volRow] = await this.db
      .select({ totalVolumeKg: sql<number>`COALESCE(SUM(${s.exerciseLogs.volume}), 0)` })
      .from(s.exerciseLogs)
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(
        eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), ...(to ? [lt(s.workoutSessions.startedAt, to)] : []),
        isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt),
        isNull(s.exerciseLogs.deletedAt),
      ))

    return {
      sessionCount: sessions.length,
      totalSets: Number(setRow?.totalSets ?? 0),
      totalVolumeKg: Number(volRow?.totalVolumeKg ?? 0),
      totalMinutes: Math.round(totalMinutes),
    }
  }

  async getYearReviewTopExercises(userId: string, from: Date, limit: number, to?: Date): Promise<YearReviewTopExercise[]> {
    const rows = await this.db
      .select({
        exerciseName: s.exerciseLogs.exerciseName,
        setCount: sql<number>`COUNT(${s.setLogs.id})`,
        // `> 0`, not `IS NOT NULL`: a deloaded exercise stores estimated_1rm = 0 on purpose
        // (`estimateOneRm` returns 0 when `deloaded`), and 0 passes an IS NOT NULL filter — so a
        // deload landing on the last logged session rendered the year's headline lift as
        // "92.75 → 0 kg". The `exercise_deloaded = false` half is the read-time backstop for the
        // *other* direction — a deload that stored a non-zero estimate anyway, which has happened
        // in production (see getLastRealOneRmBatch below for the incident). LA-96 brought both
        // markers here; the filters are on the aggregates, not the WHERE clause, because setCount
        // must still count the deload's sets.
        first1rm: sql<number | null>`(array_agg(${s.exerciseLogs.estimated1rm} ORDER BY ${s.exerciseLogs.loggedAt} ASC) FILTER (WHERE ${s.exerciseLogs.estimated1rm} > 0 AND ${s.exerciseLogs.exerciseDeloaded} = false))[1]`,
        last1rm: sql<number | null>`(array_agg(${s.exerciseLogs.estimated1rm} ORDER BY ${s.exerciseLogs.loggedAt} DESC) FILTER (WHERE ${s.exerciseLogs.estimated1rm} > 0 AND ${s.exerciseLogs.exerciseDeloaded} = false))[1]`,
        // Grouped by name, and a name maps to one library row, so max() just picks that row's value.
        exerciseType: sql<string | null>`max(${s.exerciseLibrary.exerciseType})`,
      })
      .from(s.setLogs)
      .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.id, s.setLogs.exerciseLogId))
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .leftJoin(s.exerciseLibrary, eq(s.exerciseLibrary.id, s.exerciseLogs.exerciseId))
      .where(and(
        eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from), ...(to ? [lt(s.workoutSessions.startedAt, to)] : []),
        // #3801: finished workouts only, as the session count above.
        isNull(s.workoutSessions.deletedAt), isNotNull(s.workoutSessions.completedAt),
        isNull(s.exerciseLogs.deletedAt), isNull(s.setLogs.deletedAt),
      ))
      .groupBy(s.exerciseLogs.exerciseName)
      .orderBy(desc(sql`COUNT(${s.setLogs.id})`))
      .limit(limit)

    return rows.map(r => ({
      exerciseName: r.exerciseName,
      setCount: Number(r.setCount),
      first1rm: r.first1rm != null ? Number(r.first1rm) : null,
      last1rm: r.last1rm != null ? Number(r.last1rm) : null,
      exerciseType: r.exerciseType ?? null,
    }))
  }

  /**
   * Last NON-DELOAD 1RM per exercise — the prescription basis since Q-202.
   *
   * Deliberately separate from `getLastExerciseLogsBatch`, which must keep returning the
   * genuinely most recent log: the screen still shows what you actually lifted last time,
   * deload or not. Only the *prescribed* weight skips deloads.
   *
   * `estimated_1rm > 0` IS the deload test, not a proxy for one. `estimateOneRm` returns
   * `{ estimated1rm: 0 }` for any deliberately submaximal effort — a static deload phase, an
   * early-deload week, or the AI's per-exercise deload — and stores that 0. So this one
   * predicate covers all three markers without having to keep them in sync, and it also
   * excludes a garbage log that produced no usable estimate. A baseline test during a deload
   * window stores a real value and correctly still counts.
   *
   * Carries `target80` for the same reason: it is the displayed target AND the weight the dial
   * pre-fills to (`workout-screen.tsx`), and a deload row stores 0 there too — so reading it off
   * the last log showed "0 kg" and started the dial at zero for the whole session after a deload.
   */
  async getLastRealOneRmBatch(userId: string, exerciseNames: string[], programId?: string): Promise<Map<string, LastRealOneRm>> {
    if (!exerciseNames.length) return new Map()
    const nameList = sql.join(exerciseNames.map(n => sql`${n}`), sql`, `)
    const programFilter = programId
      ? sql`AND ws.session_id IN (SELECT id FROM program_sessions WHERE program_id = ${programId})`
      : sql``
    const result = await this.db.execute<{ exercise_name: string; estimated_1rm: number; target_80: number | null; avg_reps: number | null; is_baseline: boolean }>(sql`
      SELECT DISTINCT ON (el.exercise_name) el.exercise_name, el.estimated_1rm, el.target_80, el.avg_reps,
             ${period.wsIsBaselineSession} AS is_baseline
      FROM exercise_logs el
      JOIN workout_sessions ws ON ws.id = el.workout_session_id
      WHERE ws.user_id = ${userId}
        AND el.exercise_name IN (${nameList})
        AND el.deleted_at IS NULL AND ws.deleted_at IS NULL
        AND el.estimated_1rm > 0
        -- Mirrors reconcilePersonalRecord's gate, and for the same reason (Q-228). The
        -- estimated_1rm > 0 predicate alone trusts the write-time invariant that a deload set
        -- always stores 0 — and that invariant has been violated in production: the whole-session
        -- deload of 2026-08-06 left one log at estimated_1rm = 85.75 with exercise_deloaded = true,
        -- which this query then handed to resolveWorkingBasis as a real max. Without this filter
        -- there is no read-time backstop for the next write-time regression.
        --
        -- Re-measured 2026-09-10: that 2026-08-06 row is GONE — zero of 444 logs now hold
        -- estimated_1rm > 0 with exercise_deloaded = true, deleted rows included. Keep the
        -- filter anyway; the sentence above says why (a backstop for the NEXT regression), and
        -- "the row it was written for has since been corrected" is not "the shape cannot recur".
        --
        -- What production does hold is the residue in the OTHER direction, which the
        -- estimated_1rm > 0 predicate above catches: ten pre-Q-298 logs (two whole Pull
        -- sessions, 2026-08-09 and 2026-08-16) store estimated_1rm = 0 with
        -- exercise_deloaded = FALSE, because a phase-level deload zeroed the estimate while the
        -- row recorded only the AI's per-exercise flag. So each marker has been contradicted by
        -- real rows at some point and neither is trustworthy alone — which is the argument for
        -- both predicates, independent of what the table happens to contain today.
        AND el.exercise_deloaded = false
        -- #5102: an empty workout never sets the weight a plan loads from.
        AND ws.phase_type IS DISTINCT FROM ${NO_PROGRAM_PHASE}
        ${programFilter}
      ORDER BY el.exercise_name, el.logged_at DESC
    `)
    const map = new Map<string, LastRealOneRm>()
    for (const r of result.rows) {
      if (r.estimated_1rm > 0) {
        map.set(r.exercise_name, {
          estimated1rm: Number(r.estimated_1rm),
          target80: r.target_80 != null && r.target_80 > 0 ? Number(r.target_80) : null,
          // BF-151. Travels WITH the 1RM rather than from `lastLogs`, which is the genuinely most
          // recent log and can be a different session — a deload one — so pairing that log's reps
          // with this 1RM would describe two sessions as though they were one.
          avgReps: r.avg_reps != null ? Number(r.avg_reps) : null,
          // Labels the row; it does not choose it. The ORDER BY above is unchanged, so the bar still
          // loads from a baseline estimate as the owner decided (#2649, "leave it as is").
          fromBaseline: r.is_baseline === true,
        })
      }
    }
    return map
  }

  async getPrescriptionBasisBefore(userId: string, exerciseName: string, before: Date, excludeLogId?: string): Promise<number | null> {
    const result = await this.db.execute<{ estimated_1rm: number }>(sql`
      SELECT el.estimated_1rm
      FROM exercise_logs el
      JOIN workout_sessions ws ON ws.id = el.workout_session_id
      WHERE ws.user_id = ${userId}
        AND el.exercise_name = ${exerciseName}
        AND el.deleted_at IS NULL AND ws.deleted_at IS NULL
        AND el.estimated_1rm > 0
        AND el.exercise_deloaded = false
        AND el.logged_at < ${before.toISOString()}
        AND ws.phase_type IS DISTINCT FROM ${NO_PROGRAM_PHASE}
        ${excludeLogId ? sql`AND el.id <> ${excludeLogId}` : sql``}
      ORDER BY el.logged_at DESC
      LIMIT 1
    `)
    const v = result.rows[0]?.estimated_1rm
    return v != null && Number(v) > 0 ? Number(v) : null
  }

  async getLastExerciseLogsBatch(userId: string, exerciseNames: string[], programId?: string, opts: { forPlan?: boolean } = {}): Promise<Map<string, ExerciseLog>> {
    if (!exerciseNames.length) return new Map()

    type SummaryRow = {
      id: string; workout_session_id: string; exercise_name: string;
      style_id: string | null; style_name: string | null;
      estimated_1rm: number | null; target_80: number | null;
      volume: number | null; avg_reps: number | null; time_to_complete: number | null;
      muscle_groups: string[]; logged_at: Date; phase_type: string | null;
    }
    const nameList = sql.join(exerciseNames.map(n => sql`${n}`), sql`, `)
    const programFilter = programId
      ? sql`AND ws.session_id IN (SELECT id FROM program_sessions WHERE program_id = ${programId})`
      : sql``
    const result = await this.db.execute<SummaryRow>(sql`
      SELECT DISTINCT ON (el.exercise_name)
        el.id, el.workout_session_id, el.exercise_name, el.style_id, el.style_name,
        el.estimated_1rm, el.target_80, el.volume, el.avg_reps, el.time_to_complete,
        el.muscle_groups, el.logged_at, ws.phase_type
      FROM exercise_logs el
      JOIN workout_sessions ws ON ws.id = el.workout_session_id
      WHERE ws.user_id = ${userId}
        AND el.exercise_name IN (${nameList})
        AND el.deleted_at IS NULL AND ws.deleted_at IS NULL
        ${opts.forPlan ? sql`AND ws.phase_type IS DISTINCT FROM ${NO_PROGRAM_PHASE}` : sql``}
        ${programFilter}
      ORDER BY el.exercise_name, el.logged_at DESC
    `)
    const rows = result.rows
    if (!rows.length) return new Map()

    const elIds = rows.map(r => r.id)
    const setRows = await this.db.select().from(s.setLogs)
      .where(and(inArray(s.setLogs.exerciseLogId, elIds), isNull(s.setLogs.deletedAt)))
      .orderBy(asc(s.setLogs.exerciseLogId), asc(s.setLogs.setNumber))

    const map = new Map<string, ExerciseLog>()
    for (const r of rows) {
      map.set(r.exercise_name, {
        id: r.id, workoutSessionId: r.workout_session_id,
        exerciseName: r.exercise_name, styleId: r.style_id ?? undefined,
        styleName: r.style_name ?? undefined, estimated1rm: r.estimated_1rm ?? undefined,
        target80: r.target_80 ?? undefined, volume: r.volume ?? undefined,
        avgReps: r.avg_reps ?? undefined, timeToComplete: r.time_to_complete ?? undefined,
        muscleGroups: r.muscle_groups ?? [], loggedAt: new Date(r.logged_at),
        ...(r.phase_type === NO_PROGRAM_PHASE ? { noProgram: true } : {}),
        sets: setRows
          .filter(ss => ss.exerciseLogId === r.id)
          .map(ss => ({
            id: ss.id, exerciseLogId: ss.exerciseLogId, setNumber: ss.setNumber,
            weightKg: ss.weightKg, reps: ss.reps,
            setTimeSec: ss.setTimeSec ?? undefined, restTimeSec: ss.restTimeSec ?? undefined,
            intensityPct: ss.intensityPct ?? undefined, useFor1rm: ss.useFor1rm,
          })),
      })
    }
    return map
  }

  async getExerciseSummary(userId: string): Promise<ExerciseLog[]> {
    // DISTINCT ON is Postgres-specific; use raw SQL via Drizzle's sql tag
    type SummaryRow = {
      id: string; workout_session_id: string; exercise_name: string;
      style_id: string | null; style_name: string | null;
      estimated_1rm: number | null; target_80: number | null;
      volume: number | null; avg_reps: number | null; time_to_complete: number | null;
      muscle_groups: string[]; logged_at: Date;
    }
    const result = await this.db.execute<SummaryRow>(sql`
      SELECT DISTINCT ON (el.exercise_name)
        el.id, el.workout_session_id, el.exercise_name, el.style_id, el.style_name,
        el.estimated_1rm, el.target_80, el.volume, el.avg_reps, el.time_to_complete,
        el.muscle_groups, el.logged_at
      FROM exercise_logs el
      JOIN workout_sessions ws ON ws.id = el.workout_session_id
      WHERE ws.user_id = ${userId}
        AND el.deleted_at IS NULL AND ws.deleted_at IS NULL
      ORDER BY el.exercise_name, el.logged_at DESC
    `)
    const rows = result.rows
    if (!rows.length) return []

    const elIds = rows.map(r => r.id)
    const setRows = await this.db.select().from(s.setLogs)
      .where(and(inArray(s.setLogs.exerciseLogId, elIds), isNull(s.setLogs.deletedAt)))
      .orderBy(asc(s.setLogs.exerciseLogId), asc(s.setLogs.setNumber))

    return rows.map(r => ({
      id: r.id, workoutSessionId: r.workout_session_id,
      exerciseName: r.exercise_name, styleId: r.style_id ?? undefined,
      styleName: r.style_name ?? undefined, estimated1rm: r.estimated_1rm ?? undefined,
      target80: r.target_80 ?? undefined, volume: r.volume ?? undefined,
      avgReps: r.avg_reps ?? undefined, timeToComplete: r.time_to_complete ?? undefined,
      muscleGroups: r.muscle_groups ?? [], loggedAt: new Date(r.logged_at),
      sets: setRows
        .filter(ss => ss.exerciseLogId === r.id)
        .map(ss => ({
          id: ss.id, exerciseLogId: ss.exerciseLogId, setNumber: ss.setNumber,
          weightKg: ss.weightKg, reps: ss.reps,
          setTimeSec: ss.setTimeSec ?? undefined, restTimeSec: ss.restTimeSec ?? undefined,
          intensityPct: ss.intensityPct ?? undefined, useFor1rm: ss.useFor1rm,
        })),
    }))
  }

  async getExerciseHistoryRows(userId: string, exerciseName: string, limit: number): Promise<ExerciseHistoryLogRow[]> {
    type HistoryRow = {
      id: string; logged_at: Date; session_name: string;
      estimated_1rm: number | null; volume: number | null;
      is_early_deload: boolean; phase_type: string | null; exercise_deloaded: boolean;
    }
    const result = await this.db.execute<HistoryRow>(sql`
      SELECT el.id, el.logged_at, ws.session_name, el.estimated_1rm, el.volume,
        ws.is_early_deload, ws.phase_type, el.exercise_deloaded
      FROM exercise_logs el
      JOIN workout_sessions ws ON ws.id = el.workout_session_id
      WHERE ws.user_id = ${userId} AND el.exercise_name = ${exerciseName}
        AND el.deleted_at IS NULL AND ws.deleted_at IS NULL
      ORDER BY el.logged_at DESC
      LIMIT ${limit}
    `)
    const rows = result.rows
    if (!rows.length) return []

    const elIds = rows.map(r => r.id)
    const setRows = await this.db.select({
      exerciseLogId: s.setLogs.exerciseLogId, weightKg: s.setLogs.weightKg, reps: s.setLogs.reps,
      intensityPct: s.setLogs.intensityPct, rpe: s.setLogs.rpe, rpeSource: s.setLogs.rpeSource,
      plannedReps: s.setLogs.plannedReps,
    })
      .from(s.setLogs)
      .where(and(inArray(s.setLogs.exerciseLogId, elIds), isNull(s.setLogs.deletedAt)))
      .orderBy(asc(s.setLogs.exerciseLogId), asc(s.setLogs.setNumber))

    return rows.map(r => ({
      id: r.id, loggedAt: new Date(r.logged_at), sessionName: r.session_name,
      estimated1rm: r.estimated_1rm ?? undefined, volume: r.volume ?? undefined,
      isEarlyDeload: r.is_early_deload, phaseType: (r.phase_type as ProgramPhaseType | null) ?? undefined,
      exerciseDeloaded: r.exercise_deloaded === true,
      sets: setRows.filter(ss => ss.exerciseLogId === r.id).map(ss => ({
        weightKg: ss.weightKg, reps: ss.reps,
        intensityPct: ss.intensityPct ?? undefined, rpe: ss.rpe ?? undefined, rpeSource: ss.rpeSource ?? undefined,
        plannedReps: ss.plannedReps ?? undefined,
      })),
    }))
  }

  /**
   * The two most recent **real** 1RM estimates per exercise, newest first. These are the pair
   * the strength trend compares (`computeRm1Trend`), from finished, not-deleted, non-deload
   * sessions (#3891).
   *
   * `> 0`, not `IS NOT NULL` (Q-298). A deloaded exercise stores `estimated_1rm = 0` **on purpose**
   * — deload work is submaximal and must not read as a max — so `IS NOT NULL` admitted it as an
   * estimate. That produced a signal pair that contradicted itself, and both halves go to the AI:
   * `oneRmTrendStatus` guards `previous <= 0` and so reported **flat**, while `signals.ts`'s
   * `rm1ChangeKg` (`current - prev`) has no such guard and reported the lifter's **entire 1RM as a
   * gain since last time**. Every sibling query already gated on `> 0`; that one did not.
   *
   * PS-26 widened this from "the previous estimate" to "the two most recent", because the same
   * sentinel was being read as a *current* value one layer up: `/api/weights-summary` took
   * `estimated1rm` from the latest log whatever it was, so an exercise whose last session was a
   * deload published `estimated1rm: 0` beside a real `previousEstimated1rm`, and the strength card
   * rendered that as "−<the whole 1RM> kg" with an empty bar. Measured on the owner's rows: 16 of
   * 34 exercises, every one of them flagged deload.
   *
   * So `latest` here is the most recent estimate that *is* one — not the most recent row.
   *
   * **A baseline estimate is never one half of the pair (#2297).** A baseline session — the first
   * run of each session after a program is built, `phase_type = 'baseline'` since TN-75 — logs one
   * unprescribed set, so its estimate goes through the AMRAP scaling, while every prescribed set is
   * divided back up by its own %1RM. The two are different measurements, and comparing across them
   * read as a decline straight after a rebuild and as the same amount "gained" one session later:
   * the owner's 09-07 → 09-12 window, where every compound "declined" at once.
   *
   * It stays the `latest` value — after a rebuild it is the newest measurement there is, and for a
   * new lifter the only one. What changes is the comparison: a baseline `latest` reports no
   * `previous`, and a prescribed `latest` is compared with the last prescribed estimate before it,
   * reaching past any baseline in between. Those two are like for like by construction, because
   * dividing by the prescription is what makes an estimate phase-independent. No stored value moves.
   */
  async listRecent1rm(userId: string, opts: { forPlan?: boolean } = {}): Promise<Map<string, { latest: number; previous?: number }>> {
    type Row = { exercise_name: string; estimated_1rm: number; is_baseline: boolean; rn: number; rn_kind: number }
    const result = await this.db.execute<Row>(sql`
      SELECT exercise_name, estimated_1rm, is_baseline, rn, rn_kind
      FROM (
        SELECT el.exercise_name, el.estimated_1rm, ${period.wsIsBaselineSession} AS is_baseline,
          -- The same total order in both windows (id breaks a logged_at tie), so the newest
          -- prescribed row is rn=1 and rn_kind=1 at once and can never be paired with itself.
          ROW_NUMBER() OVER (PARTITION BY el.exercise_name ORDER BY el.logged_at DESC, el.id DESC) AS rn,
          ROW_NUMBER() OVER (
            PARTITION BY el.exercise_name, ${period.wsIsBaselineSession}
            ORDER BY el.logged_at DESC, el.id DESC
          ) AS rn_kind
        FROM exercise_logs el
        JOIN workout_sessions ws ON ws.id = el.workout_session_id
        WHERE ws.user_id = ${userId} AND el.estimated_1rm > 0
          -- Second marker, mirroring getLastRealOneRmBatch (LA-96): the estimated_1rm > 0
          -- predicate alone trusts the write-time invariant that a deload stores 0, which
          -- production has broken.
          AND el.exercise_deloaded = false
          AND el.deleted_at IS NULL AND ws.deleted_at IS NULL
          -- #3891: this pair is the lift's strength trend, which feeds the plan. A session still
          -- in progress has not produced an estimate to compare, and a deload session's work is
          -- submaximal. NOT of a null-safe test, so an untagged (NULL phase_type) session stays in.
          AND ws.completed_at IS NOT NULL
          AND NOT ${period.wsIsDeloadSession}
          -- #5102: an empty workout is no point of the trend a plan is made from.
          ${opts.forPlan ? sql`AND ws.phase_type IS DISTINCT FROM ${NO_PROGRAM_PHASE}` : sql``}
      ) ranked
      WHERE rn = 1 OR (NOT is_baseline AND rn_kind = 2)
    `)
    const latest = new Map<string, { value: number; isBaseline: boolean }>()
    const previousPrescribed = new Map<string, number>()
    for (const r of result.rows) {
      if (Number(r.rn) === 1) latest.set(r.exercise_name, { value: r.estimated_1rm, isBaseline: r.is_baseline })
      else previousPrescribed.set(r.exercise_name, r.estimated_1rm)
    }
    // Every exercise with a row has an rn=1 row — ranks are dense from 1 — so iterating `latest`
    // covers them all. A non-baseline rn=1 row is also rn_kind=1, so the rn_kind=2 row is the one
    // before it among the prescribed estimates.
    const out = new Map<string, { latest: number; previous?: number }>()
    for (const [name, l] of latest) {
      const previous = l.isBaseline ? undefined : previousPrescribed.get(name)
      out.set(name, previous == null ? { latest: l.value } : { latest: l.value, previous })
    }
    return out
  }

  async listPrevious1rm(userId: string): Promise<Map<string, number>> {
    const recent = await this.listRecent1rm(userId)
    const out = new Map<string, number>()
    for (const [name, v] of recent) if (v.previous != null) out.set(name, v.previous)
    return out
  }

  // ── Scheduling ─────────────────────────────────────────────────────────────
  async getNextSession(userId: string, timezone = DEFAULT_TZ, activeProgram?: Program): Promise<NextSessionRecommendation> {
    const todayAest = todayInTz(timezone)
    // Fetched alongside the program rather than after it: the common path needs both, and the rest
    // choice gates everything below including the readiness/AI branch, which is the expensive one.
    // A caller that has already read the active program hands it in, so it is not read twice (#5196).
    const [program, restChosen] = await Promise.all([
      activeProgram ?? this.getActiveProgram(userId),
      this.isRestDayChosen(userId, todayAest),
    ])
    if (!program || !program.sessions.length) {
      return { isRestDay: false, reason: 'No active program configured', reminderEnabled: false, reminderTime: null }
    }

    const sessions = [...program.sessions].sort((a, b) => a.position - b.position)
    const schedule = program.schedule
    // Kept separate from `common` on purpose: these two are INPUTS to the ai_dynamic scorer, which
    // destructures named fields and rebuilds its own result. Anything added to `common` would not
    // survive that call, so the scorer is given the reminder pair alone.
    const reminders = {
      reminderEnabled: schedule?.reminderEnabled ?? false,
      reminderTime: schedule?.reminderTime ?? null,
    }
    // Fetch recent workout sessions with their program-session id and stored name: matched by id,
    // name as the fallback (issue 3665, `loggedAsSession`).
    // Only include sessions that have at least one logged exercise — orphaned sessions
    // (opened but no sets logged) would otherwise skew the "most overdue" calculation.
    // #5102: an empty workout never says what is next: not as a session done, not as a day towards a
    // rest day, and not as one of the 30 rows a session is looked for in.
    const recentWsWithName = await this.db.select({
      startedAt:        s.workoutSessions.startedAt,
      sessionName:      s.workoutSessions.sessionName,
      programSessionId: s.workoutSessions.programSessionId,
      phaseType:        s.workoutSessions.phaseType,
      completedAt:      s.workoutSessions.completedAt,
    })
      .from(s.workoutSessions)
      .where(and(
        eq(s.workoutSessions.userId, userId),
        isNull(s.workoutSessions.deletedAt),
        sql`EXISTS (SELECT 1 FROM ${s.exerciseLogs} WHERE ${s.exerciseLogs.workoutSessionId} = ${s.workoutSessions.id} AND ${s.exerciseLogs.deletedAt} IS NULL)`,
        sql`${s.workoutSessions.phaseType} IS DISTINCT FROM ${NO_PROGRAM_PHASE}`,
      ))
      .orderBy(desc(s.workoutSessions.startedAt))
      .limit(30)

    const lastWs = recentWsWithName[0] ?? null

    // Most-overdue session. Issue 3665: matched by `session_id` first, so a renamed session keeps
    // its history; the stored name is the fallback for a row with no id or one from another
    // program (`loggedAsSession`), which is what kept history across a rebuilt program.
    const programSessionIds = new Set(sessions.map(sess => sess.id))
    const sessionLastDone = new Map<string, Date | null>()
    for (const sess of sessions) {
      const ws = recentWsWithName.find(w => loggedAsSession(w, sess, programSessionIds))
      sessionLastDone.set(sess.id, ws?.startedAt ?? null)
    }
    const nextSession = [...sessions].sort((a, b) => {
      const aDate = sessionLastDone.get(a.id)
      const bDate = sessionLastDone.get(b.id)
      if (!aDate && !bDate) return a.position - b.position
      if (!aDate) return -1
      if (!bDate) return 1
      return aDate.getTime() - bDate.getTime()
    })[0]

    // Spread into every recommendation this method returns directly. RV-82 adds the program so a
    // caller need not run `getActiveProgram` — a fixed 5-query composite — a second time in the
    // same request. Every return past this point is after the `!program` guard, so it is never
    // null here.
    //
    // ⚠ The ai_dynamic branch returns the SCORER's object, not this one, so it attaches `program`
    // itself. `program` is optional on the type, so TypeScript cannot catch a path that forgets —
    // `next-session-carries-program.test.ts` covers every return instead.
    //
    // #5196: and, on an automatic program, which session is up (`upNextSessionId`). A branch that names a
    // session of its own says so there.
    const upNext = (id: string) => (program.phaseMode === 'automatic' ? { upNextSessionId: id } : {})
    const common = { ...reminders, program, ...upNext(nextSession.id) }

    // Always show today's actual session first — overrides rest-day rules
    if (lastWs && toAestDay(lastWs.startedAt, timezone) === todayAest) {
      const todaySession = programSessionFor(lastWs, sessions)
      // #5196: a workout counts as today's from its first set. Until it is finished it is still the one up
      // next, and the program's phase is the one it started on (`upNextOpenSince`).
      if (todaySession) return { isRestDay: false, session: todaySession, reason: `Already trained: ${todaySession.name}`, ...common, ...(lastWs.completedAt || program.phaseMode !== 'automatic' ? {} : { upNextSessionId: todaySession.id, upNextOpenSince: lastWs.startedAt }) }
    }

    // BF-84 — a rest day the user CHOSE outranks every inference below it, because it is the one
    // signal here that is a statement rather than a deduction. Before this, the choice lived only
    // in a `localStorage` marker the client re-applied over this route's answer, so refetching
    // `/api/next-session` reverted it and the second device never saw it at all.
    //
    // Deliberately AFTER the already-trained branch: logging a workout is a stronger statement than
    // having said earlier that you would rest, and the row stays put so the choice is still there
    // tomorrow if the session is later deleted.
    if (restChosen) {
      return { isRestDay: true, reason: 'Rest day — you chose to rest today', ...common }
    }

    // ── AI Dynamic mode ────────────────────────────────────────────────────────
    if (program.phaseMode === 'ai_dynamic') {
      const todayIso = todayInTz(timezone)
      // #4251: the muscle-recovery window opens at the user's local midnight seven days back, not at
      // "now minus 7 × 24 h", which cuts a morning session off the oldest day and slips on DST days.
      const from7d = dateStrMidnightInTz(shiftDateStr(todayIso, -7), timezone)
      // Q-489: a calendar day is derived by shifting the date STRING, never by subtracting
      // milliseconds. On a 25-hour DST fall-back day `now − 24h` lands back on today, so the
      // "yesterday" below silently became "today" and dropped a real row from the range.
      const from14dStr = shiftDateStr(todayIso, -14)

      const [muscleAssignmentsMap, ouraRows, moodLog, recentWorkouts, muscleMap, sleepSessions, bodyMetrics, derivedRows, nightTemp, morningCheckin, switchDay] = await Promise.all([
        this.getExerciseMuscleAssignments(
          sessions.flatMap(s => s.exercises.map(e => e.exerciseName)),
        ),
        // #3718: 14 days, for the wear filter of the HRV trend's baseline (as `signals.ts` reads it).
        this.getOuraDaily(userId, from14dStr, todayIso),
        this.getMoodLog(userId, todayIso),
        this.getWorkoutSessionsFrom(userId, from7d),
        // #3774: only the name→muscles mapping is read here (`computeMuscleRecovery`), on every
        // load of the next session, so not every column of the catalogue.
        this.listExerciseMuscleMap(),
        this.listSleepSessions(userId, from14dStr, todayIso),
        this.listBodyMetrics(userId, from14dStr, todayIso),
        this.getOuraDailyDerived(userId, shiftDateStr(todayIso, -1), todayIso),
        // #3077: last night's temperature as readiness v8 takes it, per input and per device — the
        // ring's summary where it has tonight, else Oura's deviation — with that device's own
        // baseline length and centring (TN-18). The ring path reads the same 28 nights as before.
        loadNightTemperature(this, userId, todayIso, timezone),
        this.getDayCheckin(userId, todayIso, 'morning'),
        // #3077: a failed lookup reads as no switch, so the ring's value stands, as before the switch existed.
        // #4548: left as it is. The only thing read from it is `stressHighMinutes`, an input the scorer
        // does not use (TN-34) and no answer carries, so nothing shown or stored here moves with it; a
        // throw would only turn the next-session screen into an error for a value nothing reads.
        this.getOuraCloudSwitchDay(userId).catch(() => null),
      ])

      const ouraToday = ouraRows.find(r => r.date === todayIso) ?? null
      const illnessFlag = latestIllnessFromDerived(derivedRows)?.flag ?? null
      // Daytime stress is a same-day signal, so it must read TODAY's row — not
      // derivedRows[0], which is the earliest (yesterday) since the range is
      // [yesterday, today] ASC-sorted. (Illness above intentionally keeps its
      // latest-available fallback.) Mirrors the readiness route's `find(day === todayIso)`.
      const todayDerived = derivedRows.find(r => r.day === todayIso) ?? null
      // #3077: the ring's daytime stress stands only before the switch day; the source's own
      // high-stress minutes are read for a day the ring has none, as the coach and weekly digest do,
      // through the generic shape (#3875, as #3620 did for those two). Input only: the scorer's
      // stress arm is unwired (TN-34), so no recommendation moves with it.
      const ringStressMinutes = beforeSourceSwitch(todayIso, switchDay) ? todayDerived?.stressHighMinutes ?? null : null
      const sourceStress = ouraToday && !isPreRekey(ouraToday.date) ? ouraDaytimeHighStress([ouraToday])[0] : undefined
      const ouraStressMinutes = sourceStress ? Math.round(sourceStress.minutes) : null
      const stressHighMinutes = ringStressMinutes ?? ouraStressMinutes
      const history: AiDynamicInput['history'] = recentWsWithName.map(w => ({
        sessionName: w.sessionName ?? '',
        programSessionId: w.programSessionId,
        phaseType: w.phaseType,
        startedAt: w.startedAt,
        hasExercises: true,
      }))

      // Sleep trend: recent-3-vs-baseline duration ratio — shared helper, same formula
      // signals.ts uses (One Formula, One Place). AI-dynamic keeps duration semantics:
      // its 0.85 low-sleep threshold was tuned on hours, not score.
      //
      // #3718: with the trends the AI prescription prompt's rest-day rule reads, from the helpers
      // `signals.ts` uses, each with its newest night so the daily check can ask whether it is last
      // night's. HRV leaves low-wear days out of its baseline (this path's inline copy did not).
      const restTrends = restTrendsFromRows(sleepSessions, bodyMetrics, ouraRows, timezone)
      const sleepTrend = restTrends.sleepDuration?.ratio ?? null
      const hrvTrend = restTrends.hrv?.ratio ?? null

      const muscleRecovery = computeMuscleRecovery(recentWorkouts, muscleMap)

      // Live BLE-derived readiness, never Oura's own readiness score (#3000). Computed once and reused for BOTH the scoring engine and
      // the signals block below, so the "Why this?" explain page shows the same number the
      // recommendation was actually computed from (W3 §3.2 — the signals read the dead column).
      // #3824: today's row may still hold a score from before #3778 (release day, before it is
      // recomputed), so its model version rides beside it and the cuts are chosen for its scale.
      const liveReading = liveReadinessReadingForDay(todayIso, derivedRows)
      const liveReadiness = liveReading?.score ?? null
      const liveReadinessModelVersion = liveReading?.modelVersion ?? null

      // Last night's deviation as readiness v8 takes it (#3077): the ring's where it has tonight,
      // else Oura's own. Only TODAY's night counts — a stale night must never feed a deload banner.
      // Computed once and reused for both the scoring engine and the signals block below, so the
      // "Why this?" explain page shows the same numbers the recommendation was actually computed
      // from (Q-105 — previously only the derived boolean `temperatureAlert` reached the UI).
      const tempTonight = nightTemp.nightDate === todayIso ? nightTemp : null
      const temperatureDeviation = tempTonight?.deviationC ?? null
      // Baseline maturity for the elevated-temp deload gate (≥30 nights), counted for the device
      // the deviation came from: the ring's accrued history, or the earlier post-re-key Oura nights.
      const temperatureBaselineDays = tempTonight?.baselineNights ?? 0
      // TN-18. The SAME centring condition the readiness ladder uses, over the same device's
      // trailing deviations — two answers to "is temperature trustworthy" is exactly what produced
      // a 80/100 temperature contributor and a "Body temp elevated" deload banner for one night.
      const temperatureTrusted = tempTonight?.trusted ?? false

      const result = computeAiDynamicNextSession({
        sessions,
        muscleAssignments: muscleAssignmentsMap,
        muscleRecovery,
        history,
        soreMuscles: moodLog?.soreMuscles ?? [],
        // BF-173. Absent on a log written before provenance existed, which the scorer reads as
        // "unknown" and scores the old way — never as "none were suggestions".
        suggestedSoreMuscles: moodLog?.suggestedSoreMuscles ?? null,
        // Live BLE-derived readiness, never the frozen Cloud column (dead since the 2026-07-07
        // re-key — the readiness-graded deloads were unreachable, E2-12).
        readinessScore: liveReadiness,
        readinessModelVersion: liveReadinessModelVersion,
        temperatureDeviation,
        temperatureBaselineDays,
        temperatureTrusted,
        sleepTrend,
        energyLevel: moodLog?.energyLevel ?? null,
        selfReportedSick: resolveSelfReportedSick(moodLog?.bodyState, morningCheckin?.illnessContext),
        hrvTrend,
        illnessFlag,
        stressHighMinutes,
        restTrends,
        timezone,
        ...reminders,
      })

      return {
        ...result,
        // RV-82: the scorer rebuilds its own result from named fields, so `program` cannot ride in
        // on the input — it is attached here, on the one return that is not this method's own.
        program,
        signals: {
          muscleRecovery,
          ouraReadiness: liveReadiness,
          ouraReadinessModelVersion: liveReadinessModelVersion,
          sleepTrend,
          hrvTrend,
          energyLevel: moodLog?.energyLevel ?? null,
          soreMuscles: moodLog?.soreMuscles ?? [],
          // LB-118: the same check-in's provenance the scorer was fed above, so the explain page
          // can tell a suggested tick from a chosen one. Null (not []) = not recorded.
          suggestedSoreMuscles: moodLog?.suggestedSoreMuscles ?? null,
          temperatureDeviation,
          temperatureBaselineDays,
          temperatureAlertThresholdC: TEMP_ALERT_THRESHOLD_C,
          // Surfaced so the "Why this?" explain page can say the alert is SUSPENDED rather than
          // showing a deviation over the threshold beside no alert and looking broken (Q-105's
          // rule: the explain page shows the numbers the recommendation was computed from).
          temperatureTrusted,
        },
      }
    }

    if (schedule?.type === 'weekly' && schedule.days?.length) {
      const dow = todayDayOfWeek(timezone)
      const todayEntry = schedule.days.find(d => d.dayOfWeek === dow)
      if (!todayEntry) {
        // Only show rest day if the user has actually been training recently.
        // Without this, new users (no workouts yet) see "Rest Day" instead of a session prompt.
        const hasTrainedRecently = recentWsWithName.some(ws => {
          const age = Date.now() - ws.startedAt.getTime()
          return age < 7 * 86_400_000
        })
        if (hasTrainedRecently) {
          return { isRestDay: true, reason: 'Rest day — not a scheduled training day', ...common }
        }
        // Fall through to rotation logic below (shows next session)
      } else if (todayEntry.sessionId) {
        const pinned = sessions.find(sess => sess.id === todayEntry.sessionId)
        return pinned
          ? { isRestDay: false, session: pinned, reason: `Scheduled: ${pinned.name}`, ...common, ...upNext(pinned.id) }
          : { isRestDay: false, session: nextSession, reason: `Scheduled day — rotate: ${nextSession.name}`, ...common }
      }
      return { isRestDay: false, session: nextSession, reason: `Scheduled day — rotate: ${nextSession.name}`, ...common }
    }

    // Build a per-day map of the sessions done (for rest-day detection). Keyed by the program
    // session's id when the row is one of them (issue 3665), else by its stored name, so a workout
    // outside the program still counts as a training day as before.
    const recentDays = new Map<string, Set<string>>()
    for (const ws of recentWsWithName) {
      const d = toAestDay(ws.startedAt, timezone)
      if (!recentDays.has(d)) recentDays.set(d, new Set())
      const key = sessions.find(sess => loggedAsSession(ws, sess, programSessionIds))?.id
        ?? (ws.sessionName ? `name:${ws.sessionName.toLowerCase()}` : null)
      if (key) recentDays.get(d)!.add(key)
    }

    // Walk backwards from yesterday. Count consecutive training days and collect
    // which session types were done — stop at the first rest day (cycle boundary).
    const restAfterN = (schedule?.type === 'rotation' && schedule.restAfterN)
      ? schedule.restAfterN
      : sessions.length
    const isDefaultRotation = !(schedule?.type === 'rotation' && schedule.restAfterN)

    let consecutiveDays = 0
    const currentCycleTypes = new Set<string>()
    for (let i = 1; i <= Math.max(restAfterN, sessions.length) + 1; i++) {
      const d = shiftDateStr(todayInTz(timezone), -i)
      const dayData = recentDays.get(d)
      if (dayData && dayData.size > 0) {
        consecutiveDays++
        dayData.forEach(name => currentCycleTypes.add(name))
      } else {
        break
      }
    }

    // Rest if trained restAfterN consecutive days, OR (default mode) completed full cycle.
    // Guard: only show rest day if the user has trained recently — prevents perpetual
    // rest day for users who haven't opened the app in a week or more.
    const hasTrainedRecentlyForRotation = recentWsWithName.some(ws => {
      const age = Date.now() - ws.startedAt.getTime()
      return age < 7 * 86_400_000
    })
    const allSessionsDone = sessions.every(s => currentCycleTypes.has(s.id))
    if (hasTrainedRecentlyForRotation && (consecutiveDays >= restAfterN || (isDefaultRotation && allSessionsDone))) {
      const reason = allSessionsDone
        ? `Rest day — full ${sessions.length}-session cycle complete`
        : `Rest day — ${consecutiveDays} days in a row`
      return { isRestDay: true, reason, ...common }
    }

    if (!lastWs) return { isRestDay: false, session: nextSession, reason: `Starting with ${nextSession.name}`, ...common }

    return { isRestDay: false, session: nextSession, reason: `Next up: ${nextSession.name}`, ...common }
  }

  // ── Body & Activity ────────────────────────────────────────────────────────
  async upsertBodyMetrics(userId: string, metrics: Omit<BodyMetrics, 'id' | 'userId' | 'createdAt'>[], source: HealthSource): Promise<void> {
    if (metrics.length === 0) return
    // #2985: the Oura writers merge across the switch to the Oura API by day (`mergeSet`).
    const ouraCloudFrom = source === 'oura_cloud' || source === 'oura_ble' ? await this.getOuraCloudSwitchDay(userId) : null
    // #5238: steps are not merged by the column ladder. The row is written without them and the count
    // then applied by `applyDaySteps`, both in one transaction.
    // In date order: the insert locks the days first, so two imports sharing some take them the same way round.
    const days = collapseOnConflict(metrics, m => m.date, keepLatestNonNull).sort((a, b) => a.date.localeCompare(b.date))
    const stepWrites = days
      .flatMap(m => m.steps == null ? [] : [{ date: m.date, steps: m.steps, deviceSeen: m.stepsDevice }])
    const timezone = stepWrites.length > 0 ? (await this.getUserById(userId))?.timezone : null
    const write = async (db: Pick<typeof this.db, 'insert' | 'select' | 'execute'>) => {
    // #5238: the account row before the first day row. The step write updates a row a second time, which
    // re-checks its key to the account, and a deletion holds that row while it waits for the days (#5124).
    if (stepWrites.length > 0 && !await lockAccountRow(db as never, userId)) return
    await db.insert(s.bodyMetrics)
      // Health Connect ingest and the sync push both send batches keyed only by `date`; one repeat
      // rejects every metric in the batch (21000). The rank arm keeps a stored value when the
      // incoming one is NULL and every row here shares `source`, so `keepLatestNonNull` is that arm.
      .values(days.map(m => {
        const v = {
          userId, date: m.date,
          weightKg: m.weightKg ?? null, bodyFatPct: m.bodyFatPct ?? null,
          calories: m.calories ?? null, proteinG: m.proteinG ?? null,
          carbsG: m.carbsG ?? null, fatG: m.fatG ?? null,
          steps: null, distanceKm: m.distanceKm ?? null,
          restingHeartRate: m.restingHeartRate ?? null, hrvMs: m.hrvMs ?? null,
          spo2Pct: m.spo2Pct ?? null, waterMl: m.waterMl ?? null,
          activeCalories: (m as BodyMetrics).activeCalories ?? null,
          waistCm: m.waistCm ?? null, chestCm: m.chestCm ?? null, armCm: m.armCm ?? null,
          thighCm: m.thighCm ?? null, hipCm: m.hipCm ?? null, neckCm: m.neckCm ?? null,
          skeletalMusclePct: m.skeletalMusclePct ?? null, fatFreeMassKg: m.fatFreeMassKg ?? null,
          subcutaneousFatPct: m.subcutaneousFatPct ?? null, visceralFatIndex: m.visceralFatIndex ?? null,
          bodyWaterPct: m.bodyWaterPct ?? null, muscleMassKg: m.muscleMassKg ?? null,
          boneMassKg: m.boneMassKg ?? null, proteinPct: m.proteinPct ?? null,
          bmrKcal: m.bmrKcal ?? null, metabolicAge: m.metabolicAge ?? null,
        }
        return { ...v, sourceMap: initialSourceMap(BODY_METRICS_SOURCE_COLS, v, source) }
      }))
      .onConflictDoUpdate({
        target: [s.bodyMetrics.userId, s.bodyMetrics.date],
        set: mergeSet('body_metrics', BODY_METRICS_SOURCE_COLS, source, { ouraCloudFrom }),
      })
    if (stepWrites.length > 0) await applyDaySteps(db, userId, stepWrites, source, { timezone, ouraCloudFrom })
    }
    if (stepWrites.length > 0) await this.db.transaction(write)
    else await write(this.db)
    await this.refreshBodyComp(userId, metrics, source)
  }

  /**
   * Keeps `oura_daily_derived.body_comp` current without the ring rollup, which only runs when
   * Bluetooth data is uploaded and so stopped on 17 Oct when the ring moved to the Oura API.
   * Two triggers, one implementation (`persistBodyCompFromMetrics`):
   *  - a write that carries a weight or body fat re-derives those days, from the stored row, so a
   *    ranked merge that kept an older value is reflected;
   *  - the Oura Cloud ingest, the daily path that still runs, also catches up every day from the
   *    last snapshot on (the days after it), so days missed while nothing ran fill in. A day with no weigh-in writes
   *    nothing, so the last snapshot stands.
   * Never throws: the weigh-in is already saved, and a snapshot failure must not fail its write.
   */
  private async refreshBodyComp(userId: string, metrics: { date: string; weightKg?: number | null; bodyFatPct?: number | null }[], source: HealthSource): Promise<void> {
    try {
      const dates = Array.from(new Set(metrics.filter(m => m.weightKg != null || m.bodyFatPct != null).map(m => m.date)))
      // The catch-up starts the day AFTER the last snapshot: re-deriving that day itself changed
      // nothing but its `updated_at`, and ran the calibration queries, on every Oura Cloud write.
      // A weigh-in on that day arrives through `dates` above, which is how it is still refreshed.
      const latestSnapshotDay = source === 'oura_cloud' ? await oura.getLatestBodyCompDay(this.db, userId) : null
      const fromDay = latestSnapshotDay ? shiftDateStr(latestSnapshotDay, 1) : null
      if (dates.length === 0 && !fromDay) return
      // Read at most once, and only if a pass has a row to persist. A failed read skips the refresh
      // (below) rather than persisting an uncorrected snapshot over a corrected one.
      let calibration: Promise<BodyFatCalibration | null> | undefined
      const loadCalibration = () => (calibration ??= this.getBodyFatCalibration(userId))
      if (dates.length > 0) await oura.persistBodyCompFromMetrics(this.db, userId, loadCalibration, { dates })
      if (fromDay) await oura.persistBodyCompFromMetrics(this.db, userId, loadCalibration, { fromDay })
    } catch (err) {
      errorLog(err, '[body-comp] refresh failed')
    }
  }

  /**
   * #3370 — each day's steps as every other surface reads them: the device total plus the treadmill
   * session's (`dayStepCountsByDate`, #3134), so the steps ladder and the bank agree with
   * achievements. A treadmill-only day counts. Days at zero are dropped, ascending by date.
   */
  private async dayStepTotals(userId: string, from: string, to: string): Promise<{ date: string; steps: number }[]> {
    const [metrics, activities] = await Promise.all([
      this.db.select({ date: s.bodyMetrics.date, steps: s.bodyMetrics.steps }).from(s.bodyMetrics)
        .where(and(
          eq(s.bodyMetrics.userId, userId),
          gte(s.bodyMetrics.date, from),
          lte(s.bodyMetrics.date, to),
          gt(s.bodyMetrics.steps, 0),
          isNull(s.bodyMetrics.deletedAt),
        )),
      this.db.select({ date: s.activityLogs.date, activityType: s.activityLogs.activityType, steps: s.activityLogs.steps })
        .from(s.activityLogs)
        .where(and(
          eq(s.activityLogs.userId, userId),
          gte(s.activityLogs.date, from),
          lte(s.activityLogs.date, to),
          gt(s.activityLogs.steps, 0),
          isNull(s.activityLogs.deletedAt),
        )),
    ])
    return [...dayStepCountsByDate(
      metrics.map(r => ({ date: String(r.date), steps: r.steps == null ? null : Number(r.steps) })),
      activities.map(r => ({ date: String(r.date), activityType: r.activityType, steps: r.steps == null ? null : Number(r.steps) })),
    )]
      .filter(([, steps]) => steps > 0)
      .map(([date, steps]) => ({ date, steps }))
      .sort((x, y) => x.date.localeCompare(y.date))
  }

  /**
   * RV-63 — the dates on which a nightly sleep duration was RECORDED, for the collection replay.
   *
   * It selects only the date and applies the `> 0` predicate in SQL, so the width no longer grows
   * with the schema (the route once read `listSleepSessions` in full, 25 columns, to take one field).
   * `/api/collection` derives its step days from `listStepTotals`, so the route reads steps once.
   * The predicate is "recorded", not "above a bar" — see `ladder.ts`: only 35 of the owner's 130
   * step-days reach 8,000, so a threshold would decay the ladder most weeks.
   */
  async listSleepDayKeys(userId: string, from: string, to: string): Promise<string[]> {
    const rows = await this.db.select({ date: s.sleepSessions.date }).from(s.sleepSessions)
      .where(and(
        eq(s.sleepSessions.userId, userId),
        gte(s.sleepSessions.date, from),
        lte(s.sleepSessions.date, to),
        gt(s.sleepSessions.durationHours, 0),
        isNull(s.sleepSessions.deletedAt),   // issue 2606: a removed night is not a night
      ))
      .orderBy(desc(s.sleepSessions.date))
    return rows.map(r => r.date)
  }

  /** PS-49 — per-day step totals for the Ranger's bank. */
  async listStepTotals(userId: string, from: string, to: string): Promise<{ date: string; steps: number }[]> {
    return this.dayStepTotals(userId, from, to)
  }

  /** PS-49 — days with at least one live food log (a Health cat point). */
  async listFoodLogDayKeys(userId: string, from: string, to: string): Promise<string[]> {
    const rows = await this.db.selectDistinct({ date: s.foodLogs.date }).from(s.foodLogs)
      .where(and(
        eq(s.foodLogs.userId, userId),
        gte(s.foodLogs.date, from),
        lte(s.foodLogs.date, to),
        isNull(s.foodLogs.deletedAt),
      ))
    return rows.map(r => String(r.date))
  }

  /** PS-49 — days with a recorded weight (a Health cat point). */
  async listWeightDayKeys(userId: string, from: string, to: string): Promise<string[]> {
    const rows = await this.db.select({ date: s.bodyMetrics.date }).from(s.bodyMetrics)
      .where(and(
        eq(s.bodyMetrics.userId, userId),
        gte(s.bodyMetrics.date, from),
        lte(s.bodyMetrics.date, to),
        isNotNull(s.bodyMetrics.weightKg),
        isNull(s.bodyMetrics.deletedAt),
      ))
    return rows.map(r => r.date)
  }

  /** #2085 — sessions per day for the Rogue's bank. Counted in SQL, so the read stays a date and a
   *  number however wide `activity_logs` grows (RV-63). Which types count is the engine's call
   *  (`CARDIO_ACTIVITY_TYPES`), passed in rather than restated here. */
  async listCardioSessionCounts(
    userId: string, from: string, to: string, activityTypes: readonly string[],
  ): Promise<{ date: string; sessions: number }[]> {
    if (activityTypes.length === 0) return []
    const rows = await this.db.select({ date: s.activityLogs.date, sessions: sql<number>`count(*)::int` })
      .from(s.activityLogs)
      .where(and(
        eq(s.activityLogs.userId, userId),
        gte(s.activityLogs.date, from),
        lte(s.activityLogs.date, to),
        inArray(s.activityLogs.activityType, [...activityTypes]),
        isNull(s.activityLogs.deletedAt),
      ))
      .groupBy(s.activityLogs.date)
      .orderBy(asc(s.activityLogs.date))
    return rows.map(r => ({ date: String(r.date), sessions: Number(r.sessions) }))
  }

  async listBodyMetrics(userId: string, from: string, to: string): Promise<BodyMetrics[]> {
    const rows = await this.db.select().from(s.bodyMetrics)
      .where(and(
        eq(s.bodyMetrics.userId, userId),
        gte(s.bodyMetrics.date, from),
        lte(s.bodyMetrics.date, to),
        isNull(s.bodyMetrics.deletedAt),
      ))
      .orderBy(desc(s.bodyMetrics.date))
    return rows.map(r => ({
      id: r.id, userId: r.userId, date: r.date,
      weightKg: r.weightKg ?? undefined, bodyFatPct: r.bodyFatPct ?? undefined,
      bodyFatSource: r.sourceMap?.body_fat_pct ?? undefined,
      calories: r.calories ?? undefined, proteinG: r.proteinG ?? undefined,
      carbsG: r.carbsG ?? undefined, fatG: r.fatG ?? undefined,
      steps: r.steps ?? undefined, stepsSource: r.sourceMap?.steps ?? undefined, distanceKm: r.distanceKm ?? undefined,
      stepsDevice: r.sourceMap?.steps_device != null ? Number(r.sourceMap.steps_device) : undefined,
      restingHeartRate: r.restingHeartRate ?? undefined,
      hrvMs: r.hrvMs ?? undefined,
      hrvSource: r.sourceMap?.hrv_ms ?? undefined,
      hrvMethod: nightHrvMethodFromProvenance(r.sourceMap),
      restingHeartRateSource: r.sourceMap?.resting_heart_rate ?? undefined,
      spo2Pct: r.spo2Pct ?? undefined,
      spo2Source: r.sourceMap?.spo2_pct ?? undefined,
      waterMl: r.waterMl ?? undefined,
      activeCalories: r.activeCalories ?? undefined,
      waistCm: r.waistCm ?? undefined, chestCm: r.chestCm ?? undefined, armCm: r.armCm ?? undefined,
      thighCm: r.thighCm ?? undefined, hipCm: r.hipCm ?? undefined, neckCm: r.neckCm ?? undefined,
      skeletalMusclePct: r.skeletalMusclePct ?? undefined, fatFreeMassKg: r.fatFreeMassKg ?? undefined,
      subcutaneousFatPct: r.subcutaneousFatPct ?? undefined, visceralFatIndex: r.visceralFatIndex ?? undefined,
      bodyWaterPct: r.bodyWaterPct ?? undefined, muscleMassKg: r.muscleMassKg ?? undefined,
      boneMassKg: r.boneMassKg ?? undefined, proteinPct: r.proteinPct ?? undefined,
      bmrKcal: r.bmrKcal ?? undefined, metabolicAge: r.metabolicAge ?? undefined,
      createdAt: r.createdAt,
    }))
  }

  async listBudgetBodyMetrics(userId: string, from: string, to: string): Promise<BudgetBodyMetric[]> {
    // `listBodyMetrics`' rows (same owner, range, tombstone and order) cut to what the budget reads (#4480).
    const rows = await this.db
      .select({
        date: s.bodyMetrics.date, weightKg: s.bodyMetrics.weightKg, bodyFatPct: s.bodyMetrics.bodyFatPct,
        bodyFatSource: sql<string | null>`${s.bodyMetrics.sourceMap}->>'body_fat_pct'`,
        steps: s.bodyMetrics.steps,
      })
      .from(s.bodyMetrics)
      .where(and(
        eq(s.bodyMetrics.userId, userId),
        gte(s.bodyMetrics.date, from),
        lte(s.bodyMetrics.date, to),
        isNull(s.bodyMetrics.deletedAt),
      ))
      .orderBy(desc(s.bodyMetrics.date))
    return rows.map(r => ({
      date: r.date, weightKg: r.weightKg ?? undefined, bodyFatPct: r.bodyFatPct ?? undefined,
      bodyFatSource: r.bodyFatSource ?? undefined, steps: r.steps ?? undefined,
    }))
  }

  async getBodyMetricsBaseline(userId: string): Promise<{ weightKg: number | null; bodyFatPct: number | null }> {
    const [weightRow] = await this.db
      .select({ weightKg: s.bodyMetrics.weightKg })
      .from(s.bodyMetrics)
      .where(and(eq(s.bodyMetrics.userId, userId), isNotNull(s.bodyMetrics.weightKg), isNull(s.bodyMetrics.deletedAt)))
      .orderBy(asc(s.bodyMetrics.date)).limit(1)
    const [bfRow] = await this.db
      .select({ bodyFatPct: s.bodyMetrics.bodyFatPct })
      .from(s.bodyMetrics)
      .where(and(eq(s.bodyMetrics.userId, userId), isNotNull(s.bodyMetrics.bodyFatPct), isNull(s.bodyMetrics.deletedAt)))
      .orderBy(asc(s.bodyMetrics.date)).limit(1)
    return { weightKg: weightRow?.weightKg ?? null, bodyFatPct: bfRow?.bodyFatPct ?? null }
  }

  // ── Direct-BLE scale ─────────────────────────────────────────────────────────
  async getMostRecentConfirmedWeightKg(userId: string): Promise<number | null> {
    const [row] = await this.db
      .select({ weightKg: s.bodyMetrics.weightKg })
      .from(s.bodyMetrics)
      .where(and(eq(s.bodyMetrics.userId, userId), isNotNull(s.bodyMetrics.weightKg), isNull(s.bodyMetrics.deletedAt)))
      .orderBy(desc(s.bodyMetrics.date)).limit(1)
    return row?.weightKg ?? null
  }

  async insertScaleRawSample(userId: string, sample: ScaleRawSampleInput): Promise<{ id: number }> {
    // PS-33 / LA-71: one archive row per (user, timestamp, raw bytes), held by the unique index
    // `scale_raw_samples_user_measured_raw_uq` (migration 202610071236). It replaced a
    // select-then-insert pre-check, which two simultaneous posts of the same bytes could both pass.
    //
    // A re-send returns the EXISTING id rather than skipping, and that matters: the caller stages a
    // pending reading and the client confirms it by the id this returns. The existing row is left
    // exactly as it is — its status included — as the pre-check left it.
    //
    // **The conflict target is deliberately omitted.** `ON CONFLICT (user_id, measured_at, raw_hex)`
    // errors outright when no matching index exists, and the migration that builds it refuses to
    // run (and is retried every boot) if it ever finds duplicates that disagree on status. A bare
    // `ON CONFLICT DO NOTHING` degrades to "no dedup" there instead of failing every weigh-in.
    const [row] = await this.db.insert(s.scaleRawSamples)
      .values({
        userId, measuredAt: sample.measuredAt, rawHex: sample.rawHex,
        decoded: sample.decoded, status: sample.status,
      })
      .onConflictDoNothing()
      .returning({ id: s.scaleRawSamples.id })
    if (row) return { id: row.id }

    // A conflict means the other row is committed (ON CONFLICT waits out an in-flight writer), and
    // this is a new statement with a new snapshot under READ COMMITTED, so it sees that row.
    const [existing] = await this.db
      .select({ id: s.scaleRawSamples.id })
      .from(s.scaleRawSamples)
      .where(and(
        eq(s.scaleRawSamples.userId, userId),
        eq(s.scaleRawSamples.measuredAt, sample.measuredAt),
        eq(s.scaleRawSamples.rawHex, sample.rawHex),
      ))
      .orderBy(asc(s.scaleRawSamples.id))
      .limit(1)
    if (!existing) throw new Error('insertScaleRawSample: insert conflicted but no matching row was found')
    return { id: existing.id }
  }

  async getConfirmedScaleTrendForDate(userId: string, date: string): Promise<{ weightKg: number } | null> {
    const [row] = await this.db
      .select({ weightKg: s.bodyMetrics.weightKg })
      .from(s.bodyMetrics)
      .where(and(
        eq(s.bodyMetrics.userId, userId),
        eq(s.bodyMetrics.date, date),
        sql`${s.bodyMetrics.sourceMap}->>'weight_kg' = 'scale_ble'`,
      ))
      .limit(1)
    // The source_map filter is what makes the null meaningful: a row whose weight came from
    // `manual` is not a scale trend and must read as absent, so the rank merge keeps owning that
    // case rather than this comparison second-guessing it.
    return row?.weightKg != null ? { weightKg: row.weightKg } : null
  }

  async listConfirmedScaleSamplesForDate(userId: string, date: string, tz: string): Promise<ScalePendingSample[]> {
    const start = dateStrMidnightInTz(date, tz)
    const end = dateStrMidnightInTz(shiftDateStr(date, 1), tz)
    const rows = await this.db.select({
      id: s.scaleRawSamples.id, measuredAt: s.scaleRawSamples.measuredAt, decoded: s.scaleRawSamples.decoded,
    })
      .from(s.scaleRawSamples)
      .where(and(
        eq(s.scaleRawSamples.userId, userId),
        eq(s.scaleRawSamples.status, 'confirmed'),
        gte(s.scaleRawSamples.measuredAt, start),
        lt(s.scaleRawSamples.measuredAt, end),
      ))
      .orderBy(asc(s.scaleRawSamples.measuredAt))
    return rows.map(r => ({ id: r.id, measuredAt: r.measuredAt, decoded: r.decoded as Record<string, unknown> | null }))
  }

  async listRecentDismissedScaleSamples(userId: string, limit: number): Promise<ScalePendingSample[]> {
    const rows = await this.db.select({
      id: s.scaleRawSamples.id, measuredAt: s.scaleRawSamples.measuredAt, decoded: s.scaleRawSamples.decoded,
    })
      .from(s.scaleRawSamples)
      .where(and(eq(s.scaleRawSamples.userId, userId), eq(s.scaleRawSamples.status, 'dismissed')))
      // Newest first, and that ordering is the feature rather than a convention. In the lockout
      // this exists for, the readings at the top ARE the locked-out user's — the scale is mostly
      // theirs, so the most recent declines are the ones that were wrongly declined.
      .orderBy(desc(s.scaleRawSamples.measuredAt))
      .limit(limit)
    return rows.map(r => ({ id: r.id, measuredAt: r.measuredAt, decoded: r.decoded as Record<string, unknown> | null }))
  }

  async listPendingScaleSamples(userId: string): Promise<ScalePendingSample[]> {
    const rows = await this.db.select({
      id: s.scaleRawSamples.id, measuredAt: s.scaleRawSamples.measuredAt, decoded: s.scaleRawSamples.decoded,
    })
      .from(s.scaleRawSamples)
      .where(and(eq(s.scaleRawSamples.userId, userId), eq(s.scaleRawSamples.status, 'pending')))
      .orderBy(desc(s.scaleRawSamples.measuredAt))
    return rows.map(r => ({ id: r.id, measuredAt: r.measuredAt, decoded: r.decoded as Record<string, unknown> | null }))
  }

  async confirmScaleSample(userId: string, id: number): Promise<ScalePendingSample | null> {
    const [row] = await this.db.update(s.scaleRawSamples)
      .set({ status: 'confirmed' })
      // LA-108: a DISMISSED row is claimable too, not just a pending one. Dismissed is a decision
      // the app made — or a tap the owner made — and until this it was final: the row could never
      // be confirmed, so nothing re-anchored `getMostRecentConfirmedWeightKg`, so every later
      // reading fell outside the band as well. Still narrow on purpose — an ALREADY-CONFIRMED row
      // stays excluded, or claiming one twice would re-apply it to body_metrics.
      .where(and(
        eq(s.scaleRawSamples.id, id),
        eq(s.scaleRawSamples.userId, userId),
        inArray(s.scaleRawSamples.status, ['pending', 'dismissed']),
      ))
      .returning({ id: s.scaleRawSamples.id, measuredAt: s.scaleRawSamples.measuredAt, decoded: s.scaleRawSamples.decoded })
    if (!row) return null
    return { id: row.id, measuredAt: row.measuredAt, decoded: row.decoded as Record<string, unknown> | null }
  }

  async dismissScaleSample(userId: string, id: number): Promise<boolean> {
    const result = await this.db.update(s.scaleRawSamples)
      .set({ status: 'dismissed' })
      .where(and(eq(s.scaleRawSamples.id, id), eq(s.scaleRawSamples.userId, userId), eq(s.scaleRawSamples.status, 'pending')))
      .returning({ id: s.scaleRawSamples.id })
    return result.length > 0
  }

  /**
   * A logged activity's calorie estimate, derived here because it cannot be derived anywhere else.
   *
   * Every writer stored `calories_burned` as null (Q-230), two of them behind a comment asserting
   * the server computed it — nothing did, so the column was empty forever and only the Body tab's
   * aggregate, which recomputes the same estimate from the same inputs, ever showed a number.
   *
   * It has to be server-side: `estWorkoutKcal` reads its MET table through `lib/oura-models/
   * constants`, which resolves files with `node:path`. Importing it into a client component drags
   * `node:path` into the browser bundle and fails the build — that is how the first attempt at this
   * was caught, and it is why the fix lives in the one function both the web route and the outbox's
   * `pushMutations` branch already call rather than at each save site.
   *
   * Only ever fills a missing value. A caller that supplies its own kcal keeps it.
   */
  private async deriveActivityKcal(userId: string, activityType: string, durationMin: number | null): Promise<number | null> {
    if (durationMin == null || !(durationMin > 0)) return null
    const [user, weightRow] = await Promise.all([
      this.getUserById(userId),
      this.db.select({ weightKg: s.bodyMetrics.weightKg })
        .from(s.bodyMetrics)
        .where(and(eq(s.bodyMetrics.userId, userId), isNotNull(s.bodyMetrics.weightKg), isNull(s.bodyMetrics.deletedAt)))
        .orderBy(desc(s.bodyMetrics.date)).limit(1),
    ])
    const ageYears = ageFromDob(user?.dateOfBirth ?? null, new Date())
    const weightKg = weightRow[0]?.weightKg ?? null
    const sex = user?.sex === 'male' || user?.sex === 'female' ? user.sex : null
    if (ageYears == null || weightKg == null || sex == null) return null
    // Same estimator, same 'moderate' intensity as computeActiveEnergy — a row and the day's total
    // must not disagree about one walk.
    const kcal = estWorkoutKcal({
      durationMin, ageYears, weightKg, sex,
      activityId: ouraIdForActivityType(activityType), intensity: 'moderate',
    })
    if (kcal == null) return null
    // The wire schema declares caloriesBurned .positive(); a rounded-to-zero estimate must stay null.
    const rounded = Math.round(kcal)
    return rounded > 0 ? rounded : null
  }

  async saveActivityLog(userId: string, log: Omit<ActivityLog, 'id' | 'userId' | 'createdAt'> & { id?: string }, opts?: { overwrite?: boolean; tz?: string; pastTombstone?: boolean }): Promise<ActivityLog> {
    const { id, ...data } = log
    const caloriesBurned = data.caloriesBurned ?? await this.deriveActivityKcal(userId, data.activityType, data.durationMin ?? null)
    // Q-307: pace was read from the column and never derived, so it was absent on 32 of 39 logs
    // that carried both inputs — a client either sends it or leaves it null forever. Same shape as
    // caloriesBurned above: derive server-side when the client didn't supply one, from the two
    // fields that are already present far more often than pace is. Through the clients' own rule
    // (#3120): slower than MAX_PACE_SEC_PER_KM stores no pace, rather than filling back in the one
    // a client deliberately left out.
    const avgPaceSecPerKm = data.avgPaceSecPerKm
      ?? (data.durationMin != null && data.distanceKm != null
        ? averagePaceSecPerKm(data.distanceKm, data.durationMin * 60) ?? null
        : null)
    const values = {
      ...(id ? { id } : {}),
      userId, date: data.date, activityType: data.activityType, title: data.title,
      startTime: data.startTime ?? null, endTime: data.endTime ?? null,
      durationMin: data.durationMin ?? null, distanceKm: data.distanceKm ?? null,
      caloriesBurned,
      avgHr: data.avgHr ?? null, maxHr: data.maxHr ?? null,
      steps: data.steps ?? null,
      notes: data.notes ?? null,
      routePolyline: data.routePolyline ?? null,
      splits: data.splits ?? null,
      bestEfforts: data.bestEfforts ?? null,
      paceSeries: data.paceSeries ?? null,
      avgPaceSecPerKm,
      elevationGainM: data.elevationGainM ?? null,
      elevationLossM: data.elevationLossM ?? null,
      elevationProfile: data.elevationProfile ?? null,
      cadenceSpm: data.cadenceSpm ?? null,
      cadenceSeries: data.cadenceSeries ?? null,
      cadenceSource: data.cadenceSource ?? null,
      segments: data.segments ?? null,
    }

    if (opts?.overwrite) {
      // #3859: look the id up for any user, so another user's id is refused rather than
      // falling through to an insert that dies on the primary key.
      const [before] = id
        ? await this.db.select({ userId: s.activityLogs.userId, date: s.activityLogs.date, deletedAt: s.activityLogs.deletedAt })
            .from(s.activityLogs).where(eq(s.activityLogs.id, id)).limit(1)
        : []
      if (before && before.userId !== userId) throw new Error('Activity log not found')
      // #5256: a deleted activity takes no write, and no clash is cleared for it.
      if (before?.deletedAt) throw new ActivityDeletedError()
      // Outbox replay: the user's own explicit save wins (last-write-wins), and the
      // updated_at bump makes the merge visible to getSyncDelta. activity_logs has two
      // unique constraints — the PK on `id` and a partial index on
      // (user_id, date, start_time) WHERE start_time IS NOT NULL. If another source
      // (Health Connect / Oura) already logged an activity at this minute, an id-only
      // conflict target throws a duplicate-key error, which strands the mutation in
      // the client outbox forever. When start_time is present, target the
      // natural-identity index so a same-minute collision merges instead of failing.
      const set = {
        title: values.title,
        activityType: values.activityType,
        startTime: values.startTime, endTime: values.endTime,
        durationMin: values.durationMin, distanceKm: values.distanceKm,
        caloriesBurned: values.caloriesBurned,
        avgHr: values.avgHr, maxHr: values.maxHr,
        steps: values.steps,
        notes: values.notes,
        routePolyline: values.routePolyline,
        splits: values.splits,
        bestEfforts: values.bestEfforts,
        paceSeries: values.paceSeries,
        avgPaceSecPerKm: values.avgPaceSecPerKm,
        elevationGainM: values.elevationGainM,
        elevationLossM: values.elevationLossM,
        elevationProfile: values.elevationProfile,
        cadenceSpm: values.cadenceSpm,
        cadenceSeries: values.cadenceSeries,
        cadenceSource: values.cadenceSource,
        segments: values.segments,
        updatedAt: new Date(),
      }
      if (before) {
        // #3859: an edit to a row that already exists updates it by id. The natural-key upsert
        // below found no conflict when the edit moved the date, so its insert hit the primary key
        // and the mutation dead-lettered; and the id-keyed branch never set `date` at all, so an
        // untimed date move silently stayed on the old day.
        //
        // Moving onto the minute of a DIFFERENT LIVE row of the user's is refused, not merged. Both
        // rows have their own id, which devices and prescribed runs point at, so a merge would
        // have to delete one of them.
        //
        // #4311: a clash with a TOMBSTONE is not refused. The unique index covers tombstones, but
        // the person cannot see one, so the refusal named an activity that was not there and Preview
        // set the edit aside after 5 tries. The tombstone's `start_time` is cleared in the same
        // transaction and the edit then lands. The index is partial (`WHERE start_time IS NOT NULL`),
        // so a NULL start time is outside it: the cleared row can never clash with anything, now or
        // when it is next written, whereas shifting it to another minute could hit a third row.
        // `updated_at` is bumped so the change reaches every device.
        const updated = await this.db.transaction(async x => {
          await lockAccountRow(x as never, userId) // #5124: two of the person’s rows may be written
          if (data.startTime) {
            const [clash] = await x.select({ id: s.activityLogs.id, deletedAt: s.activityLogs.deletedAt })
              .from(s.activityLogs)
              .where(and(
                eq(s.activityLogs.userId, userId),
                eq(s.activityLogs.date, data.date),
                eq(s.activityLogs.startTime, data.startTime),
                ne(s.activityLogs.id, id!),
              )).limit(1)
            if (clash && !clash.deletedAt) throw new Error(activityClashMessage(data.date, data.startTime))
            if (clash) {
              // Only while it is still a tombstone holding this minute. An import may have revived it
              // since the read, or a save without the account lock (the web create) may have cleared
              // it and taken the minute. Either way the minute is a live row's now, and the edit is
              // refused like any live clash (the push retries).
              const cleared = await x.update(s.activityLogs)
                .set({ startTime: null, updatedAt: new Date() })
                .where(and(
                  eq(s.activityLogs.id, clash.id),
                  eq(s.activityLogs.userId, userId),
                  eq(s.activityLogs.startTime, data.startTime),
                  isNotNull(s.activityLogs.deletedAt),
                ))
                .returning({ id: s.activityLogs.id })
              if (cleared.length !== 1) throw new Error(activityClashMessage(data.date, data.startTime))
            }
          }
          const written = await x.update(s.activityLogs)
            .set({ ...set, date: values.date })
            .where(and(eq(s.activityLogs.id, id!), eq(s.activityLogs.userId, userId), isNull(s.activityLogs.deletedAt)))
            .returning()
          // Deleted between the read above and this write: thrown here so a cleared clash rolls back.
          if (!written.length) throw new ActivityDeletedError()
          return written
        })
        if (updated.length !== 1) throw new Error('Activity log not found')
        await this.dropZoneMinutesForActivityDates(userId, [before.date, updated[0].date], opts?.tz)
        return this.rowToActivityLog(updated[0])
      }
      const [r] = data.startTime
        ? await this.db.transaction(async x => {
          await lockAccountRow(x as never, userId) // #5124: two of the person’s rows may be written
          // #5264. A new activity never takes a deleted one's row and id: a queued save of the old
          // one, sent afterwards, names that id and would overwrite the new one, route included. The
          // tombstone gives up its minute instead, as an edit (#4311) and a web create (#5012) do.
          // DV-19 asked that the new activity not be born deleted and that it reach every device:
          // it is its own live row, and the tombstone's bumped `updated_at` takes the old one away.
          await x.update(s.activityLogs)
            .set({ startTime: null, updatedAt: new Date() })
            .where(and(
              eq(s.activityLogs.userId, userId),
              eq(s.activityLogs.date, data.date),
              eq(s.activityLogs.startTime, data.startTime!),
              isNotNull(s.activityLogs.deletedAt),
            ))
          return x.insert(s.activityLogs).values(values).onConflictDoUpdate({
            target: [s.activityLogs.userId, s.activityLogs.date, s.activityLogs.startTime],
            targetWhere: isNotNull(s.activityLogs.startTime),
            // #5012. A new id never overwrites a live activity logged in the app. It still takes over
            // a live Health Connect import (#3044), and an edit of the same id goes through. A row
            // deleted since the statement above takes nothing: the push is retried.
            setWhere: sql`(${s.activityLogs.externalSource} IS NOT NULL AND ${s.activityLogs.deletedAt} IS NULL) OR ${s.activityLogs.id} = excluded.id`,
            set: {
              ...set,
              // #3044. An in-app save landing on a Health Connect row's minute makes it the in-app
              // log: without this it kept Health Connect's id, so the next sync rewrote it with
              // Health Connect's times and the sweep deleted it once that session went. An edit to
              // the row itself (the same id) keeps its source.
              externalSource: sql`CASE WHEN ${s.activityLogs.id} = excluded.id THEN ${s.activityLogs.externalSource} ELSE NULL END`,
              externalId: sql`CASE WHEN ${s.activityLogs.id} = excluded.id THEN ${s.activityLogs.externalId} ELSE NULL END`,
            },
          }).returning()
        })
        : await this.db.insert(s.activityLogs).values(values).onConflictDoUpdate({
            target: s.activityLogs.id,
            set,
            setWhere: eq(s.activityLogs.userId, userId),
          }).returning()
      if (!r && data.startTime) {
        const existing = await this.activityLogAt(userId, data.date, data.startTime)
        if (existing && sameActivity(log, existing)) return existing
        throw new Error(activityClashMessage(data.date, data.startTime))
      }
      await this.dropZoneMinutesForActivityDates(userId, [r?.date ?? data.date], opts?.tz)
      return this.rowToActivityLog(r)
    }

    // Default (web create, Health Connect ingest): first-write-wins — an external
    // re-ingest must not clobber a row the user may have edited.
    // #5012, the in-app create only: the minute index covers tombstones, so a new activity at a
    // deleted one's minute was answered with the deleted row. Its start time is cleared, as an edit
    // does (#4311). An import must not pass this, or a deleted session comes back.
    if (opts?.pastTombstone && data.startTime) {
      await this.db.update(s.activityLogs)
        .set({ startTime: null, updatedAt: new Date() })
        .where(and(
          eq(s.activityLogs.userId, userId),
          eq(s.activityLogs.date, data.date),
          eq(s.activityLogs.startTime, data.startTime),
          isNotNull(s.activityLogs.deletedAt),
        ))
    }
    const [r] = await this.db.insert(s.activityLogs)
      .values(values)
      .onConflictDoNothing()
      .returning()
    // #3850: a log stored for a past day (a Health Connect or source import, or a late manual entry).
    if (r) await this.dropZoneMinutesForActivityDates(userId, [r.date], opts?.tz)

    if (!r) {
      const [existing] = await this.db.select().from(s.activityLogs)
        .where(and(
          eq(s.activityLogs.userId, userId),
          eq(s.activityLogs.date, data.date),
          data.startTime
            ? eq(s.activityLogs.startTime, data.startTime)
            : isNull(s.activityLogs.startTime),
        ))
        .limit(1)
      return this.rowToActivityLog(existing)
    }
    return this.rowToActivityLog(r)
  }

  private async activityLogAt(userId: string, date: string, startTime: string): Promise<ActivityLog | null> {
    const [row] = await this.db.select().from(s.activityLogs)
      // Live only: a deleted row is never the answer to a save (#5264).
      .where(and(eq(s.activityLogs.userId, userId), eq(s.activityLogs.date, date), eq(s.activityLogs.startTime, startTime), isNull(s.activityLogs.deletedAt)))
      .limit(1)
    return row ? this.rowToActivityLog(row) : null
  }

  private rowToActivityLog(r: typeof s.activityLogs.$inferSelect): ActivityLog {
    return {
      id: r.id, userId: r.userId, date: r.date, activityType: r.activityType, title: r.title,
      startTime: r.startTime ?? undefined, endTime: r.endTime ?? undefined,
      durationMin: r.durationMin ?? undefined, distanceKm: r.distanceKm ?? undefined,
      caloriesBurned: r.caloriesBurned ?? undefined,
      avgHr: r.avgHr ?? undefined, maxHr: r.maxHr ?? undefined,
      steps: r.steps ?? undefined,
      notes: r.notes ?? undefined,
      routePolyline: r.routePolyline ?? undefined,
      splits: r.splits ?? undefined,
      bestEfforts: r.bestEfforts ?? undefined,
      paceSeries: r.paceSeries ?? undefined,
      avgPaceSecPerKm: r.avgPaceSecPerKm ?? undefined,
      elevationGainM: r.elevationGainM ?? undefined,
      elevationLossM: r.elevationLossM ?? undefined,
      elevationProfile: r.elevationProfile ?? undefined,
      cadenceSpm: r.cadenceSpm ?? undefined,
      cadenceSeries: r.cadenceSeries ?? undefined,
      cadenceSource: r.cadenceSource ?? undefined,
      segments: r.segments ?? undefined,
      ...(r.externalSource ? { externalSource: r.externalSource } : {}),
      createdAt: r.createdAt,
    }
  }

  async listExerciseLibrary(): Promise<ExerciseLibraryEntry[]> {
    // Kept unfiltered: exercise_library is global (shared across users), and other consumers of
    // this list (digests, history, muscle-map lookups) resolve metadata for exercises another
    // user may still have logged or configured — a data migration merging one owner's history
    // doesn't retire the catalogue entry for everyone. `mergedInto` is exposed so the exercise
    // PICKER specifically can filter it out (Q-26) without narrowing this shared method.
    const rows = await this.db.select().from(s.exerciseLibrary).orderBy(asc(s.exerciseLibrary.name))
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      muscles: (r.muscles as MuscleAssignment[]) ?? [],
      equipment: r.equipment ?? [],
      instructions: r.instructions ?? undefined,
      exerciseType: (r.exerciseType as ExerciseType) ?? 'weighted',
      mergedInto: r.mergedInto ?? undefined,
    }))
  }

  async listExerciseMuscleMap(): Promise<Pick<ExerciseLibraryEntry, 'name' | 'muscles'>[]> {
    const rows = await this.db
      .select({ name: s.exerciseLibrary.name, muscles: s.exerciseLibrary.muscles })
      .from(s.exerciseLibrary)
      // The same order as `listExerciseLibrary`: readers key this by lower-cased name and keep the
      // last entry, so two names differing only in case must resolve the same way from either read.
      .orderBy(asc(s.exerciseLibrary.name))
    return rows.map(r => ({ name: r.name, muscles: (r.muscles as MuscleAssignment[]) ?? [] }))
  }

  async listExerciseNameTypes(): Promise<Pick<ExerciseLibraryEntry, 'name' | 'exerciseType'>[]> {
    const rows = await this.db
      .select({ name: s.exerciseLibrary.name, exerciseType: s.exerciseLibrary.exerciseType })
      .from(s.exerciseLibrary)
      // Same rows (unfiltered, global) and same order as `listExerciseLibrary`, and the same
      // 'weighted' default, so a reader that keys by name resolves every name identically.
      .orderBy(asc(s.exerciseLibrary.name))
    return rows.map(r => ({ name: r.name, exerciseType: (r.exerciseType as ExerciseType) ?? 'weighted' }))
  }

  async listExerciseEquipment(): Promise<Pick<ExerciseLibraryEntry, 'name' | 'equipment'>[]> {
    const rows = await this.db
      .select({ name: s.exerciseLibrary.name, equipment: s.exerciseLibrary.equipment })
      .from(s.exerciseLibrary)
      // Same rows (unfiltered, global) and same order as `listExerciseLibrary`, and the same `[]`
      // default, so a reader that keys by lower-cased name resolves every name identically.
      .orderBy(asc(s.exerciseLibrary.name))
    return rows.map(r => ({ name: r.name, equipment: r.equipment ?? [] }))
  }

  async getExerciseType(exerciseName: string): Promise<ExerciseType> {
    const rows = await this.db
      .select({ exerciseType: s.exerciseLibrary.exerciseType })
      .from(s.exerciseLibrary)
      .where(sql`LOWER(${s.exerciseLibrary.name}) = LOWER(${exerciseName})`)
      .limit(1)
    return (rows[0]?.exerciseType as ExerciseType) ?? 'weighted'
  }

  async upsertExercise(entry: Omit<ExerciseLibraryEntry, 'id'> & { id?: string }): Promise<ExerciseLibraryEntry> {
    const [row] = await this.db.insert(s.exerciseLibrary)
      .values({
        ...(entry.id ? { id: entry.id } : {}),
        name: entry.name,
        muscles: entry.muscles,
        equipment: entry.equipment,
        instructions: entry.instructions ?? null,
        exerciseType: entry.exerciseType ?? 'weighted',
      })
      .onConflictDoUpdate({
        target: s.exerciseLibrary.name,
        set: {
          muscles: sql`EXCLUDED.muscles`,
          equipment: sql`EXCLUDED.equipment`,
          instructions: sql`COALESCE(EXCLUDED.instructions, ${s.exerciseLibrary.instructions})`,
          exerciseType: sql`EXCLUDED.exercise_type`,
        },
      })
      .returning()
    return { id: row.id, name: row.name, muscles: row.muscles as MuscleAssignment[], equipment: row.equipment ?? [], instructions: row.instructions ?? undefined, exerciseType: (row.exerciseType as ExerciseType) ?? 'weighted' }
  }

  async deleteExercise(name: string): Promise<boolean> {
    const rows = await this.db.delete(s.exerciseLibrary)
      .where(eq(s.exerciseLibrary.name, name)).returning({ id: s.exerciseLibrary.id })
    return rows.length > 0
  }

  async createExercise(entry: { name: string; muscles: MuscleAssignment[]; equipment: string[]; instructions?: string; createdBy: string; exerciseType?: ExerciseType }): Promise<ExerciseLibraryEntry> {
    const [row] = await this.db.insert(s.exerciseLibrary)
      .values({
        name: entry.name,
        muscles: entry.muscles,
        equipment: entry.equipment,
        instructions: entry.instructions ?? null,
        createdBy: entry.createdBy,
        exerciseType: entry.exerciseType ?? 'weighted',
      })
      .returning()
    return { id: row.id, name: row.name, muscles: row.muscles as MuscleAssignment[], equipment: row.equipment ?? [], instructions: row.instructions ?? undefined, createdBy: row.createdBy ?? undefined, exerciseType: (row.exerciseType as ExerciseType) ?? 'weighted' }
  }

  async renameExercise(userId: string, id: string, newName: string): Promise<ExerciseLibraryEntry> {
    return await this.db.transaction(async tx => {
      const [existing] = await tx.select().from(s.exerciseLibrary).where(eq(s.exerciseLibrary.id, id))
      if (!existing) throw new NotFoundError('Exercise')
      if (existing.createdBy !== userId) throw new UserFacingError('Not authorized to rename this exercise', 403)
      const oldName = existing.name
      if (newName !== oldName) {
        const [conflict] = await tx.select({ id: s.exerciseLibrary.id }).from(s.exerciseLibrary)
          .where(and(eq(s.exerciseLibrary.name, newName), ne(s.exerciseLibrary.id, id)))
        if (conflict) throw new UserFacingError(`An exercise named "${newName}" already exists`, 409)
      }
      // First, before any row is locked: the lift-write lock of each person the preference moves collide for.
      await lockCollidingLiftWrites(tx, oldName, newName)
      await lockRenameAccounts(tx, oldName, newName, userId) // #5124
      await renameSessionExercises(tx, oldName, newName)
      // Issue 2939: a rename is a server-decided edit of the log, so it stamps like the lbs-to-kg fix does;
      // without `clientEditedAt` a stale phone replay puts the old name back. GREATEST never moves a newer
      // stamp backwards. `updatedAt` is also set by `trg_set_updated_at`; the explicit set is kept for clarity.
      await tx.update(s.exerciseLogs).set({ exerciseName: newName, updatedAt: sql`now()`, clientEditedAt: sql`GREATEST(client_edited_at, now())` }).where(eq(s.exerciseLogs.exerciseName, oldName))
      await repointStoredExerciseNames(tx, oldName, newName)
      // A concurrent create or rename can take the name between the check above and this write; the
      // unique index then answers 23505, which is the same 409 as the check, not a generic failure.
      // #4621: the creator is in the write itself, so a row that changed hands (or went) since the read above
      // is not renamed; the transaction, with the log and session renames before it, rolls back.
      const [row] = await tx.update(s.exerciseLibrary).set({ name: newName })
        .where(and(eq(s.exerciseLibrary.id, id), eq(s.exerciseLibrary.createdBy, userId))).returning()
        .catch(e => { throw libraryNameTaken(e, newName) })
      if (!row) throw new NotFoundError('Exercise')
      return { id: row.id, name: row.name, muscles: row.muscles as MuscleAssignment[], equipment: row.equipment ?? [], instructions: row.instructions ?? undefined, createdBy: row.createdBy ?? undefined, exerciseType: (row.exerciseType as ExerciseType) ?? 'weighted' }
    })
  }

  async adminUpdateExercise(entry: { id: string; name: string; muscles: MuscleAssignment[]; equipment: string[]; instructions?: string; exerciseType?: ExerciseType }): Promise<ExerciseLibraryEntry> {
    return await this.db.transaction(async tx => {
      const [existing] = await tx.select().from(s.exerciseLibrary).where(eq(s.exerciseLibrary.id, entry.id))
      if (!existing) throw new NotFoundError('Exercise')

      const oldName = existing.name
      const newName = entry.name

      if (newName !== oldName) {
        const [conflict] = await tx.select({ id: s.exerciseLibrary.id }).from(s.exerciseLibrary)
          .where(and(eq(s.exerciseLibrary.name, newName), ne(s.exerciseLibrary.id, entry.id)))
        if (conflict) throw new UserFacingError(`An exercise named "${newName}" already exists`, 409)

        await lockCollidingLiftWrites(tx, oldName, newName)
        await lockRenameAccounts(tx, oldName, newName, existing.createdBy) // #5124
        await renameSessionExercises(tx, oldName, newName)
        // Issue 2939: a rename is a server-decided edit of the log, so it stamps like the lbs-to-kg fix does;
        // without `clientEditedAt` a stale phone replay puts the old name back. GREATEST never moves a newer
        // stamp backwards. `updatedAt` is also set by `trg_set_updated_at`; the explicit set is kept for clarity.
        await tx.update(s.exerciseLogs).set({ exerciseName: newName, updatedAt: sql`now()`, clientEditedAt: sql`GREATEST(client_edited_at, now())` }).where(eq(s.exerciseLogs.exerciseName, oldName))
        await repointStoredExerciseNames(tx, oldName, newName)
        // Old name's cached GIF is now orphaned — the route re-sets or clears the cache for
        // the new name based on the submitted gifUrl.
        await tx.delete(s.exerciseGifCache).where(eq(s.exerciseGifCache.exerciseName, oldName))
      }

      const [row] = await tx.update(s.exerciseLibrary)
        .set({
          name: newName,
          muscles: entry.muscles,
          equipment: entry.equipment,
          instructions: entry.instructions !== undefined ? entry.instructions : existing.instructions,
          exerciseType: entry.exerciseType ?? 'weighted',
        })
        .where(eq(s.exerciseLibrary.id, entry.id))
        .returning()
        .catch(e => { throw libraryNameTaken(e, newName) })
      return { id: row.id, name: row.name, muscles: row.muscles as MuscleAssignment[], equipment: row.equipment ?? [], instructions: row.instructions ?? undefined, exerciseType: (row.exerciseType as ExerciseType) ?? 'weighted' }
    })
  }

  async listActivityLogs(userId: string, from: string, to: string): Promise<ActivityLog[]> {
    const rows = await this.db.select().from(s.activityLogs)
      .where(and(
        eq(s.activityLogs.userId, userId),
        gte(s.activityLogs.date, from),
        lte(s.activityLogs.date, to),
        isNull(s.activityLogs.deletedAt),
      ))
      .orderBy(desc(s.activityLogs.date))
    return rows.map(r => this.rowToActivityLog(r))
  }

  async getActivityLogById(userId: string, id: string): Promise<ActivityLog | null> {
    const [row] = await this.db.select().from(s.activityLogs)
      .where(and(
        eq(s.activityLogs.id, id),
        eq(s.activityLogs.userId, userId),
        isNull(s.activityLogs.deletedAt),
      ))
      .limit(1)
    return row ? this.rowToActivityLog(row) : null
  }

  async updateActivityLogMetrics(userId: string, id: string, patch: { distanceKm?: number; caloriesBurned?: number; avgHr?: number; maxHr?: number }): Promise<void> {
    const set: Record<string, unknown> = {}
    if (patch.distanceKm !== undefined) set.distanceKm = sql`COALESCE(${s.activityLogs.distanceKm}, ${patch.distanceKm})`
    if (patch.caloriesBurned !== undefined) set.caloriesBurned = sql`COALESCE(${s.activityLogs.caloriesBurned}, ${patch.caloriesBurned})`
    if (patch.avgHr !== undefined) set.avgHr = sql`COALESCE(${s.activityLogs.avgHr}, ${patch.avgHr})`
    if (patch.maxHr !== undefined) set.maxHr = sql`COALESCE(${s.activityLogs.maxHr}, ${patch.maxHr})`
    if (Object.keys(set).length === 0) return
    await this.db.update(s.activityLogs)
      .set(set)
      .where(and(eq(s.activityLogs.id, id), eq(s.activityLogs.userId, userId), isNull(s.activityLogs.deletedAt)))
  }

  // Returns whether the (id, user) pair matched anything, so the route can stop reporting success
  // for a delete that touched nothing (Q-556). The WHERE deliberately does NOT filter
  // `deleted_at IS NULL`: a re-delete of a row you already deleted still matches and still reports
  // `true`, which is what keeps the operation idempotent for a double-tap or a row already deleted
  // on another device. `false` means genuinely absent or not yours — and those two stay
  // indistinguishable, which is the enumeration property the review's control pass verified.
  //
  // #3309. Every call here is the owner's delete (the web route, and a delete from either app's
  // outbox through sync push), so it records 'app': a Health Connect record coming back under the
  // same id must not undo it. That includes a row the sweep had already tombstoned: the owner's
  // delete takes over the reason, so the row stays deleted.
  async deleteActivityLog(userId: string, id: string): Promise<boolean> {
    const rows = await this.db.update(s.activityLogs)
      .set({ deletedAt: new Date(), deletedReason: 'app', updatedAt: new Date() })
      .where(and(eq(s.activityLogs.id, id), eq(s.activityLogs.userId, userId)))
      .returning({ id: s.activityLogs.id, date: s.activityLogs.date })
    await this.dropZoneMinutesForActivityDates(userId, rows.map(r => r.date))
    return rows.length > 0
  }

  // #3044. A Health Connect session keyed on the record id Health Connect gave it, so an edit made
  // there updates this row instead of adding one at its new start time. Only the fields Health
  // Connect owns are written: the title, type and notes stay as stored, since the owner may have
  // changed them here, and a metric the read left out keeps its stored value. A row deleted here
  // stays deleted under that id. A row the sweep tombstoned (#3309: `deleted_reason` is
  // 'health_connect_sweep') comes back when its id reappears, since the sweep is Health Connect
  // no longer returning it and the id returning means it is there again. A tombstone with no reason
  // (every one from before the column) reads as an app delete and stays deleted. A different record
  // at the minute of a swept Health Connect row takes the row over (see below).
  async upsertHealthConnectActivityLog(
    userId: string, externalId: string, log: HealthConnectActivityLogInput, tz?: string,
  ): Promise<HealthConnectActivityLogOutcome> {
    const [existing] = await this.db.select().from(s.activityLogs)
      .where(and(
        eq(s.activityLogs.userId, userId),
        eq(s.activityLogs.externalSource, HEALTH_CONNECT_SOURCE),
        eq(s.activityLogs.externalId, externalId),
      ))
      .limit(1)
    const revive = !!existing?.deletedAt && existing.deletedReason === 'health_connect_sweep'
    if (existing?.deletedAt && !revive) return 'deleted'
    const caloriesBurned = log.caloriesBurned
      ?? (existing && existing.durationMin === log.durationMin ? existing.caloriesBurned : null)
      ?? await this.deriveActivityKcal(userId, existing?.activityType ?? log.activityType, log.durationMin)
    if (!existing) {
      const fields = {
        date: log.date, activityType: log.activityType, title: log.title,
        startTime: log.startTime, endTime: log.endTime, durationMin: log.durationMin,
        distanceKm: log.distanceKm ?? null, caloriesBurned,
        avgHr: log.avgHr ?? null, maxHr: log.maxHr ?? null,
        avgPaceSecPerKm: log.distanceKm != null ? averagePaceSecPerKm(log.distanceKm, log.durationMin * 60) ?? null : null,
        externalSource: HEALTH_CONNECT_SOURCE, externalId,
      }
      const [r] = await this.db.insert(s.activityLogs).values({ userId, ...fields })
        // Either index: another row already at this minute (an in-app log, or one an older bundle
        // stored without an id), which keeps it, or a concurrent sync that stored this record first.
        .onConflictDoNothing()
        .returning({ id: s.activityLogs.id })
      // #3850 (and below): every outcome that stores or moves a Health Connect session drops the days it touches.
      if (r) { await this.dropZoneMinutesForActivityDates(userId, [log.date], tz); return 'inserted' }
      // The `(user, date, start_time)` index covers tombstones. When Health Connect replaces a record
      // with a new one at the same minute, the sweep tombstones the old row, and the new record could
      // otherwise never be stored. It takes over that row instead. Only a swept Health Connect
      // row: a live row keeps its minute, and an in-app log the owner deleted stays deleted. The
      // row's notes stay, since they are the owner's.
      //
      // #5264: a session the owner deleted here is not taken over, or a queued edit of it would
      // land on the new one and its record id would be lost. It gives up its minute, keeping its id
      // and record id, and the new record gets a row of its own.
      const atMinute = and(
        eq(s.activityLogs.userId, userId),
        eq(s.activityLogs.date, log.date),
        eq(s.activityLogs.startTime, log.startTime),
        eq(s.activityLogs.externalSource, HEALTH_CONNECT_SOURCE),
        isNotNull(s.activityLogs.deletedAt),
      )
      const freed = await this.db.update(s.activityLogs)
        .set({ startTime: null, updatedAt: new Date() })
        .where(and(atMinute, sql`${s.activityLogs.deletedReason} IS DISTINCT FROM 'health_connect_sweep'`))
        .returning({ id: s.activityLogs.id })
      if (freed.length) {
        const [own] = await this.db.insert(s.activityLogs).values({ userId, ...fields })
          .onConflictDoNothing()
          .returning({ id: s.activityLogs.id })
        if (own) await this.dropZoneMinutesForActivityDates(userId, [log.date], tz)
        return own ? 'inserted' : 'taken'
      }
      const taken = await this.db.update(s.activityLogs)
        .set({ ...fields, deletedAt: null, deletedReason: null, updatedAt: new Date() })
        .where(and(atMinute, eq(s.activityLogs.deletedReason, 'health_connect_sweep')))
        .returning({ id: s.activityLogs.id })
      if (taken.length) await this.dropZoneMinutesForActivityDates(userId, [log.date], tz)
      return taken.length ? 'inserted' : 'taken'
    }
    const distanceKm = log.distanceKm ?? existing.distanceKm
    const next = {
      date: log.date, startTime: log.startTime, endTime: log.endTime, durationMin: log.durationMin,
      distanceKm, caloriesBurned,
      avgHr: log.avgHr ?? existing.avgHr, maxHr: log.maxHr ?? existing.maxHr,
      avgPaceSecPerKm: distanceKm != null ? averagePaceSecPerKm(distanceKm, log.durationMin * 60) ?? null : existing.avgPaceSecPerKm,
    }
    // Postgres returns `time` as HH:MM:SS; the wire sends HH:MM.
    const same = (Object.keys(next) as (keyof typeof next)[]).every(k =>
      k === 'startTime' || k === 'endTime' ? existing[k]?.slice(0, 5) === next[k] : existing[k] === next[k])
    // Every sync re-reads the window, so an unchanged row is left alone: bumping `updated_at` would
    // send it to every device on each pull. A revival is never unchanged: the bump is what sends it.
    if (same && !revive) return 'unchanged'
    let updated: { id: string }[]
    try {
      updated = await this.db.update(s.activityLogs)
        // #3309. A revival clears the tombstone and its reason, and only a sweep tombstone is
        // matched: an app delete that landed since the read above wins.
        .set(revive
          ? { ...next, deletedAt: null, deletedReason: null, updatedAt: new Date() }
          : { ...next, updatedAt: new Date() })
        .where(and(
          eq(s.activityLogs.id, existing.id), eq(s.activityLogs.userId, userId),
          revive
            ? and(isNotNull(s.activityLogs.deletedAt), eq(s.activityLogs.deletedReason, 'health_connect_sweep'))
            : isNull(s.activityLogs.deletedAt),
        ))
        .returning({ id: s.activityLogs.id })
    } catch (err) {
      // The new start minute is another row's (the `(user, date, start_time)` index). That row wins
      // and this one keeps its old time until the clash goes away.
      const code = (err as { code?: string }).code ?? (err as { cause?: { code?: string } }).cause?.code
      if (code === '23505') return 'taken'
      throw err
    }
    // No row: it was deleted between the read above and this write, and a delete wins.
    if (!updated.length) return 'deleted'
    await this.dropZoneMinutesForActivityDates(userId, [existing.date, log.date], tz)
    return revive ? 'revived' : 'updated'
  }

  // #3044. Tombstones Health Connect sessions that Health Connect no longer has: by record id (a
  // deletion feed), or every stored one dated inside a window that was read in full whose id did not
  // come back. Never a hard delete, and never a row from any other source. The window sweep leaves
  // a row stored or changed in the last SWEEP_MIN_AGE_MS alone: a sync that read Health Connect just
  // before another stored a session must not sweep it.
  async tombstoneHealthConnectActivityLogs(
    userId: string, scope: { ids: readonly string[] } | { from: string; to: string; keep: readonly string[] }, tz?: string,
  ): Promise<number> {
    if ('ids' in scope && scope.ids.length === 0) return 0
    const rows = await this.db.update(s.activityLogs)
      .set({ deletedAt: new Date(), deletedReason: 'health_connect_sweep', updatedAt: new Date() })
      .where(and(
        eq(s.activityLogs.userId, userId),
        eq(s.activityLogs.externalSource, HEALTH_CONNECT_SOURCE),
        isNotNull(s.activityLogs.externalId),
        isNull(s.activityLogs.deletedAt),
        ...('ids' in scope
          ? [inArray(s.activityLogs.externalId, [...scope.ids])]
          : [
              gte(s.activityLogs.date, scope.from),
              lte(s.activityLogs.date, scope.to),
              lt(s.activityLogs.updatedAt, new Date(Date.now() - SWEEP_MIN_AGE_MS)),
              ...(scope.keep.length ? [notInArray(s.activityLogs.externalId, [...scope.keep])] : []),
            ]),
      ))
      .returning({ id: s.activityLogs.id, date: s.activityLogs.date })
    await this.dropZoneMinutesForActivityDates(userId, rows.map(r => r.date), tz)
    return rows.length
  }

  async saveFitnessTest(userId: string, test: Omit<FitnessTest, 'userId'>): Promise<FitnessTest> {
    const values = {
      id: test.id, userId, testType: test.testType, date: test.date,
      durationSec: test.durationSec ?? null, distanceM: test.distanceM ?? null,
      avgHr: test.avgHr ?? null, maxHr: test.maxHr ?? null,
      restingHr: test.restingHr ?? null, hrr1Bpm: test.hrr1Bpm ?? null,
      vo2maxEst: test.vo2maxEst ?? null, method: test.method ?? null,
      notes: test.notes ?? null,
    }
    // Client-minted id; last-write-wins on replay (bump updated_at so getSyncDelta
    // re-emits). No external source writes fitness_tests, so an id-only conflict
    // target is safe (unlike activity_logs' same-minute collision case).
    const [r] = await this.db.insert(s.fitnessTests).values(values)
      .onConflictDoUpdate({
        target: s.fitnessTests.id,
        set: { ...values, updatedAt: new Date() },
        setWhere: eq(s.fitnessTests.userId, userId),
      })
      .returning()
    return this.rowToFitnessTest(r)
  }

  async listFitnessTests(userId: string, from: string, to: string): Promise<FitnessTest[]> {
    const rows = await this.db.select().from(s.fitnessTests)
      .where(and(
        eq(s.fitnessTests.userId, userId),
        gte(s.fitnessTests.date, from),
        lte(s.fitnessTests.date, to),
        isNull(s.fitnessTests.deletedAt),
      ))
      // Tests on one day keep the order the sync pull writes them to a device (updated_at ASC), so a
      // client that reads this list and one that reads its own store tie the same way round.
      .orderBy(desc(s.fitnessTests.date), asc(s.fitnessTests.updatedAt))
    return rows.map(r => this.rowToFitnessTest(r))
  }

  async deleteFitnessTest(userId: string, id: string): Promise<void> {
    await this.db.update(s.fitnessTests)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(s.fitnessTests.id, id), eq(s.fitnessTests.userId, userId)))
  }

  private rowToFitnessTest(r: typeof s.fitnessTests.$inferSelect): FitnessTest {
    return {
      id: r.id, userId: r.userId, testType: r.testType, date: r.date,
      durationSec: r.durationSec ?? undefined, distanceM: r.distanceM ?? undefined,
      avgHr: r.avgHr ?? undefined, maxHr: r.maxHr ?? undefined,
      restingHr: r.restingHr ?? undefined, hrr1Bpm: r.hrr1Bpm ?? undefined,
      vo2maxEst: r.vo2maxEst ?? undefined, method: r.method ?? undefined,
      notes: r.notes ?? undefined,
    }
  }

  async getActiveRunningPlan(userId: string): Promise<RunningPlan | null> {
    const [r] = await this.db.select().from(s.runningPlans)
      .where(and(eq(s.runningPlans.userId, userId), eq(s.runningPlans.isActive, true)))
      .limit(1)
    return r ? this.rowToRunningPlan(r) : null
  }

  async saveRunningPlan(userId: string, plan: Omit<RunningPlan, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<RunningPlan> {
    // A new plan supersedes the previous one — deactivate any active plan first
    // (scoped to the user) so the partial-unique index never collides.
    await this.db.update(s.runningPlans)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(s.runningPlans.userId, userId), eq(s.runningPlans.isActive, true)))
    const values = {
      id: plan.id, userId,
      goalKind: plan.goalKind,
      targetDistanceKm: plan.targetDistanceKm ?? null,
      targetDate: plan.targetDate ?? null,
      frameworkKey: plan.frameworkKey,
      timePerSessionMinutes: plan.timePerSessionMinutes ?? null,
      fitnessSnapshot: plan.fitnessSnapshot ?? {},
      isActive: plan.isActive,
    }
    const [r] = await this.db.insert(s.runningPlans).values(values).returning()
    return this.rowToRunningPlan(r)
  }

  async updateRunningPlanSnapshot(
    userId: string, planId: string, fitnessSnapshot: Record<string, unknown>, opts: { ifUpdatedAt?: Date } = {},
  ): Promise<RunningPlan | null> {
    // Every value is built by the walking-plan service; nothing from a request body reaches here.
    // `ifUpdatedAt` makes it a compare-and-set, so two server processes cannot both write from the
    // same read. The stored value can carry microseconds (a `defaultNow()` insert) and a JS Date
    // cannot, so the comparison is at the millisecond the caller read back.
    const [r] = await this.db.update(s.runningPlans)
      .set({ fitnessSnapshot, updatedAt: new Date() })
      .where(and(
        eq(s.runningPlans.id, planId), eq(s.runningPlans.userId, userId),
        opts.ifUpdatedAt
          ? sql`date_trunc('milliseconds', ${s.runningPlans.updatedAt}) = ${opts.ifUpdatedAt.toISOString()}::timestamptz`
          : undefined,
      ))
      .returning()
    return r ? this.rowToRunningPlan(r) : null
  }

  async getPrescribedRuns(userId: string, from: string, to: string, opts: { includeDeleted?: boolean } = {}): Promise<PrescribedRun[]> {
    const rows = await this.db.select().from(s.prescribedRuns)
      .where(and(
        eq(s.prescribedRuns.userId, userId),
        gte(s.prescribedRuns.date, from),
        lte(s.prescribedRuns.date, to),
        opts.includeDeleted ? undefined : isNull(s.prescribedRuns.deletedAt),
      ))
      .orderBy(asc(s.prescribedRuns.date))
    // A tombstone is reported only to the caller that asked for it (the walking plan, so it never
    // recreates a day the person deleted).
    return rows.map(r => opts.includeDeleted ? { ...this.rowToPrescribedRun(r), deletedAt: r.deletedAt ?? null } : this.rowToPrescribedRun(r))
  }

  async upsertPrescribedRun(userId: string, run: Omit<PrescribedRun, 'userId' | 'updatedAt' | 'completedAs'>): Promise<PrescribedRun> {
    const values = {
      id: run.id, userId, planId: run.planId, date: run.date, runType: run.runType,
      durationMin: run.durationMin ?? null, distanceKm: run.distanceKm ?? null,
      targetHrLow: run.targetHrLow ?? null, targetHrHigh: run.targetHrHigh ?? null,
      targetZoneIds: run.targetZoneIds, rationale: run.rationale, gateAction: run.gateAction,
      status: run.status, activityLogId: run.activityLogId ?? null,
      // LB-179: a fresh or regenerated prescription has not been completed by anything yet.
      completedAs: null,
    }
    const [r] = await this.db.insert(s.prescribedRuns).values(values)
      .onConflictDoUpdate({
        target: [s.prescribedRuns.userId, s.prescribedRuns.planId, s.prescribedRuns.date],
        set: { ...values, updatedAt: new Date() },
        setWhere: eq(s.prescribedRuns.userId, userId),
      })
      .returning()
    return this.rowToPrescribedRun(r)
  }

  async updatePrescribedRun(userId: string, id: string, patch: PrescribedRunUpdate, opts: { onlyIfPending?: boolean } = {}): Promise<PrescribedRun | null> {
    const set: Record<string, unknown> = { updatedAt: new Date() }
    if (patch.status !== undefined) set.status = patch.status
    if (patch.activityLogId !== undefined) {
      // The link is client-supplied (the PATCH route and the outbox push both pass it through), so
      // it is stored only when it names one of the caller's own activity logs. An id that is not is
      // stored as null rather than refused: the status change is what matters, and a 4xx on a
      // queued push would quarantine it over one link column.
      let activityLogId = patch.activityLogId
      if (activityLogId) {
        const [owned] = await this.db.select({ id: s.activityLogs.id })
          .from(s.activityLogs)
          .where(and(eq(s.activityLogs.id, activityLogId), eq(s.activityLogs.userId, userId)))
          .limit(1)
        if (!owned) activityLogId = null
      }
      set.activityLogId = activityLogId
    }
    // LB-179: every status write says how it was satisfied. A client that does not send it predates
    // walks completing a prescription, so its completion was a run (null). Leaving the old value
    // would let a 'walk' from before a regeneration outlive it.
    if (patch.status !== undefined) set.completedAs = patch.status === 'completed' ? (patch.completedAs ?? null) : null
    else if (patch.completedAs !== undefined) set.completedAs = patch.completedAs
    const [r] = await this.db.update(s.prescribedRuns)
      .set(set)
      .where(and(
        eq(s.prescribedRuns.id, id), eq(s.prescribedRuns.userId, userId),
        // The server's own completion (the walking plan) writes only over a live pending row, so a
        // skip or a delete that landed since its read is never overwritten. Null = no row changed.
        opts.onlyIfPending ? and(eq(s.prescribedRuns.status, 'pending'), isNull(s.prescribedRuns.deletedAt)) : undefined,
      ))
      .returning()
    return r ? this.rowToPrescribedRun(r) : null
  }

  private rowToRunningPlan(r: typeof s.runningPlans.$inferSelect): RunningPlan {
    return {
      id: r.id, userId: r.userId, goalKind: r.goalKind,
      targetDistanceKm: r.targetDistanceKm ?? null, targetDate: r.targetDate ?? null,
      frameworkKey: r.frameworkKey, fitnessSnapshot: r.fitnessSnapshot,
      timePerSessionMinutes: r.timePerSessionMinutes ?? null,
      isActive: r.isActive, createdAt: r.createdAt, updatedAt: r.updatedAt,
    }
  }

  private rowToPrescribedRun(r: typeof s.prescribedRuns.$inferSelect): PrescribedRun {
    return {
      id: r.id, userId: r.userId, planId: r.planId, date: r.date, runType: r.runType,
      durationMin: r.durationMin ?? null, distanceKm: r.distanceKm ?? null,
      targetHrLow: r.targetHrLow ?? null, targetHrHigh: r.targetHrHigh ?? null,
      targetZoneIds: (r.targetZoneIds as number[] | null) ?? [],
      rationale: r.rationale, gateAction: r.gateAction,
      status: r.status as PrescribedRun['status'], activityLogId: r.activityLogId ?? null,
      updatedAt: r.updatedAt,
      completedAs: (r.completedAs as PrescribedRun['completedAs']) ?? null,
    }
  }

  async listActivityTypes(): Promise<ActivityType[]> {
    const rows = await this.db.select().from(s.activityTypes).orderBy(asc(s.activityTypes.sortOrder))
    return rows.map(r => ({
      id: r.id, label: r.label, icon: r.icon,
      isDistanceBased: r.isDistanceBased, sortOrder: r.sortOrder,
    }))
  }

  async createActivityType(data: { label: string; icon: string; isDistanceBased: boolean; sortOrder: number }): Promise<ActivityType> {
    const base = data.label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'activity'
    let id = base
    let suffix = 1
    while ((await this.db.select({ id: s.activityTypes.id }).from(s.activityTypes).where(eq(s.activityTypes.id, id)))[0]) {
      suffix++
      id = `${base}-${suffix}`
    }
    const [row] = await this.db.insert(s.activityTypes)
      .values({ id, label: data.label, icon: data.icon, isDistanceBased: data.isDistanceBased, sortOrder: data.sortOrder })
      .returning()
    return { id: row.id, label: row.label, icon: row.icon, isDistanceBased: row.isDistanceBased, sortOrder: row.sortOrder }
  }

  async updateActivityType(id: string, patch: Partial<{ label: string; icon: string; isDistanceBased: boolean; sortOrder: number }>): Promise<ActivityType> {
    // #4932: field by field, as updateMealType does. `patch` reaching `.set()` whole was safe only
    // because the one route validates with a `.strict()` schema; `id` is a settable column key
    // whatever the Partial<> type says.
    const set: Partial<typeof s.activityTypes.$inferInsert> = {}
    if (patch.label !== undefined)           set.label = patch.label
    if (patch.icon !== undefined)            set.icon = patch.icon
    if (patch.isDistanceBased !== undefined) set.isDistanceBased = patch.isDistanceBased
    if (patch.sortOrder !== undefined)       set.sortOrder = patch.sortOrder
    if (Object.keys(set).length === 0) throw new UserFacingError('No fields to update', 400)
    const [row] = await this.db.update(s.activityTypes).set(set).where(eq(s.activityTypes.id, id)).returning()
    if (!row) throw new NotFoundError('Activity type')
    return { id: row.id, label: row.label, icon: row.icon, isDistanceBased: row.isDistanceBased, sortOrder: row.sortOrder }
  }

  // RV-45. The in-use throw above is a different answer and is untouched; this only distinguishes
  // "deleted it" from "there was nothing there".
  async deleteActivityType(id: string): Promise<boolean> {
    const [inUse] = await this.db.select({ id: s.activityLogs.id }).from(s.activityLogs).where(eq(s.activityLogs.activityType, id)).limit(1)
    if (inUse) throw new Error('Activity type is in use')
    const rows = await this.db.delete(s.activityTypes).where(eq(s.activityTypes.id, id)).returning({ id: s.activityTypes.id })
    return rows.length > 0
  }

  // One write function per domain: this goes through the same rank-merge upsert as the ring's
  // own sleep write, so a Health Connect night and a ring night for the same sleep_start merge
  // per-field instead of first-write-wins. Before this it was a bare onConflictDoNothing with no
  // source_map, which made every Health Connect night a rank-0 writer (Q-43).
  async saveSleepSession(userId: string, session: Omit<SleepSession, 'id' | 'userId' | 'createdAt'>, source: HealthSource): Promise<void> {
    // #3080, #3115: a Health Connect or Apple Health night follows the night ladder. It yields to a
    // higher-ranked night that holds it (Oura Cloud, the ring before the switch day) or to another
    // source's copy already stored, and must not come back as a second fragment on the next sync;
    // a lower-ranked overlapping night, or this source's earlier cut of it, is tombstoned.
    const { kept } = await oura.settleNights(this.db, userId, [{
      sleepStart: session.sleepStart, sleepEnd: session.sleepEnd, durationHours: session.durationHours,
    }], source)
    if (kept.length === 0) return
    await oura.upsertOuraSleep(this.db, userId, [{
      date:             session.date,
      sleepStart:       session.sleepStart,
      sleepEnd:         session.sleepEnd,
      durationHours:    session.durationHours    ?? null,
      deepSleepHours:   session.deepSleepHours   ?? null,
      remSleepHours:    session.remSleepHours    ?? null,
      lightSleepHours:  session.lightSleepHours  ?? null,
      awakHours:        session.awakHours        ?? null,
      sleepPhase5Min:   session.sleepPhase5Min   ?? null,
    }], source)
  }

  // ── TN-81: the announced sleep verdict ────────────────────────────────────────────────
  // The component values and the bands are columns rather than a jsonb blob so Tuning can
  // correlate corrections against them in SQL — reading the label without the evidence is the
  // failure this table exists to prevent.

  async getSleepVerdict(userId: string, date: string): Promise<SleepVerdictRecord | null> {
    const [r] = await this.db.select().from(s.sleepVerdicts)
      .where(and(eq(s.sleepVerdicts.userId, userId), eq(s.sleepVerdicts.date, date)))
      .limit(1)
    if (!r) return null
    return {
      date: r.date,
      verdict: r.verdict as SleepVerdictRecord['verdict'],
      triggered: r.triggered ?? [],
      components: {
        durationHours: r.durationHours,
        onsetMinutes: r.onsetMinutes,
        efficiency: r.efficiency,
      },
      bands: {
        durationLow: r.durationLow, durationHigh: r.durationHigh,
        onsetLow: r.onsetLow, onsetHigh: r.onsetHigh,
        efficiencyLow: r.efficiencyLow, efficiencyHigh: r.efficiencyHigh,
        durationMedian: r.durationMedian, onsetMedian: r.onsetMedian, efficiencyMedian: r.efficiencyMedian,
      },
      baselineNights: r.baselineNights,
      modelVersion: r.modelVersion,
      responseState: r.responseState as SleepVerdictRecord['responseState'],
    }
  }

  async upsertSleepVerdict(
    userId: string,
    record: Omit<SleepVerdictRecord, 'responseState'>,
  ): Promise<void> {
    await this.db.insert(s.sleepVerdicts)
      .values({
        userId,
        date: record.date,
        verdict: record.verdict,
        triggered: record.triggered,
        durationHours: record.components.durationHours,
        onsetMinutes: record.components.onsetMinutes,
        efficiency: record.components.efficiency,
        durationLow: record.bands.durationLow,
        durationHigh: record.bands.durationHigh,
        onsetLow: record.bands.onsetLow,
        onsetHigh: record.bands.onsetHigh,
        efficiencyLow: record.bands.efficiencyLow,
        efficiencyHigh: record.bands.efficiencyHigh,
        durationMedian: record.bands.durationMedian,
        onsetMedian: record.bands.onsetMedian,
        efficiencyMedian: record.bands.efficiencyMedian,
        baselineNights: record.baselineNights,
        modelVersion: record.modelVersion,
      })
      .onConflictDoUpdate({
        target: [s.sleepVerdicts.userId, s.sleepVerdicts.date],
        set: {
          verdict: sql`EXCLUDED.verdict`,
          triggered: sql`EXCLUDED.triggered`,
          durationHours: sql`EXCLUDED.duration_hours`,
          onsetMinutes: sql`EXCLUDED.onset_minutes`,
          efficiency: sql`EXCLUDED.efficiency`,
          durationLow: sql`EXCLUDED.duration_low`,
          durationHigh: sql`EXCLUDED.duration_high`,
          onsetLow: sql`EXCLUDED.onset_low`,
          onsetHigh: sql`EXCLUDED.onset_high`,
          efficiencyLow: sql`EXCLUDED.efficiency_low`,
          efficiencyHigh: sql`EXCLUDED.efficiency_high`,
          durationMedian: sql`EXCLUDED.duration_median`,
          onsetMedian: sql`EXCLUDED.onset_median`,
          efficiencyMedian: sql`EXCLUDED.efficiency_median`,
          baselineNights: sql`EXCLUDED.baseline_nights`,
          modelVersion: sql`EXCLUDED.model_version`,
          updatedAt: sql`now()`,
          // `response_state` is deliberately ABSENT. Re-announcing a night must never erase the
          // fact that he already answered it — that would silently turn an answer back into
          // silence, which is the one direction this dataset cannot recover from.
        },
      })
  }

  /** Returns false when there is no announced verdict for that day to respond to. */
  async setSleepVerdictResponse(
    userId: string,
    date: string,
    state: 'acknowledged' | 'corrected',
  ): Promise<boolean> {
    const updated = await this.db.update(s.sleepVerdicts)
      .set({ responseState: state, updatedAt: new Date() })
      .where(and(eq(s.sleepVerdicts.userId, userId), eq(s.sleepVerdicts.date, date)))
      .returning({ id: s.sleepVerdicts.id })
    return updated.length > 0
  }

  // ── #2105: the readiness verdict ──────────────────────────────────────────────────────
  // Score and band are columns so a rating can be correlated against them in SQL; contributors are
  // JSONB because the contributor set changes between readiness model versions.

  async getReadinessVerdict(userId: string, date: string): Promise<ReadinessVerdictRecord | null> {
    const [r] = await this.db.select().from(s.readinessVerdicts)
      .where(and(eq(s.readinessVerdicts.userId, userId), eq(s.readinessVerdicts.date, date)))
      .limit(1)
    if (!r) return null
    return {
      date: r.date,
      verdict: r.verdict as ReadinessVerdictRecord['verdict'],
      score: r.score,
      band: { median: r.bandMedian, low: r.bandLow, high: r.bandHigh },
      baselineDays: r.baselineDays,
      baselineSameVersionDays: r.baselineSameVersionDays,
      contributors: r.contributors as Record<string, unknown>,
      readinessModelVersion: r.readinessModelVersion,
      modelVersion: r.modelVersion,
      responseState: r.responseState as ReadinessVerdictRecord['responseState'],
    }
  }

  async upsertReadinessVerdict(
    userId: string,
    record: Omit<ReadinessVerdictRecord, 'responseState'>,
  ): Promise<void> {
    await this.db.insert(s.readinessVerdicts)
      .values({
        userId,
        date: record.date,
        verdict: record.verdict,
        score: record.score,
        bandMedian: record.band.median,
        bandLow: record.band.low,
        bandHigh: record.band.high,
        baselineDays: record.baselineDays,
        baselineSameVersionDays: record.baselineSameVersionDays,
        contributors: record.contributors,
        readinessModelVersion: record.readinessModelVersion,
        modelVersion: record.modelVersion,
      })
      .onConflictDoUpdate({
        target: [s.readinessVerdicts.userId, s.readinessVerdicts.date],
        set: {
          verdict: sql`EXCLUDED.verdict`,
          score: sql`EXCLUDED.score`,
          bandMedian: sql`EXCLUDED.band_median`,
          bandLow: sql`EXCLUDED.band_low`,
          bandHigh: sql`EXCLUDED.band_high`,
          baselineDays: sql`EXCLUDED.baseline_days`,
          baselineSameVersionDays: sql`EXCLUDED.baseline_same_version_days`,
          contributors: sql`EXCLUDED.contributors`,
          readinessModelVersion: sql`EXCLUDED.readiness_model_version`,
          modelVersion: sql`EXCLUDED.model_version`,
          updatedAt: sql`now()`,
          // `response_state` is deliberately ABSENT, as on the sleep verdict: re-judging a day must
          // never turn an answer back into silence.
        },
      })
  }

  /**
   * Returns false only when there is no verdict for that day to respond to. A request that changes
   * nothing still returns true: the day is answered. #3982: the answer an earlier request recorded is
   * never taken back — "rated" may replace "none" or "dismissed", "dismissed" may replace only
   * "none", and a "rated" row stays as it is — so a late retry or a second device cannot turn a
   * rating into a dismissal. The condition is in the UPDATE itself, so two answers that race cannot
   * both pass it; the follow-up read only tells "already answered" from "no such day".
   */
  async setReadinessVerdictResponse(
    userId: string,
    date: string,
    state: 'rated' | 'dismissed',
  ): Promise<boolean> {
    const replaceable = state === 'rated' ? ['none', 'dismissed'] : ['none']
    const updated = await this.db.update(s.readinessVerdicts)
      .set({ responseState: state, updatedAt: new Date() })
      .where(and(
        eq(s.readinessVerdicts.userId, userId),
        eq(s.readinessVerdicts.date, date),
        inArray(s.readinessVerdicts.responseState, replaceable),
      ))
      .returning({ id: s.readinessVerdicts.id })
    if (updated.length > 0) return true
    const [existing] = await this.db.select({ id: s.readinessVerdicts.id }).from(s.readinessVerdicts)
      .where(and(eq(s.readinessVerdicts.userId, userId), eq(s.readinessVerdicts.date, date)))
      .limit(1)
    return !!existing
  }

  /**
   * #3976: an unanswered verdict follows the day's re-scored readiness. The `response_state = 'none'`
   * condition is in the statement, so an answer that lands between the caller's read and this write
   * keeps its row exactly as answered. `response_state` itself is never written here.
   */
  async refreshUnansweredReadinessVerdict(
    userId: string,
    record: Omit<ReadinessVerdictRecord, 'responseState'>,
  ): Promise<boolean> {
    const updated = await this.db.update(s.readinessVerdicts)
      .set({
        verdict: record.verdict,
        score: record.score,
        bandMedian: record.band.median,
        bandLow: record.band.low,
        bandHigh: record.band.high,
        baselineDays: record.baselineDays,
        baselineSameVersionDays: record.baselineSameVersionDays,
        contributors: record.contributors,
        readinessModelVersion: record.readinessModelVersion,
        modelVersion: record.modelVersion,
        updatedAt: new Date(),
      })
      .where(and(
        eq(s.readinessVerdicts.userId, userId),
        eq(s.readinessVerdicts.date, record.date),
        eq(s.readinessVerdicts.responseState, 'none'),
      ))
      .returning({ id: s.readinessVerdicts.id })
    return updated.length > 0
  }

  /**
   * Every night in [from, to] by wake date, newest date first — **with a typed-in night dropped
   * wherever a device recorded the same night** (#2338, `preferDeviceNights`). Applied here, at the
   * one read every server consumer shares, so no scorer, list or chart has to know manual nights
   * exist. The read is widened a day each side only so a device row whose stored date disagrees with
   * its window can still shadow a manual night it overlaps; rows outside [from, to] are not returned.
   *
   * Issue 2606: a night the user REMOVED (`deleted_at` set) is skipped here, before the ranking, so
   * it neither shows nor shadows anything. For a user who never removed a night the predicate
   * filters nothing, and every consumer's input is exactly what it was.
   */
  async listSleepSessionIds(userId: string): Promise<{ asOf: Date; ids: string[] }> {
    // One statement, so `as_of` is the snapshot the ids were read at. Tombstoned rows are included:
    // a tombstone reaches the device through the pull and is not a ghost.
    const result = await this.db.execute<{ as_of: Date | string; ids: string[] | null }>(
      sql`SELECT now() AS as_of, array_agg(id::text) AS ids FROM sleep_sessions WHERE user_id = ${userId}`,
    )
    const r = result.rows[0]
    return { asOf: new Date(r.as_of), ids: r.ids ?? [] }
  }

  async listSleepSessions(userId: string, from: string, to: string, options?: { onSwitchDayUnread?: () => void }): Promise<SleepSession[]> {
    // #3057: Oura's period type rides along so `ouraSecondaryPeriods` can keep a non-`long_sleep`
    // period out of the night. It lives on the Cloud period table, keyed (user_id, oura_id), so a
    // row from any other source joins nothing and reads null.
    const rows = await this.db.select({
      ...getTableColumns(s.sleepSessions), ouraSleepType: s.ouraCloudSleepPeriods.sleepType,
      // #3075 stage 3: the period's 30-second hypnogram, read here only to date the night's real onset and wake.
      sleepPhase30Sec: s.ouraCloudSleepPeriods.sleepPhase30Sec, bedtimeStart: s.ouraCloudSleepPeriods.bedtimeStart,
      // #3075 stages 4 and 5: the period's movement series and its own recording flags, mapped to generic fields below.
      movement30Sec: s.ouraCloudSleepPeriods.movement30Sec, lowBatteryAlert: s.ouraCloudSleepPeriods.lowBatteryAlert,
      sleepAlgorithmVersion: s.ouraCloudSleepPeriods.sleepAlgorithmVersion,
    })
      .from(s.sleepSessions)
      .leftJoin(s.ouraCloudSleepPeriods, and(
        eq(s.ouraCloudSleepPeriods.userId, s.sleepSessions.userId),
        eq(s.ouraCloudSleepPeriods.ouraId, s.sleepSessions.ouraId),
      ))
      .where(and(
        eq(s.sleepSessions.userId, userId),
        gte(s.sleepSessions.date, shiftDateStr(from, -1)),
        lte(s.sleepSessions.date, shiftDateStr(to, 1)),
        isNull(s.sleepSessions.deletedAt),
      ))
      .orderBy(desc(s.sleepSessions.date))
    // #3001: a row with no provenance key reads as the ring before the switch day, else as the device
    // of its other keys, so it is not an `unknown` device that drops out of the per-device normals.
    // #4548: a failed lookup still leaves these rows without a device (as "no switch" does); a caller that
    // stores from the nights hears of it through `onSwitchDayUnread` and withholds.
    const { day: switchDay, ok: switchDayOk } = await readSwitchDay(this, userId)
    if (!switchDayOk) options?.onSwitchDayUnread?.()
    return toSleepSessions(rows, switchDay).filter(r => r.date >= from && r.date <= to)
  }

  /**
   * #2338 — see the interface. One implementation for the route and the `manual_sleep` push branch.
   *
   * Never touches a device row. An existing manual night for the date is updated in place (its id
   * kept); otherwise a new one is inserted with `ON CONFLICT DO NOTHING`, and a conflict is read
   * back rather than guessed at: the same night inserted concurrently (the partial unique key) is
   * updated like an existing one; a device row starting at the very same instant IS this night,
   * measured, so nothing is stored; an id that is already some other row's is refused.
   *
   * The update skips itself when a device row already starts at the new `sleep_start`, for the same
   * reason and so it can never raise the `(user_id, sleep_start)` unique violation.
   *
   * Issue 2606: with no live manual night for the date, a REMOVED one is revived (deleted_at cleared,
   * id kept) before anything is inserted: the payload's own id first, then the date, then the same
   * start instant. Reviving rather than inserting is forced as much as chosen: a removed row still
   * holds its `(user_id, sleep_start)`, so re-entering identical times could never insert. A replay
   * cannot undo a removal, because the outbox is FIFO: a save queued before a removal is always sent
   * before it.
   */
  async saveManualSleepNight(
    userId: string,
    night: import('@trainingai/shared/health/manual-sleep').ManualSleepNight,
  ): Promise<{ id: string | null; shadowed: boolean }> {
    // #5235: a night typed or edited for an earlier day re-scores it, as a revised Oura night does:
    // no later read would. Today's is stored by the next read, so it is left to it. A day older than
    // the re-score window is named as the owner's own change, so it is scored too.
    const tz = (await this.getUserById(userId))?.timezone ?? DEFAULT_TZ
    const today = todayInTz(tz)
    const write = () => this.writeManualSleepNight(userId, night)
    if (night.date >= today) return write()
    const old = night.date < shiftDateStr(today, -RESCORE_WINDOW_DAYS)
    return withNightRescore(this, userId, write, saved => (old && saved.id && !saved.shadowed ? [night.date] : []))
  }

  private async writeManualSleepNight(
    userId: string,
    night: import('@trainingai/shared/health/manual-sleep').ManualSleepNight,
  ): Promise<{ id: string | null; shadowed: boolean }> {
    const fields = {
      sleepStart:     night.sleepStart,
      sleepEnd:       night.sleepEnd,
      durationHours:  night.durationHours,
      timeInBedHours: night.timeInBedHours,
      updatedAt:      new Date(),
    }
    const findManual = async () => (await this.db.select({ id: s.sleepSessions.id }).from(s.sleepSessions)
      .where(and(
        eq(s.sleepSessions.userId, userId),
        eq(s.sleepSessions.date, night.date),
        eq(s.sleepSessions.manualEntry, true),
        isNull(s.sleepSessions.deletedAt),
      ))
      .limit(1))[0]?.id ?? null
    const startIso = night.sleepStart.toISOString()
    const findRemoved = async () => (await this.db.select({ id: s.sleepSessions.id }).from(s.sleepSessions)
      .where(and(
        eq(s.sleepSessions.userId, userId),
        eq(s.sleepSessions.manualEntry, true),
        isNotNull(s.sleepSessions.deletedAt),
        or(
          eq(s.sleepSessions.date, night.date),
          sql`${s.sleepSessions.sleepStart} = ${startIso}::timestamptz`,
          ...(night.id ? [eq(s.sleepSessions.id, night.id)] : []),
        ),
      ))
      .orderBy(
        ...(night.id ? [desc(sql`${s.sleepSessions.id} = ${night.id}::uuid`)] : []),
        desc(sql`${s.sleepSessions.date} = ${night.date}::date`),
        desc(s.sleepSessions.deletedAt),
        asc(s.sleepSessions.id),
      )
      .limit(1))[0]?.id ?? null
    const updateManual = async (id: string) => {
      await this.db.update(s.sleepSessions)
        // `date` and `deletedAt` matter only for a revived row: a live one already has this date.
        .set({ ...fields, date: night.date, deletedAt: null })
        .where(and(
          eq(s.sleepSessions.id, id),
          eq(s.sleepSessions.userId, userId),
          eq(s.sleepSessions.manualEntry, true),
          sql`NOT EXISTS (SELECT 1 FROM sleep_sessions d WHERE d.user_id = ${userId}
                AND d.sleep_start = ${night.sleepStart.toISOString()}::timestamptz AND d.id <> ${id})`,
        ))
      return id
    }

    let id = (await findManual()) ?? (await findRemoved())
    if (id) {
      await updateManual(id)
    } else {
      const inserted = await this.db.insert(s.sleepSessions)
        .values({ ...(night.id ? { id: night.id } : {}), userId, date: night.date, ...fields, manualEntry: true })
        .onConflictDoNothing()
        .returning({ id: s.sleepSessions.id })
      id = inserted[0]?.id ?? null
      if (!id) {
        id = (await findManual()) ?? (await findRemoved())
        if (id) {
          await updateManual(id)
        } else if (night.id) {
          const [taken] = await this.db.select({ id: s.sleepSessions.id }).from(s.sleepSessions)
            .where(eq(s.sleepSessions.id, night.id)).limit(1)
          if (taken) throw new UserFacingError('That id already belongs to another night', 409)
        }
      }
    }
    if (!id) return { id: null, shadowed: true }
    const visible = await this.listSleepSessions(userId, night.date, night.date)
    return { id, shadowed: !visible.some(r => r.id === id) }
  }

  /** Whether this day holds sleep rows of this user's and every one of them is removed. */
  private async sleepNightRemoved(userId: string, date: string): Promise<boolean> {
    const rows = await this.db.select({ deletedAt: s.sleepSessions.deletedAt }).from(s.sleepSessions)
      .where(and(eq(s.sleepSessions.userId, userId), eq(s.sleepSessions.date, date)))
    return rows.length > 0 && rows.every(r => r.deletedAt != null)
  }

  /**
   * Q-519 — record (or clear, with `null`) the bedtime the user remembers for a night the ring did
   * not observe.
   *
   * **Writes one column on an existing row and creates nothing.** A night with no session row has no
   * measured sleep to correct the bedtime *of*, and inventing a row here would put a session with no
   * duration into every consumer that counts nights. `false` says nothing matched, so the caller can
   * answer honestly rather than reporting a save that changed no row.
   *
   * It deliberately does **not** go through `mergeSet`/`source_map`: that merge ranks competing
   * *measurements* of one quantity, and this is a different quantity in its own column. See
   * `docs/reviews/2026-08-26-manual-bedtime-write-audit.md` for what happened when it was not.
   */
  async setManualSleepStart(userId: string, date: string, at: Date | null): Promise<boolean> {
    const updated = await this.db
      .update(s.sleepSessions)
      .set({ manualSleepStart: at, updatedAt: new Date() })
      // Issue 2606: a removed night is not a night to put a bedtime on, and a date whose only row is
      // removed must answer "nothing matched" rather than report a save no reader will ever show.
      .where(and(eq(s.sleepSessions.userId, userId), eq(s.sleepSessions.date, date), isNull(s.sleepSessions.deletedAt)))
      .returning({ id: s.sleepSessions.id })
    return updated.length > 0
  }

  /**
   * #2265 — see the interface. Marks (`at`) or unmarks (`null`) the night the row `id` belongs to.
   *
   * The caller's id picks the night; the write covers every live device row with that wake date, so a
   * night split by a wake-up cannot be half marked and an unmark clears every window the mark was on.
   * Readers treat a night as partial when any of its windows is. A manual night is refused (its
   * duration is typed, not measured), and so is a removed row. Affected rows are counted: zero is
   * `not_found`, never a success. It writes this one column and `updated_at`, which the delta pull
   * carries; it never goes through `mergeSet`/`source_map`.
   *
   * A repeat (a double tap, a replayed outbox op, a second device) writes nothing and reports
   * `changed: false`, so the caller's re-score and today's anchor are left alone and a mark keeps
   * the time it was first made. `changed` is whether the night as readers see it (partial when any
   * window is) flipped; a split night with one window still unmarked is tidied without counting.
   */
  async setPartialNight(userId: string, id: string, at: Date | null): Promise<{ date: string; changed: boolean } | 'not_found'> {
    const t = s.sleepSessions
    return this.db.transaction(async tx => {
      const [own] = await tx.select({ date: t.date }).from(t)
        .where(and(eq(t.id, id), eq(t.userId, userId), eq(t.manualEntry, false), isNull(t.deletedAt)))
        .limit(1)
      if (!own) return 'not_found'
      const night = and(eq(t.userId, userId), eq(t.date, own.date), eq(t.manualEntry, false), isNull(t.deletedAt))
      const windows = await tx.select({ partialNightAt: t.partialNightAt }).from(t).where(night)
      const wasMarked = windows.some(w => w.partialNightAt != null)
      const settled = windows.every(w => (w.partialNightAt != null) === (at != null))
      if (settled) return { date: own.date, changed: false }
      const hit = await tx.update(t)
        .set({ partialNightAt: at, updatedAt: new Date() })
        .where(night)
        .returning({ id: t.id })
      return hit.length > 0 ? { date: own.date, changed: wasMarked !== (at != null) } : 'not_found'
    })
  }

  /**
   * Issue 2606 — see the interface. One UPDATE whose predicate carries the whole rule (the caller's
   * row, a manual night, not yet removed), so an affected-row count of 1 is the answer. Only a 0 is
   * read back, to tell a replay from a device night from an id that is not the caller's — and that
   * read is scoped to the caller too, so another user's id is `not_found`, never `not_manual`.
   * `updated_at` moves so the delta pull carries the tombstone to every device.
   */
  async deleteManualSleepNight(userId: string, id: string): Promise<'removed' | 'already_removed' | 'not_manual' | 'not_found'> {
    const now = new Date()
    // Issue 2660: the tombstone and the stored sleep score for its wake date go in ONE transaction,
    // so a removed night never leaves a score behind (and a failed clear never leaves a half removal).
    const removed = await this.db.transaction(async tx => {
      const hit = await tx.update(s.sleepSessions)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(
          eq(s.sleepSessions.id, id),
          eq(s.sleepSessions.userId, userId),
          eq(s.sleepSessions.manualEntry, true),
          isNull(s.sleepSessions.deletedAt),
        ))
        .returning({ id: s.sleepSessions.id, date: s.sleepSessions.date })
      if (hit.length !== 1) return false
      // Only when no other live night (a device night or another typed one) remains on that wake
      // date: the score then belongs to that night and the next read recomputes it. Only the two
      // sleep columns are cleared; readiness, the verdicts and every other derived column record
      // what the app said or are not about this night. `updated_at` moves so the delta pull carries
      // the null to the device (its apply writes every column as sent).
      await tx.update(s.ouraDailyDerived)
        .set({ sleepScore: null, sleepContributors: null, updatedAt: now })
        .where(and(
          eq(s.ouraDailyDerived.userId, userId),
          eq(s.ouraDailyDerived.day, hit[0].date),
          or(isNotNull(s.ouraDailyDerived.sleepScore), isNotNull(s.ouraDailyDerived.sleepContributors)),
          sql`NOT EXISTS (SELECT 1 FROM sleep_sessions o WHERE o.user_id = ${userId}
                AND o.date = ${hit[0].date} AND o.deleted_at IS NULL)`,
        ))
      return true
    })
    if (removed) return 'removed'
    const [row] = await this.db
      .select({ manualEntry: s.sleepSessions.manualEntry, deletedAt: s.sleepSessions.deletedAt })
      .from(s.sleepSessions)
      .where(and(eq(s.sleepSessions.id, id), eq(s.sleepSessions.userId, userId)))
      .limit(1)
    if (!row) return 'not_found'
    if (!row.manualEntry) return 'not_manual'
    return 'already_removed'
  }

  async getExerciseMuscleAssignments(names: string[]): Promise<Record<string, MuscleAssignment[]>> {
    if (names.length === 0) return {}
    const rows = await this.db
      .select({ name: s.exerciseLibrary.name, muscles: s.exerciseLibrary.muscles })
      .from(s.exerciseLibrary)
      .where(inArray(s.exerciseLibrary.name, names))
    const result: Record<string, MuscleAssignment[]> = {}
    for (const row of rows) {
      result[row.name] = (row.muscles as MuscleAssignment[]) ?? []
    }
    return result
  }

  async getExerciseTypes(names: string[]): Promise<Record<string, string>> {
    if (names.length === 0) return {}
    const rows = await this.db
      .select({ name: s.exerciseLibrary.name, exerciseType: s.exerciseLibrary.exerciseType })
      .from(s.exerciseLibrary)
      .where(inArray(s.exerciseLibrary.name, names))
    const result: Record<string, string> = {}
    for (const row of rows) {
      if (row.exerciseType) result[row.name] = row.exerciseType
    }
    return result
  }

  async getExerciseEquipment(names: string[]): Promise<Record<string, string[]>> {
    if (names.length === 0) return {}
    const rows = await this.db
      .select({ name: s.exerciseLibrary.name, equipment: s.exerciseLibrary.equipment })
      .from(s.exerciseLibrary)
      .where(inArray(s.exerciseLibrary.name, names))
    const result: Record<string, string[]> = {}
    for (const row of rows) {
      result[row.name] = row.equipment ?? []
    }
    return result
  }

  async getTimingAuditData(userId: string, sinceDays: number) {
    const baselineDateStr = await this.getTimingBaselineDate(userId)
    const baselineMidnight = baselineDateStr ? dateStrMidnightInTz(baselineDateStr) : null
    const since = clampWindowStart(new Date(Date.now() - sinceDays * 86_400_000), baselineMidnight)
    const wsRows = await this.db
      .select({
        id: s.workoutSessions.id,
        startedAt: s.workoutSessions.startedAt,
        completedAt: s.workoutSessions.completedAt,
        warmupEndedAt: s.workoutSessions.warmupEndedAt,
        pausedSec: s.workoutSessions.pausedSec,
      })
      .from(s.workoutSessions)
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, since), isNull(s.workoutSessions.deletedAt), sql.raw(notEmptiedWorkoutSql())))
    const wsIds = wsRows.map(r => r.id)
    if (wsIds.length === 0) return { sets: [], exercises: [], sessions: [] }

    const elRows = await this.db
      .select({
        id: s.exerciseLogs.id,
        workoutSessionId: s.exerciseLogs.workoutSessionId,
        exerciseName: s.exerciseLogs.exerciseName,
        interExerciseRestSec: s.exerciseLogs.interExerciseRestSec,
        equipment: s.exerciseLibrary.equipment,
      })
      .from(s.exerciseLogs)
      .leftJoin(s.exerciseLibrary, eq(s.exerciseLogs.exerciseName, s.exerciseLibrary.name))
      .where(and(inArray(s.exerciseLogs.workoutSessionId, wsIds), isNull(s.exerciseLogs.deletedAt)))

    const elIds = elRows.map(r => r.id)
    const setRows = elIds.length
      ? await this.db
          .select({
            exerciseLogId: s.setLogs.exerciseLogId,
            setNumber: s.setLogs.setNumber,
            reps: s.setLogs.reps,
            setTimeSec: s.setLogs.setTimeSec,
            restTimeSec: s.setLogs.restTimeSec,
            setStartMs: s.setLogs.setStartMs,
          })
          .from(s.setLogs)
          .where(and(inArray(s.setLogs.exerciseLogId, elIds), isNull(s.setLogs.deletedAt)))
      : []

    const elById = new Map(elRows.map(r => [r.id, r]))
    return {
      sessions: wsRows.map(r => ({
        workoutSessionId: r.id,
        startedAt: r.startedAt.getTime(),
        completedAt: r.completedAt?.getTime() ?? null,
        warmupEndedAt: r.warmupEndedAt?.getTime() ?? null,
        pausedSec: r.pausedSec ?? null,
      })),
      exercises: elRows.map(r => ({
        workoutSessionId: r.workoutSessionId,
        exerciseName: r.exerciseName,
        equipment: r.equipment ?? [],
        interExerciseRestSec: r.interExerciseRestSec ?? null,
      })),
      sets: setRows.map(r => {
        const el = elById.get(r.exerciseLogId)!
        return {
          workoutSessionId: el.workoutSessionId,
          exerciseName: el.exerciseName,
          equipment: el.equipment ?? [],
          setNumber: r.setNumber,
          reps: r.reps,
          setTimeSec: r.setTimeSec ?? null,
          restTimeSec: r.restTimeSec ?? null,
          setStartMs: r.setStartMs ?? null,
        }
      }),
    }
  }

  async listMoodLogs(userId: string, from: string, to: string): Promise<MoodLog[]> {
    const rows = await this.db.select().from(s.moodLogs)
      .where(and(
        eq(s.moodLogs.userId, userId),
        gte(s.moodLogs.logDate, from),
        lte(s.moodLogs.logDate, to),
        isNull(s.moodLogs.deletedAt),
      ))
      .orderBy(desc(s.moodLogs.logDate))
    return rows.map(r => ({
      id: r.id, userId: r.userId, logDate: r.logDate,
      energyLevel: r.energyLevel as import('@trainingai/shared/types/mood').EnergyLevel,
      sleepQuality: r.sleepQuality as import('@trainingai/shared/types/mood').SleepQuality,
      bodyState: (r.bodyState ?? []) as import('@trainingai/shared/types/mood').BodyState[],
      soreMuscles: r.soreMuscles ?? [],
      // BF-173. Null stays null: "unknown", not "none were suggestions".
      suggestedSoreMuscles: r.suggestedSoreMuscles ?? null,
      createdAt: r.createdAt,
    }))
  }

  async incrementWaterLog(userId: string, date: string, ml: number): Promise<void> {
    await this.applyWaterDelta(this.db, userId, date, ml)
  }

  /**
   * The one statement that applies a signed water delta to a day's row (never a read then a write, so
   * two concurrent deltas cannot race). The new total is `GREATEST(0, LEAST(WATER_ML_MAX, old + delta))`,
   * and a total of 0 is stored as NULL: readers treat a non-null `water_ml` as "logged" (readiness
   * scores hydration at 0 rather than dropping the part), so an undone log must leave the day as it was
   * before the log. A negative delta only ever UPDATEs, so a correction on a day with no row creates no
   * row. The cap also bounds the frozen web route, whose own 5,000 ml per call is unchanged. Note the
   * floor makes a correction that overshoots lossy: -500 on 200 ml then +300 is 300, while +300 then
   * -500 is nothing. Two devices' deltas that stay inside [0, max] sum in any order.
   */
  private async applyWaterDelta(
    db: Pick<typeof this.db, 'insert' | 'update'>, userId: string, date: string, ml: number,
  ): Promise<void> {
    if (ml < 0) {
      await db.update(s.bodyMetrics)
        .set({ waterMl: sql`NULLIF(GREATEST(0, LEAST(${WATER_ML_MAX}, COALESCE(${s.bodyMetrics.waterMl}, 0) + ${ml})), 0)` })
        .where(and(eq(s.bodyMetrics.userId, userId), eq(s.bodyMetrics.date, date)))
      return
    }
    await db.insert(s.bodyMetrics)
      .values({ userId, date, waterMl: Math.min(WATER_ML_MAX, ml) || null })
      .onConflictDoUpdate({
        target: [s.bodyMetrics.userId, s.bodyMetrics.date],
        set: { waterMl: sql`NULLIF(GREATEST(0, LEAST(${WATER_ML_MAX}, COALESCE(${s.bodyMetrics.waterMl}, 0) + ${ml})), 0)` },
      })
  }

  /**
   * Q-481 — the same increment, but at most once per outbox mutation id.
   *
   * The outbox delivers at-least-once: a push that reaches the server and commits but whose response
   * is lost stays `pending` on the device and is re-pushed. Every other push branch upserts on
   * `(user_id, date)` or a client-supplied row id and survives that; this one adds, so three
   * deliveries of one 250 ml quick-add measured 750 ml.
   *
   * Claim-then-apply rather than check-then-apply. `ON CONFLICT DO NOTHING … RETURNING` makes the
   * claim itself the exclusion, so two concurrent replays of one id cannot both read "not applied"
   * and both add — the same reason `completeWorkoutSession` reads its own affected-row count
   * (Q-473) instead of a prior SELECT. Both statements share a transaction, so a failed increment
   * releases the claim and the mutation is retried rather than silently swallowed.
   *
   * Note this does NOT make the *write* idempotent, and must not be changed to: an absolute set
   * would reintroduce SYNC-P7, where two genuinely distinct concurrent adds clobber instead of
   * summing. Distinct adds still sum; only a repeat of the same id is refused.
   */
  async incrementWaterLogOnce(userId: string, date: string, ml: number, mutationId: string): Promise<boolean> {
    // Opportunistic prune off the write path — this app has no cron layer, so that is the
    // established shape (`retention-throttle.ts`, and the two oura_heartrate/rr_intervals sites).
    // A ledger with no caller for its prune is the Q-538 mistake, and this table would grow one row
    // per quick-add forever.
    //
    // 90 days is far past anything that can still be replayed: a replay only happens because the
    // device lost the *response* to a push the server already committed, and it re-pushes on the
    // next sync after reconnect. The row is only load-bearing between those two moments.
    const now = Date.now()
    if (shouldPrune(PostgresWorkoutRepository.lastAppliedMutationsPrune, now, APPLIED_MUTATIONS_PRUNE_THROTTLE_MS)) {
      PostgresWorkoutRepository.lastAppliedMutationsPrune = now
      this.db.execute(sql`DELETE FROM applied_mutations WHERE applied_at < now() - interval '90 days'`)
        .catch(err => logError('[prune] applied_mutations failed:', err))
    }

    return this.db.transaction(async tx => {
      const claimed = await tx.insert(s.appliedMutations)
        .values({ userId, mutationId })
        .onConflictDoNothing()
        .returning({ mutationId: s.appliedMutations.mutationId })
      if (claimed.length === 0) return false

      await this.applyWaterDelta(tx, userId, date, ml)
      return true
    })
  }

  async getUserGoals(userId: string): Promise<UserGoals> {
    const [row] = await this.db
      .select({
        stepsGoal:       s.users.stepsGoal,
        stepsGoalType:   s.users.stepsGoalType,
        sleepGoalHours:  s.users.sleepGoalHours,
        calorieGoal:     s.users.calorieGoal,
        calorieGoalType: s.users.calorieGoalType,
        waterGoalMl:     s.users.waterGoalMl,
        waterGoalType:   s.users.waterGoalType,
        targetWeightKg:  s.users.targetWeightKg,
        targetBfPct:     s.users.targetBfPct,
      })
      .from(s.users)
      .where(eq(s.users.id, userId))
    return {
      stepsGoal:       row?.stepsGoal       ?? null,
      stepsGoalType:   (row?.stepsGoalType   as 'daily' | 'weekly' | null) ?? null,
      sleepGoalHours:  row?.sleepGoalHours   ?? null,
      calorieGoal:     row?.calorieGoal      ?? null,
      calorieGoalType: (row?.calorieGoalType as 'daily' | 'weekly' | 'own' | null) ?? null,
      waterGoalMl:     row?.waterGoalMl      ?? null,
      waterGoalType:   (row?.waterGoalType   as 'daily' | 'weekly' | null) ?? null,
      targetWeightKg:  row?.targetWeightKg   ?? null,
      targetBfPct:     row?.targetBfPct      ?? null,
    }
  }

  async updateUserGoals(userId: string, goals: Partial<UserGoals>): Promise<void> {
    const set: Record<string, unknown> = {}
    if (goals.stepsGoal       !== undefined) set.stepsGoal       = goals.stepsGoal
    if (goals.stepsGoalType   !== undefined) set.stepsGoalType   = goals.stepsGoalType
    if (goals.sleepGoalHours  !== undefined) set.sleepGoalHours  = goals.sleepGoalHours
    if (goals.calorieGoal     !== undefined) set.calorieGoal     = goals.calorieGoal
    if (goals.calorieGoalType !== undefined) set.calorieGoalType = goals.calorieGoalType
    if (goals.waterGoalMl     !== undefined) set.waterGoalMl     = goals.waterGoalMl
    if (goals.waterGoalType   !== undefined) set.waterGoalType   = goals.waterGoalType
    if (goals.targetWeightKg  !== undefined) set.targetWeightKg  = goals.targetWeightKg
    if (goals.targetBfPct     !== undefined) set.targetBfPct     = goals.targetBfPct
    if (Object.keys(set).length === 0) return
    await this.db.update(s.users).set(set).where(eq(s.users.id, userId))
  }

  async getUserPreferences(userId: string): Promise<UserPreferences> {
    const [row] = await this.db
      .select({ preferences: s.users.preferences })
      .from(s.users)
      .where(eq(s.users.id, userId))
    return (row?.preferences ?? {}) as UserPreferences
  }

  async updateUserPreferences(userId: string, patch: Record<string, unknown>): Promise<UserPreferences> {
    // Read-modify-write under a row lock, not a bare read then update: the whole point of this
    // feature is two devices holding the same account, and an unlocked read-modify-write there
    // silently drops whichever device's key lost the race — the exact failure the feature exists
    // to remove. The lock is held for one merge of a small object.
    return this.db.transaction(async tx => {
      const [row] = await tx
        .select({ preferences: s.users.preferences })
        .from(s.users)
        .where(eq(s.users.id, userId))
        .for('update')
      if (!row) throw new Error('User not found')
      const merged = mergePreferences((row.preferences ?? {}) as UserPreferences, patch)
      await tx.update(s.users).set({ preferences: merged }).where(eq(s.users.id, userId))
      return merged
    })
  }

  // ── Mood ──────────────────────────────────────────────────────────────────
  async getMoodLog(userId: string, date: string): Promise<import('@trainingai/shared/types/mood').MoodLog | null> {
    const [r] = await this.db.select().from(s.moodLogs)
      .where(and(eq(s.moodLogs.userId, userId), eq(s.moodLogs.logDate, date), isNull(s.moodLogs.deletedAt)))
      .limit(1)
    if (!r) return null
    return {
      id: r.id, userId: r.userId, logDate: r.logDate,
      energyLevel: r.energyLevel as import('@trainingai/shared/types/mood').EnergyLevel,
      sleepQuality: r.sleepQuality as import('@trainingai/shared/types/mood').SleepQuality,
      bodyState: (r.bodyState ?? []) as import('@trainingai/shared/types/mood').BodyState[],
      soreMuscles: r.soreMuscles ?? [],
      // BF-173. Null stays null: "unknown", not "none were suggestions".
      suggestedSoreMuscles: r.suggestedSoreMuscles ?? null,
      createdAt: r.createdAt,
    }
  }

  async saveMoodLog(userId: string, log: Omit<import('@trainingai/shared/types/mood').MoodLog, 'id' | 'userId' | 'createdAt'>, timezone: string = DEFAULT_TZ): Promise<import('@trainingai/shared/types/mood').MoodLog> {
    // BF-173. Provenance is recorded at WRITE time, never re-derived at score time. Re-deriving is
    // the option the owner weighed and rejected: it suppresses the clamp whenever a muscle happens
    // to be under-recovered, which discards exactly the case the check-in exists for — the lifter
    // saying the model is wrong. Recorded once, a muscle the lifter volunteered keeps clamping even
    // after its own recovery later falls below the suggestion threshold.
    //
    // The caller may supply the list it actually displayed; when it does not, the server derives
    // what it would itself have suggested. Without that fallback the column stays empty until the
    // check-in sheet is taught to send it, and the defect goes on shipping meanwhile. The
    // fallback's limit is why the caller's list wins when present: a muscle the lifter volunteered
    // that ALSO meets the suggestion conditions is indistinguishable from an accepted one here.
    const provenance = log.suggestedSoreMuscles
      ?? await this.deriveSuggestedSoreMuscles(userId, log.soreMuscles, log.logDate, timezone)

    const [r] = await this.db.insert(s.moodLogs)
      .values({
        userId, logDate: log.logDate,
        energyLevel: log.energyLevel,
        sleepQuality: log.sleepQuality,
        bodyState: log.bodyState,
        soreMuscles: log.soreMuscles,
        suggestedSoreMuscles: provenance,
      })
      .onConflictDoUpdate({
        target: [s.moodLogs.userId, s.moodLogs.logDate],
        set: {
          energyLevel:  sql`EXCLUDED.energy_level`,
          sleepQuality: sql`EXCLUDED.sleep_quality`,
          bodyState:    sql`EXCLUDED.body_state`,
          soreMuscles:  sql`EXCLUDED.sore_muscles`,
          // #4548: no provenance (a lost read, above) leaves the stored one as it is.
          ...(provenance == null ? {} : { suggestedSoreMuscles: sql`EXCLUDED.suggested_sore_muscles` }),
        },
      })
      .returning()
    return {
      id: r.id, userId: r.userId, logDate: r.logDate,
      energyLevel: r.energyLevel as import('@trainingai/shared/types/mood').EnergyLevel,
      sleepQuality: r.sleepQuality as import('@trainingai/shared/types/mood').SleepQuality,
      bodyState: (r.bodyState ?? []) as import('@trainingai/shared/types/mood').BodyState[],
      soreMuscles: r.soreMuscles ?? [],
      suggestedSoreMuscles: r.suggestedSoreMuscles ?? null,
      createdAt: r.createdAt,
    }
  }

  /**
   * BF-173. Which of these ticks would `suggestedSoreMuscles` itself have produced right now? Goes
   * through the same shared function the check-in sheet calls, so the two cannot drift into two
   * answers for one question.
   *
   * Returns `[]` rather than throwing if the recovery feed cannot be built: `[]` means "none were
   * suggestions", which scores every tick the pre-BF-173 way. A check-in must never fail to save
   * because provenance could not be worked out.
   */
  /**
   * RV-62 — the window anchors at the check-in's own local midnight, not at `Date.now()` minus a
   * fixed number of milliseconds. The ms-offset form straddles two local days and merges them, and
   * it is the pattern CLAUDE.md's Date Arithmetic rule names outright; I shipped it here in BF-173
   * and a review caught it.
   *
   * **It is keyed on `logDate` rather than on today**, which is stricter than the rule asks: a
   * check-in saved for a particular day should read the seven days ending on that day, not the
   * seven ending now. Normally they are the same day and it costs nothing.
   *
   * **What the skew can and cannot do, measured rather than assumed.** A session entering or
   * leaving at the seven-day edge can NOT by itself change a suggestion: `suggestedSoreMuscles`
   * only considers muscles whose latest bout is within `SORENESS_EXPECTED_WITHIN_HOURS` (48), and
   * an edge session is ~168 hours old. The one path that does reach the verdict is indirect —
   * `computeMuscleRecovery` takes the MEDIAN bout volume per muscle as `typical`, and `tau` scales
   * with `latest.volumeKg / typical`. Adding or dropping one old bout can move that median, which
   * moves `tau`, which moves `pct` for a muscle trained recently enough to be eligible. So it flips
   * a verdict only for a muscle already sitting near the 85% line. Narrow, real, and worth stating
   * precisely so nobody re-derives it as either "harmless" or "a live scoring bug".
   */
  private async deriveSuggestedSoreMuscles(
    userId: string, sore: string[], logDate: string, timezone: string,
  ): Promise<string[] | null> {
    if (sore.length === 0) return []
    try {
      const from = dateStrMidnightInTz(shiftDateStr(logDate, -7), timezone)
      const [recentWorkouts, muscleMap] = await Promise.all([
        this.getWorkoutSessionsFrom(userId, from),
        // RV-62's second half: `listExerciseLibrary()` selected every column of the whole catalogue
        // on every check-in save, and only the name→muscles mapping is read.
        // `computeMuscleRecovery` takes `Pick<ExerciseLibraryEntry, 'name' | 'muscles'>[]`, which is
        // exactly what this returns.
        this.listExerciseMuscleMap(),
      ])
      return suggestedSoreMuscles(computeMuscleRecovery(recentWorkouts, muscleMap), sore)
    } catch (err) {
      // #4548: a lost read is not "none were suggestions". `[]` was stored as the provenance, which
      // reads every ticked muscle as the lifter's own and clamps on it. Null is "unknown" (the
      // column's legacy value), and the save leaves any provenance already stored as it is.
      logError('[mood-log] reading what recovery would have suggested failed; storing no provenance:', err)
      return null
    }
  }

  async getDayCheckin(userId: string, logDate: string, phase: string): Promise<import('@trainingai/shared/types/day-checkin').DayCheckin | null> {
    const [r] = await this.db.select().from(s.dayCheckins)
      .where(and(eq(s.dayCheckins.userId, userId), eq(s.dayCheckins.logDate, logDate),
                 eq(s.dayCheckins.phase, phase), isNull(s.dayCheckins.deletedAt)))
      .limit(1)
    if (!r) return null
    return {
      id: r.id, userId: r.userId, logDate: r.logDate, phase: r.phase as 'evening' | 'morning',
      physicalTiredness: r.physicalTiredness, mentalDrain: r.mentalDrain, barelyMoved: r.barelyMoved,
      hydration: r.hydration, lateHeavyMeal: r.lateHeavyMeal,
      wakeMood: r.wakeMood, perceivedRecovery: r.perceivedRecovery, motivation: r.motivation,
      sleepQualityFeel: r.sleepQualityFeel, restingSoreness: r.restingSoreness,
      illnessContext: r.illnessContext as import('@trainingai/shared/types/day-checkin').IllnessContext | null,
      perceivedRecoveryTouched: r.perceivedRecoveryTouched, sleepQualityFeelTouched: r.sleepQualityFeelTouched,
      vsNormal: r.vsNormal as import('@trainingai/shared/types/day-checkin').VsNormal | null,
      vsQuestion: r.vsQuestion as import('@trainingai/shared/types/day-checkin').VsQuestion | null,
      vsNormalTouched: r.vsNormalTouched,
      soreMuscles: r.soreMuscles ?? [],
      journal: r.journal, foodLoggingCompletedAt: r.foodLoggingCompletedAt,
      createdAt: r.createdAt, updatedAt: r.updatedAt,
    }
  }

  async listDayCheckins(userId: string, from: string, to: string, phase: string): Promise<import('@trainingai/shared/types/day-checkin').DayCheckin[]> {
    const rows = await this.db.select().from(s.dayCheckins)
      .where(and(eq(s.dayCheckins.userId, userId), gte(s.dayCheckins.logDate, from), lte(s.dayCheckins.logDate, to),
                 eq(s.dayCheckins.phase, phase), isNull(s.dayCheckins.deletedAt)))
      .orderBy(asc(s.dayCheckins.logDate))
    return rows.map(r => ({
      id: r.id, userId: r.userId, logDate: r.logDate, phase: r.phase as 'evening' | 'morning',
      physicalTiredness: r.physicalTiredness, mentalDrain: r.mentalDrain, barelyMoved: r.barelyMoved,
      hydration: r.hydration, lateHeavyMeal: r.lateHeavyMeal,
      wakeMood: r.wakeMood, perceivedRecovery: r.perceivedRecovery, motivation: r.motivation,
      sleepQualityFeel: r.sleepQualityFeel, restingSoreness: r.restingSoreness,
      illnessContext: r.illnessContext as import('@trainingai/shared/types/day-checkin').IllnessContext | null,
      perceivedRecoveryTouched: r.perceivedRecoveryTouched, sleepQualityFeelTouched: r.sleepQualityFeelTouched,
      vsNormal: r.vsNormal as import('@trainingai/shared/types/day-checkin').VsNormal | null,
      vsQuestion: r.vsQuestion as import('@trainingai/shared/types/day-checkin').VsQuestion | null,
      vsNormalTouched: r.vsNormalTouched,
      soreMuscles: r.soreMuscles ?? [],
      journal: r.journal, foodLoggingCompletedAt: r.foodLoggingCompletedAt,
      createdAt: r.createdAt, updatedAt: r.updatedAt,
    }))
  }

  /**
   * Q-387: `foodLoggingCompletedAt` is deliberately OPTIONAL here and is left alone when omitted.
   * Finishing your food log and filling in the evening wellness check-in are separate acts on the
   * same row, and this upsert overwrites every column it names — so listing it unconditionally
   * would clear the flag every time the check-in was saved or edited. Pass `null` explicitly to
   * undo; pass nothing to leave it as it is.
   */
  async saveDayCheckin(userId: string, checkin: Omit<import('@trainingai/shared/types/day-checkin').DayCheckin, 'id' | 'userId' | 'createdAt' | 'updatedAt' | 'foodLoggingCompletedAt'> & { foodLoggingCompletedAt?: Date | null }, notGiven: readonly DayCheckinColumn[] = []): Promise<import('@trainingai/shared/types/day-checkin').DayCheckin> {
    // #5104. `notGiven` columns are still written on the day's first save; after that they keep what
    // is stored.
    const update = {
          physicalTiredness: sql`EXCLUDED.physical_tiredness`,
          mentalDrain:       sql`EXCLUDED.mental_drain`,
          barelyMoved:       sql`EXCLUDED.barely_moved`,
          hydration:         sql`EXCLUDED.hydration`,
          lateHeavyMeal:     sql`EXCLUDED.late_heavy_meal`,
          wakeMood:          sql`EXCLUDED.wake_mood`,
          perceivedRecovery: sql`EXCLUDED.perceived_recovery`,
          motivation:        sql`EXCLUDED.motivation`,
          sleepQualityFeel:  sql`EXCLUDED.sleep_quality_feel`,
          restingSoreness:   sql`EXCLUDED.resting_soreness`,
          illnessContext:            sql`EXCLUDED.illness_context`,
          perceivedRecoveryTouched:  sql`EXCLUDED.perceived_recovery_touched`,
          sleepQualityFeelTouched:   sql`EXCLUDED.sleep_quality_feel_touched`,
          vsNormal:               sql`EXCLUDED.vs_normal`,
          vsQuestion:             sql`EXCLUDED.vs_question`,
          vsNormalTouched:        sql`EXCLUDED.vs_normal_touched`,
          soreMuscles:       sql`EXCLUDED.sore_muscles`,
          journal:           sql`EXCLUDED.journal`,
    }
    const given: Partial<typeof update> = { ...update }
    for (const column of notGiven) delete given[column]
    const [r] = await this.db.insert(s.dayCheckins)
      .values({
        userId,
        logDate:           checkin.logDate,
        phase:             checkin.phase,
        physicalTiredness: checkin.physicalTiredness,
        mentalDrain:       checkin.mentalDrain,
        barelyMoved:       checkin.barelyMoved,
        hydration:         checkin.hydration,
        lateHeavyMeal:     checkin.lateHeavyMeal,
        wakeMood:          checkin.wakeMood,
        perceivedRecovery: checkin.perceivedRecovery,
        motivation:        checkin.motivation,
        sleepQualityFeel:  checkin.sleepQualityFeel,
        restingSoreness:   checkin.restingSoreness,
        illnessContext:            checkin.illnessContext,
        perceivedRecoveryTouched:  checkin.perceivedRecoveryTouched,
        sleepQualityFeelTouched:   checkin.sleepQualityFeelTouched,
        vsNormal:               checkin.vsNormal,
        vsQuestion:             checkin.vsNormal == null ? null : checkin.vsQuestion,
        vsNormalTouched:        checkin.vsNormal == null ? null : checkin.vsNormalTouched,
        soreMuscles:       checkin.soreMuscles,
        journal:           checkin.journal,
        foodLoggingCompletedAt: checkin.foodLoggingCompletedAt ?? null,
        updatedAt:         new Date(),
      })
      .onConflictDoUpdate({
        target: [s.dayCheckins.userId, s.dayCheckins.logDate, s.dayCheckins.phase],
        set: {
          ...given,
          // Only when the caller supplied one — otherwise keep whatever is stored (see the note
          // above; an unconditional EXCLUDED here clears the flag on every check-in save).
          ...(checkin.foodLoggingCompletedAt !== undefined
            ? { foodLoggingCompletedAt: sql`EXCLUDED.food_logging_completed_at` }
            : {}),
          updatedAt:         new Date(),
        },
      })
      .returning()
    return {
      id: r.id, userId: r.userId, logDate: r.logDate, phase: r.phase as 'evening' | 'morning',
      physicalTiredness: r.physicalTiredness, mentalDrain: r.mentalDrain, barelyMoved: r.barelyMoved,
      hydration: r.hydration, lateHeavyMeal: r.lateHeavyMeal,
      wakeMood: r.wakeMood, perceivedRecovery: r.perceivedRecovery, motivation: r.motivation,
      sleepQualityFeel: r.sleepQualityFeel, restingSoreness: r.restingSoreness,
      illnessContext: r.illnessContext as import('@trainingai/shared/types/day-checkin').IllnessContext | null,
      perceivedRecoveryTouched: r.perceivedRecoveryTouched, sleepQualityFeelTouched: r.sleepQualityFeelTouched,
      vsNormal: r.vsNormal as import('@trainingai/shared/types/day-checkin').VsNormal | null,
      vsQuestion: r.vsQuestion as import('@trainingai/shared/types/day-checkin').VsQuestion | null,
      vsNormalTouched: r.vsNormalTouched,
      soreMuscles: r.soreMuscles ?? [],
      journal: r.journal, foodLoggingCompletedAt: r.foodLoggingCompletedAt,
      createdAt: r.createdAt, updatedAt: r.updatedAt,
    }
  }

  // ── Blood panels ───────────────────────────────────────────────────────────

  /**
   * BF-1. One transaction: the panel, then its analytes, replacing any that were there.
   *
   * **Replace rather than append**, because this is the confirm target of a correct-then-save flow.
   * Extraction prefills, the owner fixes a misread decimal, and saves again — appending would leave
   * the wrong row beside the right one under the same key, and the unique constraint would reject
   * the corrected one rather than the stale one.
   */
  async saveBloodPanel(userId: string, panel: BloodPanelInput): Promise<BloodPanel> {
    return await this.db.transaction(async tx => {
      // #5173: an account deleted meanwhile is "not found", not a foreign-key failure or a missing row.
      if (!await lockAccountRow(tx as never, userId)) throw new NotFoundError('Account')
      // Look up, then update or insert. The unique index is on `COALESCE(lab_name, '')` — a
      // FUNCTIONAL index, which `onConflictDoUpdate` cannot name as a target — and reaching for raw
      // SQL to express it would put the ownership scope in a string. Inside this transaction the
      // read and the write cannot interleave, so the explicit branch is both correct and legible.
      const [existing] = await tx.select({ id: s.bloodPanels.id }).from(s.bloodPanels)
        .where(and(
          eq(s.bloodPanels.userId, userId),
          eq(s.bloodPanels.collectedOn, panel.collectedOn),
          panel.labName == null ? isNull(s.bloodPanels.labName) : eq(s.bloodPanels.labName, panel.labName),
        ))
        .limit(1)

      const [row] = existing
        ? await tx.update(s.bloodPanels)
            .set({ datePrecision: panel.datePrecision, source: panel.source, updatedAt: new Date(), deletedAt: null })
            // Scoped by user as well as by id: an id reached from a client is never the only guard.
            .where(and(eq(s.bloodPanels.id, existing.id), eq(s.bloodPanels.userId, userId)))
            .returning()
        : await tx.insert(s.bloodPanels)
            .values({
              userId,
              collectedOn:   panel.collectedOn,
              datePrecision: panel.datePrecision,
              labName:       panel.labName,
              source:        panel.source,
            })
            .returning()

      if (!row) throw new NotFoundError('Blood panel') // #5173: deleted since the look-up
      await tx.delete(s.bloodAnalytes).where(eq(s.bloodAnalytes.panelId, row.id))
      if (panel.analytes.length > 0) {
        await tx.insert(s.bloodAnalytes).values(panel.analytes.map((a: BloodAnalyte) => ({
          panelId:       row.id,
          analyteKey:    a.analyteKey,
          label:         a.label,
          unit:          a.unit,
          valueNum:      a.valueNum,
          valueOperator: a.valueOperator,
          refLow:        a.refLow,
          refHigh:       a.refHigh,
          flagText:      a.flagText,
        })))
      }
      return { ...panel, id: row.id }
    })
  }

  async listBloodPanels(userId: string, limit = 20): Promise<BloodPanel[]> {
    const panels = await this.db.select().from(s.bloodPanels)
      .where(and(eq(s.bloodPanels.userId, userId), isNull(s.bloodPanels.deletedAt)))
      .orderBy(desc(s.bloodPanels.collectedOn))
      .limit(limit)
    if (panels.length === 0) return []

    const rows = await this.db.select().from(s.bloodAnalytes)
      .where(inArray(s.bloodAnalytes.panelId, panels.map(p => p.id)))
      .orderBy(asc(s.bloodAnalytes.analyteKey))

    const byPanel = new Map<string, BloodAnalyte[]>()
    for (const r of rows) {
      if (!byPanel.has(r.panelId)) byPanel.set(r.panelId, [])
      byPanel.get(r.panelId)!.push(rowToAnalyte(r))
    }
    return panels.map(p => ({
      id: p.id,
      collectedOn: p.collectedOn,
      datePrecision: p.datePrecision as 'day' | 'month',
      labName: p.labName,
      source: p.source as 'manual' | 'extracted',
      analytes: byPanel.get(p.id) ?? [],
    }))
  }

  async deleteBloodPanel(userId: string, panelId: string): Promise<boolean> {
    const res = await this.db.update(s.bloodPanels)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(s.bloodPanels.id, panelId), eq(s.bloodPanels.userId, userId), isNull(s.bloodPanels.deletedAt)))
      .returning({ id: s.bloodPanels.id })
    return res.length > 0
  }

  // ── Rest days ──────────────────────────────────────────────────────────────

  /**
   * Record (or withdraw) a chosen rest day — BF-84's one write, called by both the web route and
   * the `rest_days` push branch, so the two paths cannot drift.
   *
   * Un-choosing tombstones instead of deleting. That matters more here than in most domains: the
   * choice used to live in a `localStorage` key that expired at midnight, so a mistap cost you
   * until you navigated away. Stored, a mistap is durable, and the undo has to be as reliable as
   * the mark. Re-choosing resurrects the same row rather than inserting a second one, which is
   * what the `(user_id, date)` unique index is for.
   */
  async setRestDay(userId: string, date: string, resting: boolean): Promise<void> {
    // #3890: the write itself is `writeRestDay`, which the weekly check-in's days off also call.
    await writeRestDay(this.db, userId, date, resting)
  }

  async isRestDayChosen(userId: string, date: string): Promise<boolean> {
    const [r] = await this.db.select({ id: s.restDays.id }).from(s.restDays)
      .where(and(eq(s.restDays.userId, userId), eq(s.restDays.date, date), isNull(s.restDays.deletedAt)))
      .limit(1)
    return r != null
  }

  async listRestDays(userId: string, from: string, to: string): Promise<string[]> {
    const rows = await this.db.select({ date: s.restDays.date }).from(s.restDays)
      .where(and(eq(s.restDays.userId, userId), gte(s.restDays.date, from), lte(s.restDays.date, to),
                 isNull(s.restDays.deletedAt)))
      .orderBy(asc(s.restDays.date))
    return rows.map(r => r.date)
  }

  async countWorkoutSessions(userId: string): Promise<number> {
    const result = await this.db.execute<{ count: string }>(
      sql`SELECT COUNT(*)::text as count FROM workout_sessions WHERE user_id = ${userId} AND completed_at IS NOT NULL AND deleted_at IS NULL`
    )
    const r = result.rows[0]
    return parseInt(r?.count ?? '0', 10)
  }

  async getFirstWorkoutDateForProgram(userId: string, programSessionIds: string[]): Promise<Date | null> {
    if (!programSessionIds.length) return null
    const rows = await this.db.select({ startedAt: s.workoutSessions.startedAt })
      .from(s.workoutSessions)
      .where(
        and(
          eq(s.workoutSessions.userId, userId),
          inArray(s.workoutSessions.programSessionId, programSessionIds),
          isNull(s.workoutSessions.deletedAt),
          sql.raw(notEmptiedWorkoutSql()),
        )
      )
      .orderBy(asc(s.workoutSessions.startedAt))
      .limit(1)
    return rows[0]?.startedAt ?? null
  }

  // ── Personal Records ───────────────────────────────────────────────────────
  async getPersonalRecord(userId: string, exerciseName: string): Promise<{ estimated1rm: number } | null> {
    const [r] = await this.db.select({ estimated1rm: s.personalRecords.estimated1rm })
      .from(s.personalRecords)
      .where(and(eq(s.personalRecords.userId, userId), eq(s.personalRecords.exerciseName, exerciseName)))
      .limit(1)
    return r ?? null
  }

  private async resolveExerciseId(exerciseName: string): Promise<string | null> {
    const [row] = await this.db.select({ id: s.exerciseLibrary.id })
      .from(s.exerciseLibrary)
      .where(eq(s.exerciseLibrary.name, exerciseName))
      .limit(1)
    return row?.id ?? null
  }

  // `achievedAt` defaults to now (a genuinely-new PR happened now). The reconcile
  // path passes the surviving best log's own loggedAt so a delete/edit doesn't
  // re-date a months-old PR to today (E1-6 — phantom "new PR" in digests/recaps).
  async upsertPersonalRecord(userId: string, exerciseName: string, estimated1rm: number, achievedAt: Date = new Date()): Promise<void> {
    const exerciseId = await this.resolveExerciseId(exerciseName)
    await this.db.insert(s.personalRecords)
      .values({ userId, exerciseName, exerciseId, estimated1rm, achievedAt })
      .onConflictDoUpdate({
        target: [s.personalRecords.userId, s.personalRecords.exerciseName],
        set: { estimated1rm, achievedAt, exerciseId },
      })
  }

  /** The user-entered starting 1RM. Unconditional by design — unlike a personal record this
   *  is the user restating their own estimate, so a lower value is a correction, not a
   *  regression to be rejected. */
  async upsertExerciseEstimate(userId: string, exerciseName: string, estimated1rm: number): Promise<void> {
    const exerciseId = await this.resolveExerciseId(exerciseName)
    await this.db.insert(s.exerciseEstimates)
      .values({ userId, exerciseName, exerciseId, estimated1rm })
      .onConflictDoUpdate({
        target: [s.exerciseEstimates.userId, s.exerciseEstimates.exerciseName],
        set: { estimated1rm, exerciseId, updatedAt: new Date() },
      })
  }

  async getExerciseEstimates(userId: string): Promise<{ exerciseName: string; estimated1rm: number }[]> {
    return this.db
      .select({ exerciseName: s.exerciseEstimates.exerciseName, estimated1rm: s.exerciseEstimates.estimated1rm })
      .from(s.exerciseEstimates)
      .where(eq(s.exerciseEstimates.userId, userId))
  }

  // #3671. `achievedAt` is the set's own time (the log's `loggedAt`). Preview uploads a workout at
  // finish, or later when offline, so the upload time dated a 21:00 PR to the next morning.
  // #4021: `exerciseLogId` is the log this figure came from. The record step runs after the log's own
  // transaction commits, so a rename can move the log to a new name in between; writing under the name
  // the caller captured would leave an old-name record with no log behind it. So the log's CURRENT name
  // is re-read here, inside this transaction, and the figure lands on that. The log row is read
  // `FOR SHARE` first: a rename's UPDATE of the log then waits for this step (and the rename's record
  // lock follows ours in the same order, so no deadlock), and one that already committed is seen. The
  // record row's own lock below is not enough alone: with no record under the name there is nothing to
  // lock. A log that cannot be found for this user (deleted, not theirs) keeps the caller's name.
  async upsertPersonalRecordIfBetter(userId: string, exerciseName: string, estimated1rm: number, achievedAt: Date = new Date(), exerciseLogId?: string): Promise<boolean> {
    return this.db.transaction(async tx => {
      await lockAccountRow(tx as never, userId) // #5124: before the log row this holds
      let name = exerciseName
      if (exerciseLogId) {
        const [current] = await tx
          .select({ name: s.exerciseLogs.exerciseName })
          .from(s.exerciseLogs)
          .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
          .where(and(eq(s.exerciseLogs.id, exerciseLogId), eq(s.workoutSessions.userId, userId), isNull(s.exerciseLogs.deletedAt)))
          .for('share', { of: s.exerciseLogs })
        // #4316: a log that is deleted (or not the caller's) mints no record. A delete landing between the
        // log's commit and this step would otherwise leave a record standing on a log that is gone.
        if (!current) return false
        name = current.name
      }
      const [lib] = await tx.select({ id: s.exerciseLibrary.id }).from(s.exerciseLibrary)
        .where(eq(s.exerciseLibrary.name, name)).limit(1)
      const exerciseId = lib?.id ?? null
      const [existing] = await tx
        .select({ best: s.personalRecords.estimated1rm })
        .from(s.personalRecords)
        .where(and(eq(s.personalRecords.userId, userId), eq(s.personalRecords.exerciseName, name)))
        .for('update')
      if (existing && estimated1rm <= existing.best) return false
      await tx.insert(s.personalRecords)
        .values({ userId, exerciseName: name, exerciseId, estimated1rm, achievedAt })
        .onConflictDoUpdate({
          target: [s.personalRecords.userId, s.personalRecords.exerciseName],
          set: { estimated1rm, achievedAt, exerciseId },
        })
      return true
    })
  }

  // Recompute the all-time PR for an exercise from surviving exercise_logs (excluding
  // deload sessions — mirrors the log path's PR gate) after an edit or delete may have
  // invalidated the row personal_records currently points at. Corrects PRs downward.
  async reconcilePersonalRecord(userId: string, exerciseName: string): Promise<void> {
    const best = await this.bestQualifyingPersonalRecord(userId, exerciseName)
    if (!best) {
      await this.db.delete(s.personalRecords).where(and(
        eq(s.personalRecords.userId, userId), eq(s.personalRecords.exerciseName, exerciseName)))
      return
    }
    await this.upsertPersonalRecord(userId, exerciseName, best.estimated1rm, best.loggedAt)
  }

  // The best surviving log that may stand as the exercise's personal record: the one rule
  // `reconcilePersonalRecord` applies, read on its own so a report can say what reconciling would
  // do without doing it (#3801). Null when no log qualifies. `excludeSessionIds` answers as if those
  // sessions were tombstoned, so a dry run can say what a delete would do to the record (#3802).
  /** What a logged set must pass to hold a personal record. */
  private recordGates() {
    return [
      gt(s.exerciseLogs.estimated1rm, 0),
      // #3878: shouldCountTowardPr's plausibility gate (`oneRmImplausible`). An estimate it refused
      // at log time is still stored on the log, and without this one edit to the exercise made it
      // the all-time record. NaN and Infinity fail `<=` in Postgres, as they fail the function.
      lte(s.exerciseLogs.estimated1rm, MAX_PLAUSIBLE_ONE_RM_KG),
      isNull(s.exerciseLogs.deletedAt),
      isNull(s.workoutSessions.deletedAt),
      // Mirrors shouldCountTowardPr's per-exercise deload gate — unconditional, no
      // baseline exception (the exercise itself was cut, unlike a whole-session deload).
      eq(s.exerciseLogs.exerciseDeloaded, false),
      // Mirrors log-exercise.ts's isAnyDeload gate exactly, including NULL phase_type
      // (manual-mode programs never set it) counting as "not deload" — a plain `ne()`
      // comparison against NULL is unknown in SQL and would wrongly exclude those rows.
      or(
        eq(s.workoutSessions.phaseType, 'baseline'),
        and(
          or(isNull(s.workoutSessions.phaseType), ne(s.workoutSessions.phaseType, 'deload')),
          eq(s.workoutSessions.isEarlyDeload, false),
        ),
      ),
    ]
  }

  async bestQualifyingPersonalRecord(userId: string, exerciseName: string, opts: { excludeSessionIds?: string[] } = {}): Promise<{ estimated1rm: number; loggedAt: Date } | null> {
    const excluded = opts.excludeSessionIds ?? []
    const [best] = await this.db
      .select({ estimated1rm: s.exerciseLogs.estimated1rm, loggedAt: s.exerciseLogs.loggedAt })
      .from(s.exerciseLogs)
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        eq(s.exerciseLogs.exerciseName, exerciseName),
        ...(excluded.length ? [notInArray(s.workoutSessions.id, excluded)] : []),
        ...this.recordGates(),
      ))
      .orderBy(desc(s.exerciseLogs.estimated1rm), asc(s.exerciseLogs.loggedAt))
      .limit(1)
    if (!best?.estimated1rm || oneRmImplausible(best.estimated1rm)) return null
    return { estimated1rm: best.estimated1rm, loggedAt: best.loggedAt ?? new Date() }
  }

  // personal_records holds one row per exercise (the all-time best). This returns
  // exercises whose all-time-best estimated1rm was achieved within the window —
  // not every workout set logged in that window.
  async listRecentPersonalRecords(userId: string, from: Date, to: Date): Promise<{ exerciseName: string; estimated1rm: number; achievedAt: Date; exerciseType: string | null }[]> {
    return this.db
      .select({
        exerciseName: s.personalRecords.exerciseName,
        estimated1rm: s.personalRecords.estimated1rm,
        achievedAt: s.personalRecords.achievedAt,
        // A bodyweight record's estimated1rm is a BW_REF-relative index, not kilograms. Without
        // this the caller cannot tell the two apart, and comparing them ranks a 6-rep pull-up
        // above a 96 kg bench press.
        exerciseType: s.exerciseLibrary.exerciseType,
      })
      .from(s.personalRecords)
      .leftJoin(s.exerciseLibrary, eq(s.exerciseLibrary.id, s.personalRecords.exerciseId))
      .where(and(
        eq(s.personalRecords.userId, userId),
        gte(s.personalRecords.achievedAt, from),
        lte(s.personalRecords.achievedAt, to),
      ))
      .orderBy(desc(s.personalRecords.achievedAt))
  }

  async listPersonalRecords(userId: string, opts: { forPlan?: boolean; exerciseNames?: readonly string[] } = {}): Promise<Map<string, number>> {
    if (!opts.forPlan) {
      const rows = await this.db
        .select({ exerciseName: s.personalRecords.exerciseName, estimated1rm: s.personalRecords.estimated1rm })
        .from(s.personalRecords)
        .where(eq(s.personalRecords.userId, userId))
      return new Map(rows.map(r => [r.exerciseName, r.estimated1rm]))
    }
    // #5102: a best set in an empty workout is the record, and no planned weight comes from it. Where one
    // holds the record, planning gets the best of the other workouts instead, or nothing. One query for
    // every lift asked about.
    const names = opts.exerciseNames && [...opts.exerciseNames]
    if (names && names.length === 0) return new Map()
    const inEmpty = sql`${s.workoutSessions.phaseType} IS NOT DISTINCT FROM ${NO_PROGRAM_PHASE}`
    const elsewhere = sql`${s.workoutSessions.phaseType} IS DISTINCT FROM ${NO_PROGRAM_PHASE}`
    const result = await this.db.execute<{ exercise_name: string; estimated_1rm: number; empty_best: number | null; other_best: number | null }>(sql`
      SELECT ${s.personalRecords.exerciseName}, ${s.personalRecords.estimated1rm}, b.empty_best, b.other_best
      FROM ${s.personalRecords}
      LEFT JOIN (
        SELECT ${s.exerciseLogs.exerciseName} AS name,
          MAX(${s.exerciseLogs.estimated1rm}) FILTER (WHERE ${inEmpty}) AS empty_best,
          MAX(${s.exerciseLogs.estimated1rm}) FILTER (WHERE ${elsewhere}) AS other_best
        FROM ${s.exerciseLogs}
        INNER JOIN ${s.workoutSessions} ON ${s.workoutSessions.id} = ${s.exerciseLogs.workoutSessionId}
        WHERE ${and(
          eq(s.workoutSessions.userId, userId),
          ...(names ? [inArray(s.exerciseLogs.exerciseName, names)] : []),
          ...this.recordGates(),
        )}
        GROUP BY ${s.exerciseLogs.exerciseName}
      ) b ON b.name = ${s.personalRecords.exerciseName}
      WHERE ${and(eq(s.personalRecords.userId, userId), ...(names ? [inArray(s.personalRecords.exerciseName, names)] : []))}
    `)
    const records = new Map<string, number>()
    for (const row of result.rows) {
      const record = Number(row.estimated_1rm)
      const heldByEmpty = row.empty_best != null && Number(row.empty_best) >= record - 0.001
      if (!heldByEmpty) records.set(row.exercise_name, record)
      else if (row.other_best != null && !oneRmImplausible(Number(row.other_best))) records.set(row.exercise_name, Number(row.other_best))
    }
    return records
  }

  /**
   * One query for every lift (#5035): the newest log whose final set has reps, per logged name, with that
   * set. The choice mirrors `lastSetOf` (packages/shared/src/workout/last-set.ts). Indexes used:
   * `idx_ws_user_started`, `idx_el_ws` and `set_logs (exercise_log_id, set_number)`.
   */
  async listLastSets(userId: string) {
    const result = await this.db.execute<{
      exercise_name: string; logged_at: Date; weight_kg: number; reps: number; id: string; workout_session_id: string
    }>(sql`
      SELECT DISTINCT ON (el.exercise_name)
        el.exercise_name, el.logged_at, final.weight_kg, final.reps, el.id, el.workout_session_id
      FROM workout_sessions ws
      JOIN exercise_logs el ON el.workout_session_id = ws.id AND el.deleted_at IS NULL
      JOIN LATERAL (
        SELECT sl.weight_kg, sl.reps FROM set_logs sl
        WHERE sl.exercise_log_id = el.id AND sl.deleted_at IS NULL
        ORDER BY sl.set_number DESC
        LIMIT 1
      ) final ON final.reps > 0
      WHERE ws.user_id = ${userId} AND ws.deleted_at IS NULL
      ORDER BY el.exercise_name, el.logged_at DESC, el.id
    `)
    return result.rows.map(r => ({
      name: r.exercise_name, loggedAt: new Date(r.logged_at), weightKg: Number(r.weight_kg), reps: Number(r.reps),
      exerciseLogId: r.id, workoutSessionId: r.workout_session_id,
    }))
  }

  async listPersonalRecordsDated(userId: string): Promise<{ exerciseId: string | null; exerciseName: string; estimated1rm: number; achievedAt: Date; libraryEntryIsCustom: boolean }[]> {
    const rows = await this.db
      .select({
        exerciseId: s.personalRecords.exerciseId,
        exerciseName: s.personalRecords.exerciseName,
        estimated1rm: s.personalRecords.estimated1rm,
        achievedAt: s.personalRecords.achievedAt,
        createdBy: s.exerciseLibrary.createdBy,
      })
      .from(s.personalRecords)
      .leftJoin(s.exerciseLibrary, eq(s.exerciseLibrary.id, s.personalRecords.exerciseId))
      .where(eq(s.personalRecords.userId, userId))
      .orderBy(desc(s.personalRecords.achievedAt), s.personalRecords.exerciseName)
    // A catalogue row someone added (`created_by` set) is a custom exercise: the flag lets a caller
    // that shows these records to another person keep its id back.
    return rows.map(({ createdBy, ...r }) => ({ ...r, libraryEntryIsCustom: createdBy != null }))
  }

  async listMaxReps(userId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        exerciseName: s.exerciseLogs.exerciseName,
        maxReps: sql<number>`max(${s.setLogs.reps})`,
      })
      .from(s.setLogs)
      .innerJoin(s.exerciseLogs, eq(s.exerciseLogs.id, s.setLogs.exerciseLogId))
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(eq(s.workoutSessions.userId, userId), isNull(s.setLogs.deletedAt), isNull(s.exerciseLogs.deletedAt), isNull(s.workoutSessions.deletedAt)))
      .groupBy(s.exerciseLogs.exerciseName)
    return new Map(rows.map(r => [r.exerciseName, Number(r.maxReps)]))
  }

  // ── Data Tools ───────────────────────────────────────────────────────────
  async listLoggedExerciseNames(userId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ name: s.exerciseLogs.exerciseName })
      .from(s.exerciseLogs)
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(eq(s.workoutSessions.userId, userId), isNull(s.exerciseLogs.deletedAt), isNull(s.workoutSessions.deletedAt)))
      .orderBy(asc(s.exerciseLogs.exerciseName))
    return rows.map(r => r.name)
  }

  async listExerciseNamesFrom(userId: string, from: Date): Promise<string[]> {
    // The first row of each name in session order, then the names in that order: what flattening
    // the hydrated sessions and taking a Set gave, from three narrow columns.
    const rows = await this.db
      .selectDistinctOn([s.exerciseLogs.exerciseName], {
        name: s.exerciseLogs.exerciseName,
        startedAt: s.workoutSessions.startedAt,
        loggedAt: s.exerciseLogs.loggedAt,
      })
      .from(s.exerciseLogs)
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.startedAt, from),
        isNull(s.exerciseLogs.deletedAt), isNull(s.workoutSessions.deletedAt)))
      .orderBy(s.exerciseLogs.exerciseName, asc(s.workoutSessions.startedAt), asc(s.exerciseLogs.loggedAt))
    return rows
      .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.loggedAt.getTime() - b.loggedAt.getTime())
      .map(r => r.name)
  }

  async previewLbsToKgFix(userId: string, exerciseNames: string[], beforeDate: string, tz = DEFAULT_TZ): Promise<UnitFixResult> {
    if (exerciseNames.length === 0) return { logs: [], exercises: [] }
    const [y, m, d] = beforeDate.split('-').map(Number)
    const cutoff = aestMidnight(y, m, d, tz)

    const allLogs = await this.db.select({
      id: s.exerciseLogs.id,
      exerciseName: s.exerciseLogs.exerciseName,
      loggedAt: s.exerciseLogs.loggedAt,
      estimated1rm: s.exerciseLogs.estimated1rm,
      target80: s.exerciseLogs.target80,
      volume: s.exerciseLogs.volume,
      unitFixAppliedAt: s.exerciseLogs.unitFixAppliedAt,
    })
      .from(s.exerciseLogs)
      .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
      .where(and(
        eq(s.workoutSessions.userId, userId),
        inArray(s.exerciseLogs.exerciseName, exerciseNames),
        isNull(s.exerciseLogs.deletedAt),
        isNull(s.workoutSessions.deletedAt),
      ))
      .orderBy(asc(s.exerciseLogs.loggedAt))

    const inRangeIds = allLogs.filter(l => l.loggedAt < cutoff).map(l => l.id)
    const allSets = inRangeIds.length > 0
      ? await this.db.select({
          id: s.setLogs.id,
          exerciseLogId: s.setLogs.exerciseLogId,
          setNumber: s.setLogs.setNumber,
          weightKg: s.setLogs.weightKg,
          reps: s.setLogs.reps,
        })
          .from(s.setLogs)
          .where(and(inArray(s.setLogs.exerciseLogId, inRangeIds), isNull(s.setLogs.deletedAt)))
          .orderBy(asc(s.setLogs.setNumber))
      : []

    const prRows = await this.db.select({
      exerciseName: s.personalRecords.exerciseName,
      estimated1rm: s.personalRecords.estimated1rm,
    })
      .from(s.personalRecords)
      .where(and(eq(s.personalRecords.userId, userId), inArray(s.personalRecords.exerciseName, exerciseNames)))

    const fix = computeLbsToKgFix(exerciseNames, allLogs, allSets, new Map(prRows.map(r => [r.exerciseName, r.estimated1rm])), cutoff)
    return toUnitFixResult(fix)
  }

  async applyLbsToKgFix(userId: string, exerciseNames: string[], beforeDate: string, tz = DEFAULT_TZ): Promise<UnitFixResult> {
    if (exerciseNames.length === 0) return { logs: [], exercises: [] }
    const [y, m, d] = beforeDate.split('-').map(Number)
    const cutoff = aestMidnight(y, m, d, tz)

    return this.db.transaction(async tx => {
      await lockAccountRow(tx as never, userId) // #5124
      const allLogs = await tx.select({
        id: s.exerciseLogs.id,
        exerciseName: s.exerciseLogs.exerciseName,
        loggedAt: s.exerciseLogs.loggedAt,
        estimated1rm: s.exerciseLogs.estimated1rm,
        target80: s.exerciseLogs.target80,
        volume: s.exerciseLogs.volume,
        unitFixAppliedAt: s.exerciseLogs.unitFixAppliedAt,
      })
        .from(s.exerciseLogs)
        .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.exerciseLogs.workoutSessionId))
        .where(and(
          eq(s.workoutSessions.userId, userId),
          inArray(s.exerciseLogs.exerciseName, exerciseNames),
          // Same rows the preview showed the owner (it skips tombstoned logs and sessions).
          isNull(s.exerciseLogs.deletedAt),
          isNull(s.workoutSessions.deletedAt),
        ))
        .orderBy(asc(s.exerciseLogs.loggedAt))

      const inRangeIds = allLogs.filter(l => l.loggedAt < cutoff).map(l => l.id)
      const allSets = inRangeIds.length > 0
        ? await tx.select({
            id: s.setLogs.id,
            exerciseLogId: s.setLogs.exerciseLogId,
            setNumber: s.setLogs.setNumber,
            weightKg: s.setLogs.weightKg,
            reps: s.setLogs.reps,
          })
            .from(s.setLogs)
            .where(and(inArray(s.setLogs.exerciseLogId, inRangeIds), isNull(s.setLogs.deletedAt)))
            .orderBy(asc(s.setLogs.setNumber))
        : []

      const prRows = await tx.select({
        exerciseName: s.personalRecords.exerciseName,
        estimated1rm: s.personalRecords.estimated1rm,
      })
        .from(s.personalRecords)
        .where(and(eq(s.personalRecords.userId, userId), inArray(s.personalRecords.exerciseName, exerciseNames)))

      const fix = computeLbsToKgFix(exerciseNames, allLogs, allSets, new Map(prRows.map(r => [r.exerciseName, r.estimated1rm])), cutoff)

      // Issue 2383: claim each log first, in the statement that rewrites it, and only while its
      // marker is still unset. A concurrent Apply that got there first leaves zero rows here, so this
      // one skips that log's sets instead of converting them a second time.
      // Issue 2716: `updated_at` moves on every row converted, on the log and on each of its sets,
      // because the delta pull cursors exercise_logs and set_logs on their own `updated_at`. The
      // `trg_set_updated_at` trigger (migration 069) does the same on any UPDATE; it is set here too so
      // delivery does not depend on a trigger nobody reads when editing this function.
      const now = new Date()
      const converted: LbsToKgFixLog[] = []
      for (const log of fix.logs) {
        const claimed = await tx.update(s.exerciseLogs)
          // Issue 2721: `clientEditedAt` marks the fix as the newest decided copy, so a phone that
          // edited this log offline before the fix cannot push the lbs-as-kg weights back over it.
          .set({ estimated1rm: log.newEstimated1rm, target80: log.newTarget80, volume: log.newVolume, unitFixAppliedAt: now, updatedAt: now, clientEditedAt: now })
          .where(and(
            eq(s.exerciseLogs.id, log.exerciseLogId), isNull(s.exerciseLogs.unitFixAppliedAt),
            // #4621: the log's session is this person's, in the write itself.
            sql`EXISTS (SELECT 1 FROM workout_sessions ws WHERE ws.id = exercise_logs.workout_session_id AND ws.user_id = ${userId})`,
          ))
          .returning({ id: s.exerciseLogs.id })
        if (claimed.length === 0) continue
        for (const set of log.sets) {
          const written = await tx.update(s.setLogs)
            .set({ weightKg: set.newWeightKg, intensityPct: set.newIntensityPct, updatedAt: now })
            .where(and(
              eq(s.setLogs.id, set.id), eq(s.setLogs.exerciseLogId, log.exerciseLogId),
              sql`EXISTS (SELECT 1 FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
                WHERE el.id = set_logs.exercise_log_id AND ws.user_id = ${userId})`,
            ))
            .returning({ id: s.setLogs.id })
          // #4621: a set that left this account since it was read wrote nothing; the whole fix rolls back
          // rather than leave a log converted with a set that was not.
          if (written.length === 0) throw new NotFoundError('Set')
        }
        converted.push(log)
      }
      fix.logs = converted

      // Nothing converted (a repeat Apply) means nothing moved, so the personal record stays as it is.
      for (const ex of converted.length === 0 ? [] : fix.exercises) {
        if (ex.newPersonalRecord != null && ex.newPersonalRecord > 0) {
          await tx.insert(s.personalRecords)
            .values({
              userId, exerciseName: ex.exerciseName,
              estimated1rm: ex.newPersonalRecord,
              achievedAt: ex.newPersonalRecordAchievedAt ?? new Date(),
            })
            .onConflictDoUpdate({
              target: [s.personalRecords.userId, s.personalRecords.exerciseName],
              set: { estimated1rm: ex.newPersonalRecord, achievedAt: ex.newPersonalRecordAchievedAt ?? new Date() },
            })
        }
      }

      return toUnitFixResult(fix)
    })
  }

  // ── Nutrition (delegated to slices/nutrition.ts) ───────────────────────────

  async listMealTypes(userId: string) { return n.listMealTypes(this.db, userId) }
  listMealLoggingStatuses(userId: string, date: string) { return mealLogging.listMealLoggingStatuses(this.db, userId, date) }
  listMealLoggingStatusesRange(userId: string, from: string, to: string) { return mealLogging.listMealLoggingStatusesRange(this.db, userId, from, to) }
  ensureMealLoggingDay(userId: string, date: string) { return mealLogging.ensureMealLoggingDay(this.db, userId, date) }
  setMealLoggingStatus(userId: string, date: string, mealTypeId: string, skipped: boolean, decisionId: string) { return mealLogging.setMealLoggingStatus(this.db, userId, date, mealTypeId, skipped, decisionId) }
  listMealLoggingCompleteness(userId: string, from: string, to: string) { return mealLogging.listMealLoggingCompleteness(this.db, userId, from, to) }
  async createMealType(userId: string, data: Omit<MealType, 'id' | 'userId' | 'createdAt'>) { return n.createMealType(this.db, userId, data) }
  async updateMealType(id: string, userId: string, data: Partial<Omit<MealType, 'id' | 'userId' | 'createdAt'>>) { return n.updateMealType(this.db, id, userId, data) }
  async deleteMealType(id: string, userId: string) { return n.deleteMealType(this.db, id, userId) }
  async countLiveFoodLogsForMealType(userId: string, mealTypeId: string) { return n.countLiveFoodLogsForMealType(this.db, userId, mealTypeId) }
  async reassignAndDeleteMealType(userId: string, fromId: string, toId: string) { return n.reassignAndDeleteMealType(this.db, userId, fromId, toId) }
  async reorderMealTypes(userId: string, orderedIds: string[]) { return n.reorderMealTypes(this.db, userId, orderedIds) }
  async seedDefaultMealTypes(userId: string) { return n.seedDefaultMealTypes(this.db, userId) }
  async createFoodItem(userId: string, data: Omit<FoodItem, 'id' | 'userId' | 'createdAt'> & { id?: string }, opts?: { reuseExisting?: boolean }) { return n.createFoodItem(this.db, userId, data, opts) }
  async searchFoodItems(userId: string, query: string) { return n.searchFoodItems(this.db, userId, query) }
  async findFoodItemsByBarcode(userId: string, barcode: string) { return n.findFoodItemsByBarcode(this.db, userId, barcode) }
  async listFoodItemsByNames(userId: string, names: readonly string[]) { return n.listFoodItemsByNames(this.db, userId, names) }
  async getFoodItemById(userId: string, id: string) { return n.getFoodItemById(this.db, userId, id) }
  async listFoodItemPhotos(userId: string, ids: readonly string[]) { return n.listFoodItemPhotos(this.db, userId, ids) }
  async listRetiredFoodItems(userId: string, since: Date) { return n.listRetiredFoodItems(this.db, userId, since) }
  async getSupplementDayLog(userId: string, supplementId: string, date: string) { return n.getSupplementDayLog(this.db, userId, supplementId, date) }
  async listSupplementLogsInRange(userId: string, supplementId: string, from: string, to: string) { return n.listSupplementLogsInRange(this.db, userId, supplementId, from, to) }
  async listSupplementDaysTakenInRange(userId: string, from: string, to: string) { return n.listSupplementDaysTakenInRange(this.db, userId, from, to) }
  async countRatedSetAndFeltDays(userId: string, from: string, to: string, tz: string) { return coverageSlice.countRatedSetAndFeltDays(this.db, userId, from, to, tz) }
  async listFoodLogs(userId: string, date: string) { return n.listFoodLogs(this.db, userId, date) }
  async createFoodLog(userId: string, data: Pick<FoodLog, 'date' | 'mealTypeId' | 'foodItemId' | 'quantityMultiplier'>
    & { id?: string; loggedAt?: Date; savedMealId?: string | null; mealGroupId?: string | null; mealGroupName?: string | null }) { return n.createFoodLog(this.db, userId, data) }
  async foodLogRefsValid(userId: string, mealTypeId: string, foodItemId: string, savedMealId?: string | null) { return n.foodLogRefsValid(this.db, userId, mealTypeId, foodItemId, savedMealId) }
  async updateFoodLog(id: string, userId: string, quantityMultiplier: number) { return n.updateFoodLog(this.db, id, userId, quantityMultiplier) }
  async deleteFoodLog(id: string, userId: string) { return n.deleteFoodLog(this.db, id, userId) }
  async listFoodLogsSummary(userId: string, from: string, to: string) { return n.listFoodLogsSummary(this.db, userId, from, to) }
  async getRequiredMealTypeLogDays(userId: string, from: string, to: string) { return n.getRequiredMealTypeLogDays(this.db, userId, from, to) }
  async listLatestMealTimes(userId: string, from: string, to: string) { return n.listLatestMealTimes(this.db, userId, from, to) }
  async latestMealInWindows(userId: string, windows: { from: Date; to: Date }[]) { return n.latestMealInWindows(this.db, userId, windows) }
  async foodAroundSessions(userId: string, spans: { startedAt: Date; endedAt: Date }[], tz: string, lookMs: number, proteinMs: number) { return n.foodAroundSessions(this.db, userId, spans, tz, lookMs, proteinMs) }
  async foodsBeforeSessions(userId: string, programSessionId: string, since: Date, count: number, tz: string, nearMs: number, farMs: number) { return n.foodsBeforeSessions(this.db, userId, programSessionId, since, count, tz, nearMs, farMs) }
  async eatingWindowDays(userId: string, from: string, to: string, tz: string) { return n.eatingWindowDays(this.db, userId, from, to, tz) }
  async nutrientDaysAndSlots(userId: string, from: string, to: string) { return n.nutrientDaysAndSlots(this.db, userId, from, to) }
  async getLatestFoodLogChange(userId: string, date: string) { return n.getLatestFoodLogChange(this.db, userId, date) }
  async foodItemTotals(userId: string, from: string, to: string, onlyDates?: readonly string[]) { return n.foodItemTotals(this.db, userId, from, to, onlyDates) }
  async usualFoodLogs(userId: string, from: string, to: string, limit?: number) { return n.usualFoodLogs(this.db, userId, from, to, limit) }
  async listRecentFoodItemsForMealType(userId: string, mealTypeId: string, limit: number) { return n.listRecentFoodItemsForMealType(this.db, userId, mealTypeId, limit) }
  async listRecentFoodItems(userId: string, limit: number) { return n.listRecentFoodItems(this.db, userId, limit) }
  async listSavedMeals(userId: string) { return n.listSavedMeals(this.db, userId) }
  async createSavedMeal(userId: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], id?: string, servings?: number, imageDataUri?: string | null, mealTypeIds?: string[]) { return n.createSavedMeal(this.db, userId, name, items, id, servings, imageDataUri, mealTypeIds) }
  async updateSavedMeal(id: string, userId: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], servings?: number, imageDataUri?: string | null, mealTypeIds?: string[]) { return n.updateSavedMeal(this.db, id, userId, name, items, servings, imageDataUri, mealTypeIds) }
  async deleteSavedMeal(id: string, userId: string) { return n.deleteSavedMeal(this.db, id, userId) }
  async getNutritionTargets(userId: string) { return n.getNutritionTargets(this.db, userId) }
  async upsertNutritionTargets(userId: string, data: NutritionTargetsInput) { return n.upsertNutritionTargets(this.db, userId, data) }

  // ── Meal Plan (Q-186) ────────────────────────────────────────────────────────
  async listMealPlans(userId: string) { return mp.listMealPlans(this.db, userId) }
  async getMealPlan(id: string, userId: string) { return mp.getMealPlan(this.db, id, userId) }
  async getActiveMealPlan(userId: string) { return mp.getActiveMealPlan(this.db, userId) }
  async createMealPlan(userId: string, input: mp.CreateMealPlanInput) { return mp.createMealPlan(this.db, userId, input) }
  async updateMealPlan(id: string, userId: string, input: mp.UpdateMealPlanInput) { return mp.updateMealPlan(this.db, id, userId, input) }
  async setMealPlanActive(id: string, userId: string, active: boolean) { return mp.setMealPlanActive(this.db, id, userId, active) }
  async deleteMealPlan(id: string, userId: string) { return mp.deleteMealPlan(this.db, id, userId) }
  async getMealPlanMeal(mealId: string, userId: string) { return mp.getMealPlanMeal(this.db, mealId, userId) }
  async updateMealPlanMeal(mealId: string, userId: string, input: mp.UpdateMealInput) { return mp.updateMealPlanMeal(this.db, mealId, userId, input) }
  async replaceMealPlanStructure(id: string, userId: string, input: mp.ReplaceStructureInput) { return mp.replaceMealPlanStructure(this.db, id, userId, input) }
  async markMealPlanReviewed(id: string, userId: string) { return mp.markMealPlanReviewed(this.db, id, userId) }
  async mealPlanNeedsReview(userId: string, days: number) { return mp.mealPlanNeedsReview(this.db, userId, days) }
  async savePlanMealAnswer(userId: string, input: { id?: string; planMealId: string; logDate: string }) { return mp.savePlanMealAnswer(this.db, userId, input) }
  async deletePlanMealAnswer(userId: string, planMealId: string, logDate: string) { return mp.deletePlanMealAnswer(this.db, userId, planMealId, logDate) }
  async listPlanMealAnswers(userId: string, logDate: string) { return mp.listPlanMealAnswers(this.db, userId, logDate) }
  async listPlanMealAnswersRange(userId: string, from: string, to: string) { return mp.listPlanMealAnswersRange(this.db, userId, from, to) }
  async upsertEstimatedAnswers(userId: string, logDate: string, estimates: readonly mp.EstimateToStore[], basis: string) { return mp.upsertEstimatedAnswers(this.db, userId, logDate, estimates, basis) }
  async listDietaryRestrictions() { return mp.listDietaryRestrictions(this.db) }
  async listUserDietaryRestrictions(userId: string) { return mp.listUserDietaryRestrictions(this.db, userId) }
  async replaceUserDietaryRestrictions(userId: string, entries: { restrictionId: string; severity: DietarySeverity }[]) { return mp.replaceUserDietaryRestrictions(this.db, userId, entries) }

  // ── Goal Recommendations ─────────────────────────────────────────────────

  async createGoalRecommendation(userId: string, data: Omit<GoalRecommendation, 'id' | 'userId' | 'createdAt' | 'status' | 'appliedAt' | 'dismissedAt'>): Promise<GoalRecommendation> {
    const [r] = await this.db.insert(s.goalRecommendations)
      .values({
        userId,
        source: data.source,
        recommendedStepsGoal: data.recommendedStepsGoal ?? null,
        recommendedCalories: data.recommendedCalories ?? null,
        recommendedProteinG: data.recommendedProteinG ?? null,
        recommendedCarbsG: data.recommendedCarbsG ?? null,
        recommendedFatG: data.recommendedFatG ?? null,
        recommendedWaterMl: data.recommendedWaterMl ?? null,
        recommendedActivityLevel: data.recommendedActivityLevel ?? null,
        reasoning: data.reasoning ?? null,
        insights: data.insights ?? null,
        dataQualityNote: data.dataQualityNote ?? null,
      })
      .returning()
    return this.rowToGoalRecommendation(r)
  }

  async getGoalRecommendation(userId: string, id: string): Promise<GoalRecommendation | null> {
    const [r] = await this.db.select().from(s.goalRecommendations)
      .where(and(eq(s.goalRecommendations.id, id), eq(s.goalRecommendations.userId, userId)))
      .limit(1)
    return r ? this.rowToGoalRecommendation(r) : null
  }

  async updateGoalRecommendationStatus(userId: string, id: string, status: 'applied' | 'dismissed'): Promise<void> {
    const set: Record<string, unknown> = { status }
    if (status === 'applied') set.appliedAt = new Date()
    if (status === 'dismissed') set.dismissedAt = new Date()
    await this.db.update(s.goalRecommendations)
      .set(set)
      .where(and(eq(s.goalRecommendations.id, id), eq(s.goalRecommendations.userId, userId)))
  }

  // ── Friends + Seasons (delegated to slices/social.ts) ────────────────────
  async listFriendships(userId: string) { return social.listFriendships(this.db, userId) }
  async sendFriendRequest(requesterId: string, emailOrCode: string) { return social.sendFriendRequest(this.db, requesterId, emailOrCode) }
  async acceptFriendRequest(friendshipId: string, userId: string) { return social.acceptFriendRequest(this.db, friendshipId, userId) }
  async declineFriendRequest(friendshipId: string, userId: string) { return social.declineFriendRequest(this.db, friendshipId, userId) }
  async removeFriend(friendshipId: string, userId: string) { return social.removeFriend(this.db, friendshipId, userId) }
  async getFriendIds(userId: string) { return social.getFriendIds(this.db, userId) }

  // ── Friends' reactions (delegated to slices/friend-reactions.ts, #4680) ──
  async addFriendReaction(viewerId: string, body: AddReactionBody) { return friendReactions.addFriendReaction(this.db, viewerId, body) }
  async removeFriendReaction(viewerId: string, reactionId: string) { return friendReactions.removeFriendReaction(this.db, viewerId, reactionId) }
  async listFriendReactions(viewerId: string, since: string | null) { return friendReactions.listFriendReactions(this.db, viewerId, since) }
  async countUnseenFriendReactions(viewerId: string, since: string | null) { return friendReactions.countUnseenFriendReactions(this.db, viewerId, since) }

  // ── Friends' challenges (delegated to slices/friend-challenges.ts, #4694) ──
  async createFriendChallenge(creatorId: string, body: CreateChallengeBody) { return friendChallenges.createFriendChallenge(this.db, creatorId, body) }
  async acceptFriendChallenge(viewerId: string, challengeId: string) { return friendChallenges.acceptFriendChallenge(this.db, viewerId, challengeId) }
  async declineFriendChallenge(viewerId: string, challengeId: string) { return friendChallenges.declineFriendChallenge(this.db, viewerId, challengeId) }
  async leaveFriendChallenge(viewerId: string, challengeId: string) { return friendChallenges.leaveFriendChallenge(this.db, viewerId, challengeId) }
  async cancelFriendChallenge(viewerId: string, challengeId: string) { return friendChallenges.cancelFriendChallenge(this.db, viewerId, challengeId) }
  async listFriendChallenges(viewerId: string) { return friendChallenges.listFriendChallenges(this.db, viewerId) }
  async getFriendChallengeScoreboard(viewerId: string, challengeId: string) { return friendChallenges.getFriendChallengeScoreboard(this.db, viewerId, challengeId) }

  // ── Trainer role (delegated to slices/trainer.ts, #2300) ──────────────────
  async requestTrainee(trainerId: string, emailOrCode: string) { return trainer.requestTrainee(this.db, trainerId, emailOrCode) }
  async acceptTrainer(relationshipId: string, traineeId: string) { return trainer.acceptTrainer(this.db, relationshipId, traineeId) }
  async revokeTrainerRelationship(relationshipId: string, userId: string) { return trainer.revokeTrainerRelationship(this.db, relationshipId, userId) }
  async listTrainerRelationships(userId: string) { return trainer.listTrainerRelationships(this.db, userId) }
  async heldRelationshipStates(userId: string, held: HeldRelationship[]) { return trainer.heldRelationshipStates(this.db, userId, held) }
  async acceptedTrainerRelationshipId(trainerId: string, traineeId: string) { return trainer.acceptedTrainerRelationshipId(this.db, trainerId, traineeId) }
  async programSendLink(senderId: string, receiverId: string) { return trainer.programSendLink(this.db, senderId, receiverId) }
  async requestProgramLink(senderId: string, friendId: string) { return trainer.requestProgramLink(this.db, senderId, friendId) }
  async acceptProgramLink(linkId: string, userId: string) { return trainer.acceptProgramLink(this.db, linkId, userId) }
  async revokeProgramLink(linkId: string, userId: string) { return trainer.revokeProgramLink(this.db, linkId, userId) }
  async listProgramLinks(userId: string) { return trainer.listProgramLinks(this.db, userId) }
  async listProgramsSentByFriends(userId: string) { return trainer.listProgramsSentByFriends(this.db, userId) }
  async assignProgramToTrainee(trainerId: string, traineeId: string, program: AssignProgramBody['program']) { return trainer.assignProgramToTrainee(this.db, trainerId, traineeId, program) }
  async listProgramsAssignedBy(trainerId: string, traineeId: string) { return trainer.listProgramsAssignedBy(this.db, trainerId, traineeId) }
  async listProgramsAssignedTo(traineeId: string) { return trainer.listProgramsAssignedTo(this.db, traineeId) }
  async listFriendSavedMeals(friendshipId: string, viewerId: string) { return social.listFriendSavedMeals(this.db, friendshipId, viewerId) }
  async updateEquippedTitle(userId: string, titleId: string | null) { return social.updateEquippedTitle(this.db, userId, titleId) }
  async getTrophyPins(userId: string) { return social.getTrophyPins(this.db, userId) }
  async updateTrophyPins(userId: string, pins: string[] | null) { return social.updateTrophyPins(this.db, userId, pins) }
  async listSeasonsWithResults(userId: string) { return social.listSeasonsWithResults(this.db, userId) }

  /**
   * BF-41 / BF-2. One transaction: upsert the scan, then replace its region rows.
   *
   * Same date = a correction, not a second scan — nobody has two DEXA scans in a day, and the unique
   * index is what lets a re-entry (or a replayed extraction) land in place. The same shape
   * `saveMeasuredRmr` uses below.
   *
   * **Regions are replaced wholesale, not merged.** A correction that reports nine regions must not
   * leave the previous scan's other two sitting beside them, silently mixing two readings. The
   * delete-and-reinsert CLAUDE.md warns about is only a hazard where another table FKs onto the rows
   * — nothing FKs onto `dexa_scan_regions`, and it is inside the transaction either way.
   */
  async saveDexaScan(userId: string, input: import('../repository').DexaScanInput): Promise<void> {
    const { regions, ...scan } = input
    const values = {
      manufacturer: scan.manufacturer ?? null,
      model: scan.model ?? null,
      serialNumber: scan.serialNumber ?? null,
      scanType: scan.scanType ?? null,
      analysisVersion: scan.analysisVersion ?? null,
      providerScanId: scan.providerScanId ?? null,
      heightCm: scan.heightCm ?? null,
      weightKg: scan.weightKg ?? null,
      ageYears: scan.ageYears ?? null,
      bmi: scan.bmi ?? null,
      totalBmd: scan.totalBmd ?? null,
      tScore: scan.tScore ?? null,
      zScore: scan.zScore ?? null,
      totalBmcG: scan.totalBmcG ?? null,
      bmdPrecisionCvPct: scan.bmdPrecisionCvPct ?? null,
      fatG: scan.fatG ?? null,
      leanG: scan.leanG ?? null,
      leanPlusBmcG: scan.leanPlusBmcG ?? null,
      totalMassG: scan.totalMassG ?? null,
      pctFat: scan.pctFat ?? null,
      pctFatYoungNormal: scan.pctFatYoungNormal ?? null,
      pctFatAgeMatched: scan.pctFatAgeMatched ?? null,
      androidPctFat: scan.androidPctFat ?? null,
      gynoidPctFat: scan.gynoidPctFat ?? null,
      fatMassHeight2: scan.fatMassHeight2 ?? null,
      androidGynoidRatio: scan.androidGynoidRatio ?? null,
      pctFatTrunkLegs: scan.pctFatTrunkLegs ?? null,
      trunkLimbFatMassRatio: scan.trunkLimbFatMassRatio ?? null,
      vatMassG: scan.vatMassG ?? null,
      vatVolumeCm3: scan.vatVolumeCm3 ?? null,
      vatAreaCm2: scan.vatAreaCm2 ?? null,
      leanHeight2: scan.leanHeight2 ?? null,
      appendicularLeanHeight2: scan.appendicularLeanHeight2 ?? null,
      boneReference: scan.boneReference ?? null,
      bodyCompReference: scan.bodyCompReference ?? null,
      source: scan.source ?? 'manual',
      notes: scan.notes ?? null,
    }
    await this.db.transaction(async tx => {
      const [row] = await tx.insert(s.dexaScans)
        .values({ userId, scannedOn: scan.scannedOn, ...values })
        .onConflictDoUpdate({
          target: [s.dexaScans.userId, s.dexaScans.scannedOn],
          set: { ...values, updatedAt: new Date() },
        })
        .returning({ id: s.dexaScans.id })
      await tx.delete(s.dexaScanRegions).where(eq(s.dexaScanRegions.scanId, row.id))
      if (regions && regions.length > 0) {
        await tx.insert(s.dexaScanRegions).values(regions.map(r => ({
          scanId: row.id,
          region: r.region,
          bmd: r.bmd ?? null,
          bmcG: r.bmcG ?? null,
          areaCm2: r.areaCm2 ?? null,
        })))
      }
    })
  }

  async getLatestDexaScan(userId: string): Promise<import('../repository').DexaScanRow | null> {
    const [row] = await this.db.select().from(s.dexaScans)
      .where(eq(s.dexaScans.userId, userId))
      .orderBy(desc(s.dexaScans.scannedOn))
      .limit(1)
    return row ? { ...this.rowToDexaScan(row), regions: await this.dexaRegions(row.id) } : null
  }

  async getBodyFatCalibration(
    userId: string,
    source = DEFAULT_CALIBRATED_SOURCE,
  ): Promise<BodyFatCalibration | null> {
    // Both halves are read whole and paired in TS rather than joined in SQL: the pairing rule (a
    // ±window, nearest wins, each row used once) is the part that has to be tested, and it is
    // testable as a pure function only if it lives in one. Neither side is large — the scans are a
    // handful and the readings are one row per day.
    const scans = await this.db
      .select({ scannedOn: s.dexaScans.scannedOn, pctFat: s.dexaScans.pctFat })
      .from(s.dexaScans)
      .where(and(eq(s.dexaScans.userId, userId), isNotNull(s.dexaScans.pctFat)))
    if (scans.length === 0) return null

    const readings = await this.db
      .select({
        date: s.bodyMetrics.date,
        bodyFatPct: s.bodyMetrics.bodyFatPct,
        sourceMap: s.bodyMetrics.sourceMap,
        // RV-165 — the two columns that make a stale reading re-derivable. See below.
        weightKg: s.bodyMetrics.weightKg,
        bmrKcal: s.bodyMetrics.bmrKcal,
        fatFreeMassKg: s.bodyMetrics.fatFreeMassKg,
      })
      .from(s.bodyMetrics)
      .where(and(eq(s.bodyMetrics.userId, userId), isNotNull(s.bodyMetrics.bodyFatPct), isNull(s.bodyMetrics.deletedAt)))

    const [profile] = await this.db
      .select({ heightCm: s.users.heightCm, dateOfBirth: s.users.dateOfBirth, sex: s.users.sex })
      .from(s.users).where(eq(s.users.id, userId)).limit(1)

    return buildBodyFatCalibration({
      scans: scans.map(r => ({ scannedOn: r.scannedOn, pctFat: r.pctFat as number })),
      readings: readings.map(r => ({
        date: r.date, bodyFatPct: r.bodyFatPct as number, source: r.sourceMap?.body_fat_pct ?? null,
        weightKg: r.weightKg, bmrKcal: r.bmrKcal, fatFreeMassKg: r.fatFreeMassKg,
      })),
      profile: profile ?? null,
      source,
    })
  }

  async listDexaScans(userId: string): Promise<import('../repository').DexaScanRow[]> {
    const rows = await this.db.select().from(s.dexaScans)
      .where(eq(s.dexaScans.userId, userId))
      .orderBy(desc(s.dexaScans.scannedOn))
    if (rows.length === 0) return []
    // One read for every scan's regions rather than one per scan.
    const regionRows = await this.db.select().from(s.dexaScanRegions)
      .where(inArray(s.dexaScanRegions.scanId, rows.map(r => r.id)))
      .orderBy(asc(s.dexaScanRegions.region))
    const byScan = new Map<string, import('../repository').DexaScanRegion[]>()
    for (const r of regionRows) {
      const list = byScan.get(r.scanId) ?? []
      list.push({ region: r.region, bmd: r.bmd, bmcG: r.bmcG, areaCm2: r.areaCm2 })
      byScan.set(r.scanId, list)
    }
    return rows.map(r => ({ ...this.rowToDexaScan(r), regions: byScan.get(r.id) ?? [] }))
  }

  private async dexaRegions(scanId: string): Promise<import('../repository').DexaScanRegion[]> {
    const rows = await this.db.select().from(s.dexaScanRegions)
      .where(eq(s.dexaScanRegions.scanId, scanId))
      .orderBy(asc(s.dexaScanRegions.region))
    return rows.map(r => ({ region: r.region, bmd: r.bmd, bmcG: r.bmcG, areaCm2: r.areaCm2 }))
  }

  private rowToDexaScan(r: typeof s.dexaScans.$inferSelect): import('../repository').DexaScanRow {
    return {
      id: r.id, scannedOn: r.scannedOn,
      manufacturer: r.manufacturer, model: r.model, serialNumber: r.serialNumber,
      scanType: r.scanType, analysisVersion: r.analysisVersion, providerScanId: r.providerScanId,
      heightCm: r.heightCm, weightKg: r.weightKg, ageYears: r.ageYears, bmi: r.bmi,
      totalBmd: r.totalBmd, tScore: r.tScore, zScore: r.zScore,
      totalBmcG: r.totalBmcG, bmdPrecisionCvPct: r.bmdPrecisionCvPct,
      fatG: r.fatG, leanG: r.leanG, leanPlusBmcG: r.leanPlusBmcG, totalMassG: r.totalMassG,
      pctFat: r.pctFat, pctFatYoungNormal: r.pctFatYoungNormal, pctFatAgeMatched: r.pctFatAgeMatched,
      androidPctFat: r.androidPctFat, gynoidPctFat: r.gynoidPctFat,
      fatMassHeight2: r.fatMassHeight2, androidGynoidRatio: r.androidGynoidRatio,
      pctFatTrunkLegs: r.pctFatTrunkLegs, trunkLimbFatMassRatio: r.trunkLimbFatMassRatio,
      vatMassG: r.vatMassG, vatVolumeCm3: r.vatVolumeCm3, vatAreaCm2: r.vatAreaCm2,
      leanHeight2: r.leanHeight2, appendicularLeanHeight2: r.appendicularLeanHeight2,
      boneReference: r.boneReference, bodyCompReference: r.bodyCompReference,
      source: r.source, notes: r.notes,
      regions: [],
    }
  }

  async saveMeasuredRmr(userId: string, input: import('../repository').MeasuredRmrInput): Promise<void> {
    await this.db.insert(s.measuredRmr)
      .values({
        userId,
        measuredOn: input.measuredOn,
        rmrKcal: input.rmrKcal,
        ffmKgAtTest: input.ffmKgAtTest ?? null,
        weightKgAtTest: input.weightKgAtTest ?? null,
        method: input.method ?? null,
        provider: input.provider ?? null,
        notes: input.notes ?? null,
      })
      // Same test date = a correction, not a second test. A later date is a new row, which is what
      // makes "a second test sits beside the first" hold (BF-33). Scoped to the user by the unique
      // index's own columns, so the matched row is already this user's.
      .onConflictDoUpdate({
        target: [s.measuredRmr.userId, s.measuredRmr.measuredOn],
        set: {
          rmrKcal: input.rmrKcal,
          ffmKgAtTest: input.ffmKgAtTest ?? null,
          weightKgAtTest: input.weightKgAtTest ?? null,
          method: input.method ?? null,
          provider: input.provider ?? null,
          notes: input.notes ?? null,
          updatedAt: new Date(),
        },
      })
  }

  async getLatestMeasuredRmr(userId: string): Promise<import('../repository').MeasuredRmrRow | null> {
    const [row] = await this.db.select()
      .from(s.measuredRmr)
      .where(eq(s.measuredRmr.userId, userId))
      .orderBy(desc(s.measuredRmr.measuredOn))
      .limit(1)
    return row ? this.rowToMeasuredRmr(row) : null
  }

  async listMeasuredRmr(userId: string): Promise<import('../repository').MeasuredRmrRow[]> {
    const rows = await this.db.select()
      .from(s.measuredRmr)
      .where(eq(s.measuredRmr.userId, userId))
      .orderBy(desc(s.measuredRmr.measuredOn))
    return rows.map(r => this.rowToMeasuredRmr(r))
  }

  private rowToMeasuredRmr(r: typeof s.measuredRmr.$inferSelect): import('../repository').MeasuredRmrRow {
    return {
      measuredOn: r.measuredOn,
      rmrKcal: r.rmrKcal,
      ffmKgAtTest: r.ffmKgAtTest,
      weightKgAtTest: r.weightKgAtTest,
      method: r.method,
      provider: r.provider,
      notes: r.notes,
    }
  }

  // ── Sync ─────────────────────────────────────────────────────────────────

  /** The database's current time, for a sync cursor (#3654). `clock_timestamp()`, not `now()`, so it
   *  is the moment of the call even if a caller ever wraps the pull in a transaction. */
  private async pullClock(): Promise<Date> {
    const res = await this.db.execute<{ t: Date | string }>(sql`select clock_timestamp() as t`)
    return new Date(res.rows[0].t)
  }

  async getSyncDelta(userId: string, since: Date, windowDays: number | null = 90, pageLimit = 500): Promise<SyncDelta> {
    // `windowDays == null` skips the recent-window floor entirely and honours the caller's real
    // `since` — used by full-history restore (`?mode=restore` → since=epoch). The null MUST be
    // guarded before the arithmetic: `null * 86400000 === 0` would make windowStart = now and clamp
    // effectiveSince to now (worse than the 90d floor). Default path (windowDays=90) is byte-identical.
    const effectiveSince = windowDays == null
      ? since
      : (() => {
          const windowStart = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000)
          return since > windowStart ? since : windowStart
        })()

    const foodItemCols = {
      id: s.foodItems.id, name: s.foodItems.name, brand: s.foodItems.brand,
      servingSizeG: s.foodItems.servingSizeG, calories: s.foodItems.calories,
      proteinG: s.foodItems.proteinG, carbsG: s.foodItems.carbsG, fatG: s.foodItems.fatG,
      fiberG: s.foodItems.fiberG, sugarG: s.foodItems.sugarG, sodiumMg: s.foodItems.sodiumMg,
      satFatG: s.foodItems.satFatG, source: s.foodItems.source,
      // LB-158. Absent here meant the device could never recognise a product it had already
      // stored, so every re-scan of the same tin was an Open Food Facts round trip.
      barcode: s.foodItems.barcode,
      // BF-35. Absent here means the picture never reaches the device, which is the whole point of
      // storing bytes rather than a URL.
      imageDataUri: s.foodItems.imageDataUri,
      createdAt: s.foodItems.createdAt,
      // #2417. The device drops a tombstoned row once no local log or saved meal needs it.
      deletedAt: s.foodItems.deletedAt,
    }

    // #3654: the pull's start, read from the database's clock (the clock the `updated_at` trigger
    // stamps with) BEFORE the first SELECT. The cursor is this minus an overlap, never a time taken
    // after the reads: a row committed during the fan-out, or stamped by a transaction that began
    // before it, would otherwise sit behind the cursor where no later pull looks.
    const pullStartedAt = await this.pullClock()
    // #3672. The paged reads take rows from the millisecond AFTER `since`, because a page ends on a
    // whole millisecond (`pageWithTies`): the cursor is that millisecond and every row in it has been
    // delivered. `since` is a JS Date, so it is always a whole millisecond and this is exactly
    // "`updated_at` truncated to the millisecond > since". The unpaged reads keep `> since`, a
    // superset, since re-sending a row is safe.
    const pagedSince = new Date(effectiveSince.getTime() + 1)

    const [programs, progressionStyles, bodyMetrics, sleepSessions,
           moodLogs, activityLogs, fitnessTests, prescribedRuns, workoutSessions,
           foodLogs, supplements, supplementLogs, injuries,
           exerciseLogs, setLogs, personalRecords, ouraDaily, dayCheckins,
           foodItemsReferenced, foodItemsCreated, ouraDailySummary, ouraDailyDerived,
           mealPlanRows, planMealAnswerRows] = await inSequence([
      // Not filtered on `deleted_at` (#4145): this is the tombstone channel for a deleted program. Its
      // `updated_at` moved when it was deleted (and again on an undo), so the delta carries it with
      // `deletedAt` set, or cleared, and the device removes or restores it.
      this.db.select().from(s.programs)
        .where(and(eq(s.programs.userId, userId), gt(s.programs.updatedAt, effectiveSince))),
      this.db.select().from(s.progressionStyles)
        .where(and(eq(s.progressionStyles.userId, userId), gt(s.progressionStyles.updatedAt, effectiveSince))),
      this.db.select().from(s.bodyMetrics)
        .where(and(eq(s.bodyMetrics.userId, userId), gte(s.bodyMetrics.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.bodyMetrics.updatedAt, pageLimit)),
      // Not filtered on `deleted_at` (issue 2606): this is the tombstone channel for a removed manual
      // night, as for mood_logs and food_logs below. #3060: Oura's period type rides along, joined as
      // `listSleepSessions` joins it, so the device seed keeps a nap out of the night as the server does.
      // #3582: the period's 30-second hypnogram is read only to date the night's onset, wake and
      // awakenings (`cloudNightShape`, as `listSleepSessions` does); it is dropped before the reply.
      this.db.select({
        ...getTableColumns(s.sleepSessions), ouraSleepType: s.ouraCloudSleepPeriods.sleepType,
        sleepPhase30Sec: s.ouraCloudSleepPeriods.sleepPhase30Sec, bedtimeStart: s.ouraCloudSleepPeriods.bedtimeStart,
        // #3600: the period's movement series and recording flags, read only to derive the generic night
        // fields (`cloudNightRecording`, as `listSleepSessions` does); dropped before the reply.
        movement30Sec: s.ouraCloudSleepPeriods.movement30Sec, lowBatteryAlert: s.ouraCloudSleepPeriods.lowBatteryAlert,
        sleepAlgorithmVersion: s.ouraCloudSleepPeriods.sleepAlgorithmVersion,
      })
        .from(s.sleepSessions)
        .leftJoin(s.ouraCloudSleepPeriods, and(
          eq(s.ouraCloudSleepPeriods.userId, s.sleepSessions.userId),
          eq(s.ouraCloudSleepPeriods.ouraId, s.sleepSessions.ouraId),
        ))
        .where(and(eq(s.sleepSessions.userId, userId), gte(s.sleepSessions.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.sleepSessions.updatedAt, pageLimit)),
      // Deliberately NOT filtered on `deleted_at`, unlike the two user-facing mood reads. This is
      // the tombstone channel: a delta that hid deleted rows could never tell a device a row went
      // away, so the delete would not propagate — the exact failure CLAUDE.md's sync rules exist to
      // prevent. `food_logs` below is unfiltered here for the same reason (Q-178).
      this.db.select().from(s.moodLogs)
        .where(and(eq(s.moodLogs.userId, userId), gte(s.moodLogs.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.moodLogs.updatedAt, pageLimit)),
      this.db.select().from(s.activityLogs)
        .where(and(eq(s.activityLogs.userId, userId), gte(s.activityLogs.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.activityLogs.updatedAt, pageLimit)),
      this.db.select().from(s.fitnessTests)
        .where(and(eq(s.fitnessTests.userId, userId), gte(s.fitnessTests.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.fitnessTests.updatedAt, pageLimit)),
      this.db.select().from(s.prescribedRuns)
        .where(and(eq(s.prescribedRuns.userId, userId), gte(s.prescribedRuns.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.prescribedRuns.updatedAt, pageLimit)),
      this.db.select().from(s.workoutSessions)
        .where(and(eq(s.workoutSessions.userId, userId), gte(s.workoutSessions.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.workoutSessions.updatedAt, pageLimit)),
      this.db.select({
        id: s.foodLogs.id, date: s.foodLogs.date, mealTypeId: s.foodLogs.mealTypeId,
        foodItemId: s.foodLogs.foodItemId, quantityMultiplier: s.foodLogs.quantityMultiplier,
        // BF-39. In the delta because the diary groups on it: a device that pulled these rows
        // without the grouping would render the ingredients as siblings again.
        savedMealId: s.foodLogs.savedMealId, mealGroupId: s.foodLogs.mealGroupId,
        mealGroupName: s.foodLogs.mealGroupName,
        loggedAt: s.foodLogs.loggedAt, updatedAt: s.foodLogs.updatedAt, deletedAt: s.foodLogs.deletedAt,
      }).from(s.foodLogs)
        .where(and(eq(s.foodLogs.userId, userId), gte(s.foodLogs.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.foodLogs.updatedAt, pageLimit)),
      this.db.select({
        id: s.supplements.id, name: s.supplements.name, dose: s.supplements.dose,
        defaultAmount: s.supplements.defaultAmount, unit: s.supplements.unit,
        startedOn: s.supplements.startedOn, stoppedOn: s.supplements.stoppedOn,
        dosePrompt: s.supplements.dosePrompt,
        reminderEnabled: s.supplements.reminderEnabled, reminderTime: s.supplements.reminderTime,
        sortOrder: s.supplements.sortOrder, active: s.supplements.active,
        updatedAt: s.supplements.updatedAt, deletedAt: s.supplements.deletedAt,
      }).from(s.supplements)
        .where(and(eq(s.supplements.userId, userId), gt(s.supplements.updatedAt, effectiveSince))),
      this.db.select({
        id: s.supplementLogs.id, supplementId: s.supplementLogs.supplementId,
        logDate: s.supplementLogs.logDate,
        amount: s.supplementLogs.amount, unit: s.supplementLogs.unit,
        doseText: s.supplementLogs.doseText,
        source: s.supplementLogs.source, sourceRef: s.supplementLogs.sourceRef,
        // RV-172. `applyDelta` writes `taken_at=excluded.taken_at` and the three `vial_*` columns
        // unconditionally, so omitting them here does not leave the local value alone — it writes
        // NULL over it on every pull. The vial triple is the FROZEN dose snapshot: without all
        // three, `frozenReconstitution` returns null and history re-renders against the current
        // vial, which is the retroactive rewrite the freeze exists to prevent.
        takenAt: s.supplementLogs.takenAt,
        vialStrengthMg: s.supplementLogs.vialStrengthMg,
        vialWaterMl: s.supplementLogs.vialWaterMl,
        vialUnitsPerMl: s.supplementLogs.vialUnitsPerMl,
        updatedAt: s.supplementLogs.updatedAt,
        deletedAt: s.supplementLogs.deletedAt,
      }).from(s.supplementLogs)
        .innerJoin(s.supplements, eq(s.supplementLogs.supplementId, s.supplements.id))
        .where(and(eq(s.supplements.userId, userId), gte(s.supplementLogs.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.supplementLogs.updatedAt, pageLimit)),
      this.db.select({
        id: s.injuries.id, muscleName: s.injuries.muscleName, notes: s.injuries.notes,
        severity: s.injuries.severity, startedDate: s.injuries.startedDate,
        resolvedDate: s.injuries.resolvedDate, createdAt: s.injuries.createdAt,
        updatedAt: s.injuries.updatedAt, deletedAt: s.injuries.deletedAt,
      }).from(s.injuries)
        .where(and(eq(s.injuries.userId, userId), gte(s.injuries.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.injuries.updatedAt, pageLimit)),
      // exercise_logs joined to the user's workout_sessions (avoids a userId FK on exercise_logs)
      this.db.select({
        id:                   s.exerciseLogs.id,
        workoutSessionId:     s.exerciseLogs.workoutSessionId,
        exerciseName:         s.exerciseLogs.exerciseName,
        styleId:              s.exerciseLogs.styleId,
        styleName:            s.exerciseLogs.styleName,
        estimated1rm:         s.exerciseLogs.estimated1rm,
        target80:             s.exerciseLogs.target80,
        volume:               s.exerciseLogs.volume,
        avgReps:              s.exerciseLogs.avgReps,
        timeToComplete:       s.exerciseLogs.timeToComplete,
        muscleGroups:         s.exerciseLogs.muscleGroups,
        loggedAt:             s.exerciseLogs.loggedAt,
        interExerciseRestSec: s.exerciseLogs.interExerciseRestSec,
        // RV-172. Omitted, `Boolean(undefined)` wrote `exercise_deloaded = 0` over every synced
        // row. Q-131 added the mapper for this and left the SELECT alone, so the field it was
        // added to carry never arrived — the entry's "half fixed", confirmed.
        //
        // `prepTimeSec` is NOT added alongside it, though the entry pairs them: it exists only
        // server-side. Nothing in `lib/local-store/` names it, so there is no local value to
        // overwrite and sending it would be payload for no reader.
        exerciseDeloaded:     s.exerciseLogs.exerciseDeloaded,
        // #3745: the after-the-last-set answer, so a device that pulls the workout gets it back.
        // No local store keeps it yet (nothing reads it), and the upload keeps the stored pair
        // on a push without one, so a device that drops it cannot wipe it.
        effortVsPlan:         s.exerciseLogs.effortVsPlan,
        effortSource:         s.exerciseLogs.effortSource,
        updatedAt:            s.exerciseLogs.updatedAt,
        deletedAt:            s.exerciseLogs.deletedAt,
      }).from(s.exerciseLogs)
        .innerJoin(s.workoutSessions, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
        .where(and(eq(s.workoutSessions.userId, userId), gte(s.exerciseLogs.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.exerciseLogs.updatedAt, pageLimit)),
      // set_logs joined through exercise_logs → workout_sessions for user scope
      this.db.select({
        id:            s.setLogs.id,
        exerciseLogId: s.setLogs.exerciseLogId,
        setNumber:     s.setLogs.setNumber,
        weightKg:      s.setLogs.weightKg,
        reps:          s.setLogs.reps,
        setTimeSec:    s.setLogs.setTimeSec,
        restTimeSec:   s.setLogs.restTimeSec,
        intensityPct:  s.setLogs.intensityPct,
        useFor1rm:     s.setLogs.useFor1rm,
        setStartMs:    s.setLogs.setStartMs,
        setEndMs:      s.setLogs.setEndMs,
        rpe:           s.setLogs.rpe,
        plannedPct:    s.setLogs.plannedPct,
        plannedReps:   s.setLogs.plannedReps,
        plannedRestSec: s.setLogs.plannedRestSec,
        plannedWeightKg: s.setLogs.plannedWeightKg,
        rpeSource:     s.setLogs.rpeSource,
        // #4166: the set's "how did it feel" answer rides the pull, so a device that rebuilds from it keeps it.
        effortVsPlan:  s.setLogs.effortVsPlan,
        effortSource:  s.setLogs.effortSource,
        updatedAt:     s.setLogs.updatedAt,
        deletedAt:     s.setLogs.deletedAt,
      }).from(s.setLogs)
        .innerJoin(s.exerciseLogs, eq(s.setLogs.exerciseLogId, s.exerciseLogs.id))
        .innerJoin(s.workoutSessions, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
        .where(and(eq(s.workoutSessions.userId, userId), gte(s.setLogs.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.setLogs.updatedAt, pageLimit)),
      this.db.select({
        exerciseName: s.personalRecords.exerciseName,
        exerciseId:   s.personalRecords.exerciseId,
        estimated1rm: s.personalRecords.estimated1rm,
        achievedAt:   s.personalRecords.achievedAt,
      }).from(s.personalRecords)
        // Every best, on every page (issue 2763): the table has no `updated_at`, so `achieved_at >
        // since` cannot see a best re-dated into the past, and the device would keep the old one.
        // One row per exercise, so re-reading the set is cheap; the device diffs it and prunes
        // against it (`personalRecordsComplete`).
        .where(eq(s.personalRecords.userId, userId)),
      this.db.select({
        day:                  s.ouraDaily.date,
        readinessScore:       s.ouraDaily.readinessScore,
        sleepScore:           s.ouraDaily.sleepScore,
        activityScore:        s.ouraDaily.activityScore,
        temperatureDeviation: s.ouraDaily.temperatureDeviation,
        activeCalories:       s.ouraDaily.activeCalories,
        contributors:         s.ouraDaily.readinessContributors,
        updatedAt:            s.ouraDaily.syncedAt,
      }).from(s.ouraDaily)
        .where(and(eq(s.ouraDaily.userId, userId), gte(s.ouraDaily.syncedAt, pagedSince)))
        .orderBy(pageWithTies(s.ouraDaily.syncedAt, pageLimit)),
      this.db.select().from(s.dayCheckins)
        .where(and(eq(s.dayCheckins.userId, userId), gte(s.dayCheckins.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.dayCheckins.updatedAt, pageLimit)),
      // food_items referenced by this user's food logs in the window — a log whose
      // item isn't local can't render offline (getFoodLogsWithItems JOINs and drops it)
      this.db.selectDistinct(foodItemCols).from(s.foodItems)
        .innerJoin(s.foodLogs, eq(s.foodLogs.foodItemId, s.foodItems.id))
        .where(and(eq(s.foodLogs.userId, userId), gt(s.foodLogs.updatedAt, effectiveSince))),
      // plus items the user created since the cutoff but hasn't logged yet, and items merged away
      // since it (#2417: the row's own `deleted_at` is the only clock a tombstone has, because
      // `food_items` has no `updated_at`)
      this.db.select(foodItemCols).from(s.foodItems)
        .where(and(eq(s.foodItems.userId, userId), or(
          gt(s.foodItems.createdAt, effectiveSince),
          gt(s.foodItems.deletedAt, effectiveSince),
        ))),
      // Phase-2 A1: oura_daily_summary backup pull (device-computed nightly physiology + rolling
      // EMA baselines). Server `date` → client `day`; cursor on `updated_at`. Selects every column
      // so the local mirror (incl. the *_baseline_*_x8 + n_history EMA state) restores intact.
      this.db.select({
        day:                  s.ouraDailySummary.date,
        sleepDurationHours:   s.ouraDailySummary.sleepDurationHours,
        sleepEfficiency:      s.ouraDailySummary.sleepEfficiency,
        deepSleepHours:       s.ouraDailySummary.deepSleepHours,
        remSleepHours:        s.ouraDailySummary.remSleepHours,
        restlessPeriods:      s.ouraDailySummary.restlessPeriods,
        sleepLatencySec:      s.ouraDailySummary.sleepLatencySec,
        hrvAvgMs:             s.ouraDailySummary.hrvAvgMs,
        rhrLowBpm:            s.ouraDailySummary.rhrLowBpm,
        rhrAvgBpm:            s.ouraDailySummary.rhrAvgBpm,
        recoveryIndexHours:   s.ouraDailySummary.recoveryIndexHours,
        tempMeanC:            s.ouraDailySummary.tempMeanC,
        tempDevC:             s.ouraDailySummary.tempDevC,
        metAvg:               s.ouraDailySummary.metAvg,
        breathAvgRpm:         s.ouraDailySummary.breathAvgRpm,
        hrvBaselineMeanX8:    s.ouraDailySummary.hrvBaselineMeanX8,
        hrvBaselineDevX8:     s.ouraDailySummary.hrvBaselineDevX8,
        rhrBaselineMeanX8:    s.ouraDailySummary.rhrBaselineMeanX8,
        rhrBaselineDevX8:     s.ouraDailySummary.rhrBaselineDevX8,
        tempBaselineMeanX8:   s.ouraDailySummary.tempBaselineMeanX8,
        tempBaselineDevX8:    s.ouraDailySummary.tempBaselineDevX8,
        sleepBaselineMeanX8:  s.ouraDailySummary.sleepBaselineMeanX8,
        sleepBaselineDevX8:   s.ouraDailySummary.sleepBaselineDevX8,
        metBaselineMeanX8:    s.ouraDailySummary.metBaselineMeanX8,
        metBaselineDevX8:     s.ouraDailySummary.metBaselineDevX8,
        breathBaselineMeanX8: s.ouraDailySummary.breathBaselineMeanX8,
        breathBaselineDevX8:  s.ouraDailySummary.breathBaselineDevX8,
        nHistory:             s.ouraDailySummary.nHistory,
        updatedAt:            s.ouraDailySummary.updatedAt,
      }).from(s.ouraDailySummary)
        .where(and(eq(s.ouraDailySummary.userId, userId), gte(s.ouraDailySummary.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.ouraDailySummary.updatedAt, pageLimit)),
      // Phase-2 A2: oura_daily_derived backup pull (device-computed scored/analysis outputs). Keyed
      // on `day` already (no date→day alias). The 7 JSONB columns are stringified below for the
      // client's TEXT mirror. Cursor on `updated_at`.
      this.db.select().from(s.ouraDailyDerived)
        .where(and(eq(s.ouraDailyDerived.userId, userId), gte(s.ouraDailyDerived.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.ouraDailyDerived.updatedAt, pageLimit)),
      // Meal Plan (Q-186): NOT filtered on deleted_at — this is the tombstone channel, same as
      // mood_logs and food_logs above. A delta that hid deleted plans could never tell a device a
      // plan went away.
      this.db.select().from(s.mealPlans)
        .where(and(eq(s.mealPlans.userId, userId), gte(s.mealPlans.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.mealPlans.updatedAt, pageLimit)),
      // NOT filtered on deleted_at — this is the tombstone channel, same as mood_logs and food_logs
      // above. Hiding a soft-deleted answer here would mean an undo never reaches another device.
      // (This makes the fan-out 24 queries. Its width was flagged as a pool-contention suspect by
      // Q-107; Q-308 measured it and the width is no longer the cost — `inSequence` issues these
      // one at a time, so the whole fan-out demands ONE connection rather than 24, and is faster
      // at p50 and p95 besides. Adding a 25th query here is now cheap; adding a `Promise.all` back
      // is not.)
      this.db.select().from(s.planMealAnswers)
        .where(and(eq(s.planMealAnswers.userId, userId), gte(s.planMealAnswers.updatedAt, pagedSince)))
        .orderBy(pageWithTies(s.planMealAnswers.updatedAt, pageLimit)),
    ])

    // Nested program/style structure. The flat parent rows above filter by
    // updatedAt > since; saveProgram/saveProgressionStyle bump the parent's
    // updatedAt on every edit, so a changed parent implies a changed subtree.
    // Re-send the full subtree for any changed program/style and let the client
    // replace its children on receipt (delete-then-insert by parent id).
    //
    // LB-66: this is also the tombstone channel for `program_sessions`/`session_exercises`, and it
    // is why neither needs a `deleted_at` in the local mirror. The subtree here is LIVE rows only,
    // and the client deletes every child of a changed program before re-inserting what arrives — so
    // a tombstoned session is simply absent from the replacement and disappears locally. That works
    // only because every write that tombstones one also bumps `programs.updated_at`, which is what
    // puts the program in this delta at all; a tombstone without that bump would never propagate.
    // #4145: a deleted program rides the delta as a bare row (its `deletedAt`); its subtree stays in the database and is not sent.
    const programIds = (programs as { id: string; deletedAt?: Date | null }[]).filter(p => !p.deletedAt).map(p => p.id)
    const styleIds   = (progressionStyles as { id: string }[]).map(p => p.id)

    const [programSessions, sessionExercises, schedules, scheduleDays, styleSets] = await inSequence([
      programIds.length
        ? this.db.select({
            id:                s.programSessions.id,
            programId:         s.programSessions.programId,
            name:              s.programSessions.name,
            position:          s.programSessions.position,
            icon:              s.programSessions.icon,
            timeBudgetMinutes: s.programSessions.timeBudgetMinutes,
          }).from(s.programSessions)
            .where(and(inArray(s.programSessions.programId, programIds), isNull(s.programSessions.deletedAt)))
        : Promise.resolve([] as unknown[]),
      programIds.length
        ? this.db.select({
            id:           s.sessionExercises.id,
            sessionId:    s.sessionExercises.sessionId,
            exerciseName: s.sessionExercises.exerciseName,
            styleId:      s.sessionExercises.styleId,
            muscleGroups: s.sessionExercises.muscleGroups,
            position:     s.sessionExercises.position,
            exerciseRole: s.sessionExercises.exerciseRole,
            supersetGroup: s.sessionExercises.supersetGroup,
          }).from(s.sessionExercises)
            .innerJoin(s.programSessions, eq(s.sessionExercises.sessionId, s.programSessions.id))
            .where(and(
              inArray(s.programSessions.programId, programIds),
              isNull(s.sessionExercises.deletedAt),
              isNull(s.programSessions.deletedAt),
            ))
        : Promise.resolve([] as unknown[]),
      programIds.length
        ? this.db.select({
            id:              s.schedules.id,
            programId:       s.schedules.programId,
            type:            s.schedules.type,
            restAfterN:      s.schedules.restAfterN,
            reminderEnabled: s.schedules.reminderEnabled,
            reminderTime:    s.schedules.reminderTime,
          }).from(s.schedules)
            .where(inArray(s.schedules.programId, programIds))
        : Promise.resolve([] as unknown[]),
      programIds.length
        ? this.db.select({
            scheduleId: s.scheduleDays.scheduleId,
            dayOfWeek:  s.scheduleDays.dayOfWeek,
            sessionId:  s.scheduleDays.sessionId,
          }).from(s.scheduleDays)
            .innerJoin(s.schedules, eq(s.scheduleDays.scheduleId, s.schedules.id))
            .where(inArray(s.schedules.programId, programIds))
        : Promise.resolve([] as unknown[]),
      styleIds.length
        ? this.db.select({
            id:        s.styleSets.id,
            styleId:   s.styleSets.styleId,
            setNumber: s.styleSets.setNumber,
            pct:       s.styleSets.pct,
            reps:      s.styleSets.reps,
            restSec:   s.styleSets.restSec,
            useFor1rm: s.styleSets.useFor1rm,
          }).from(s.styleSets)
            .where(inArray(s.styleSets.styleId, styleIds))
        : Promise.resolve([] as unknown[]),
    ])

    const foodItemsById = new Map<string, (typeof foodItemsReferenced)[number]>()
    for (const fi of [...foodItemsReferenced, ...foodItemsCreated]) foodItemsById.set(fi.id, fi)
    // #3476. A food merged away in the window takes its keeper along: the merge may have filled the
    // keeper's barcode or picture, and with no `updated_at` on `food_items` nothing else re-sends it
    // unless a log moved to it. Only read when the window holds a tombstone, i.e. after a merge.
    const retiredInWindow = foodItemsCreated.filter(fi => fi.deletedAt != null && fi.deletedAt > effectiveSince)
    const keeperIds = (await n.lookAlikeKeeperIds(this.db, userId, retiredInWindow))
      .filter(id => !foodItemsById.has(id))
    if (keeperIds.length) {
      const keepers = await this.db.select(foodItemCols).from(s.foodItems)
        .where(and(eq(s.foodItems.userId, userId), inArray(s.foodItems.id, keeperIds)))
      for (const fi of keepers) foodItemsById.set(fi.id, fi)
    }

    // Children of the plans in this page. Variants and meals have no updated_at of their own and
    // cascade with the plan, so they are fetched by parent id rather than cursored — and they must
    // ride the SAME page as their plan, or a device receives a plan whose meals arrive never.
    const mealPlanIds = mealPlanRows.map(p => p.id)
    const mealPlanVariantRows = mealPlanIds.length
      ? await this.db.select().from(s.mealPlanVariants)
          .where(inArray(s.mealPlanVariants.mealPlanId, mealPlanIds))
      : []
    const mealPlanMealRows = mealPlanVariantRows.length
      ? await this.db.select().from(s.mealPlanMeals)
          .where(inArray(s.mealPlanMeals.variantId, mealPlanVariantRows.map(v => v.id)))
      : []
    const mealPlanDelta = {
      mealPlans: mealPlanRows.map(p => ({
        id: p.id, name: p.name, isActive: p.isActive, mealsPerDay: p.mealsPerDay,
        targetCalories: p.targetCalories, targetProteinG: p.targetProteinG,
        targetCarbsG: p.targetCarbsG, targetFatG: p.targetFatG,
        trainingTime: p.trainingTime,
        generatedAt: p.generatedAt.toISOString(),
        lastReviewedAt: p.lastReviewedAt ? p.lastReviewedAt.toISOString() : null,
        updatedAt: p.updatedAt.toISOString(),
        deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
      })),
      mealPlanVariants: mealPlanVariantRows,
      mealPlanMeals: mealPlanMealRows,
      planMealAnswers: planMealAnswerRows.map(a => ({
        id: a.id, planMealId: a.planMealId, logDate: a.logDate, answer: a.answer,
        answeredAt: a.answeredAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
        deletedAt: a.deletedAt ? a.deletedAt.toISOString() : null,
        estCalories: a.estCalories, estProteinG: a.estProteinG, estCarbsG: a.estCarbsG,
        estFatG: a.estFatG, estBiasKcal: a.estBiasKcal, estBasis: a.estBasis,
      })),
    }

    // `>=`: a page read WITH TIES can hold more than `pageLimit` rows (#3672).
    const page = (rows: { updatedAt: Date | string }[]) => ({
      hitLimit: rows.length >= pageLimit,
      maxUpdatedAt: rows.length ? new Date(rows[rows.length - 1].updatedAt as string | Date) : null,
    })
    const { syncedAt, hasMore } = resolveSyncCursor([
      page(bodyMetrics), page(sleepSessions), page(moodLogs), page(activityLogs),
      page(fitnessTests), page(prescribedRuns), page(workoutSessions), page(foodLogs), page(supplementLogs), page(injuries),
      page(exerciseLogs), page(setLogs), page(dayCheckins), page(mealPlanRows), page(planMealAnswerRows),
      { hitLimit: ouraDaily.length >= pageLimit,
        maxUpdatedAt: ouraDaily.length ? new Date(ouraDaily[ouraDaily.length - 1].updatedAt as unknown as string | Date) : null },
      { hitLimit: ouraDailySummary.length >= pageLimit,
        maxUpdatedAt: ouraDailySummary.length ? new Date(ouraDailySummary[ouraDailySummary.length - 1].updatedAt as unknown as string | Date) : null },
      { hitLimit: ouraDailyDerived.length >= pageLimit,
        maxUpdatedAt: ouraDailyDerived.length ? new Date(ouraDailyDerived[ouraDailyDerived.length - 1].updatedAt as unknown as string | Date) : null },
    ], pullStartedAt)

    // RV-174 — see `SyncDelta.programRoster`. Two small id-only reads, not windowed or paged:
    // a roster that stopped at a page boundary would delete the rows it did not reach.
    // #4145: live programs only, so a device that never saw the tombstone is still pruned to the roster.
    const programRosterRows = await this.db.select({ id: s.programs.id }).from(s.programs)
      .where(and(eq(s.programs.userId, userId), isNull(s.programs.deletedAt)))
    const styleRosterRows = await this.db.select({ id: s.progressionStyles.id }).from(s.progressionStyles)
      .where(eq(s.progressionStyles.userId, userId))

    return { programs, programSessions, sessionExercises, schedules, scheduleDays,
             progressionStyles, styleSets,
             programRoster: programRosterRows.map(r => r.id),
             progressionStyleRoster: styleRosterRows.map(r => r.id),
             bodyMetrics,
             // #3582: onsetAt / finalWakeAt / computedAwakenings ride on an Oura Cloud night with a usable
             // hypnogram and are absent otherwise; a client that does not know them ignores them.
             // #3600: restlessMin / movementMeasuredMin / recordingIncomplete / sourceAlgorithmVersion ride the
             // same way (computed on read, the window `listSleepSessions` counts in), absent when the source gave none.
             sleepSessions: sleepSessions.map(({ sleepPhase30Sec, bedtimeStart, movement30Sec, lowBatteryAlert, sleepAlgorithmVersion, ...row }) => {
               const shape = cloudNightShape({ sleepPhase30Sec, bedtimeStart })
               return {
                 ...row, ...shape,
                 ...cloudNightRecording({ movement30Sec, bedtimeStart, lowBatteryAlert, sleepAlgorithmVersion },
                   { from: shape.onsetAt ?? row.sleepStart, to: shape.finalWakeAt ?? row.sleepEnd }),
               }
             }),
             moodLogs, activityLogs, fitnessTests, prescribedRuns, workoutSessions,
             exerciseLogs, setLogs,
             personalRecords: personalRecords.map(r => ({
               ...r,
               updatedAt: r.achievedAt ?? new Date(0),
             })),
             personalRecordsComplete: true,
             ouraDaily: ouraDaily.map(r => ({
               ...r,
               contributors: r.contributors != null ? JSON.stringify(r.contributors) : null,
               updatedAt:    r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt),
             })),
             ouraDailySummary: ouraDailySummary.map(r => ({
               ...r,
               updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt),
             })),
             ouraDailyDerived: ouraDailyDerived.map(r => ({
               ...r,
               // 7 JSONB columns → stringified for the client's TEXT mirror (mirrors ouraDaily.contributors).
               modelVersions:             r.modelVersions             != null ? JSON.stringify(r.modelVersions)             : null,
               sleepContributors:         r.sleepContributors         != null ? JSON.stringify(r.sleepContributors)         : null,
               readinessContributors:     r.readinessContributors     != null ? JSON.stringify(r.readinessContributors)     : null,
               activityContributors:      r.activityContributors      != null ? JSON.stringify(r.activityContributors)      : null,
               illnessBiomarkers:         r.illnessBiomarkers         != null ? JSON.stringify(r.illnessBiomarkers)         : null,
               chronicStressContributors: r.chronicStressContributors != null ? JSON.stringify(r.chronicStressContributors) : null,
               bodyComp:                  r.bodyComp                  != null ? JSON.stringify(r.bodyComp)                  : null,
               updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt),
             })),
             // food_items has no updated_at; created_at stands in (same as personal_records)
             foodItems: [...foodItemsById.values()].map(fi => ({
               ...fi,
               updatedAt: fi.createdAt,
             })),
             foodLogs, supplements, supplementLogs, injuries, dayCheckins,
             ...mealPlanDelta,
             syncedAt, hasMore }
  }

  async pushMutations(userId: string, mutations: IncomingMutation[]): Promise<PushResult> {
    // #3862 item 3: the zone-minutes drops of a whole push are written once at its end, instead of a
    // timezone read and a write per changed workout or activity log. Only a push that can drop any.
    if (!mutations.some(m => ZONE_DROP_DOMAINS.has(m.domain))) return this.pushMutationsUnbatched(userId, mutations)
    let tz = DEFAULT_TZ
    try {
      tz = (await this.getUserById(userId))?.timezone ?? DEFAULT_TZ
    } catch (err) {
      logError('[pushMutations] getUserById failed; defaulting timezone', err)
    }
    return oura.batchZoneMinutesDrops(this.db, userId, tz, () => this.pushMutationsUnbatched(userId, mutations, tz))
  }

  private async pushMutationsUnbatched(userId: string, mutations: IncomingMutation[], knownTz?: string): Promise<PushResult> {
    let processed = 0
    const errors: PushResult['errors'] = []
    // Q-485: values the server accepted the mutation for but silently discarded. Separate from
    // `errors` on purpose — an error dead-letters the mutation, and a discarded field is not a
    // reason to throw away the fields that landed.
    const warnings: NonNullable<PushResult['warnings']> = []
    const filed: NonNullable<PushResult['filed']> = []

    // Resolve the user's timezone once — used by the workout_log branch.
    // Non-fatal: a transient DB error here must not 500 the whole batch
    // before any mutation is even tried.
    let userTz: string = knownTz ?? DEFAULT_TZ
    // `manual_sleep` needs it too: a typed night's date is its wake date in the user's timezone.
    // `body_metrics` needs it for the future-day guard below.
    // So does `mood_logs`: a check-in sent without its suggested list falls back to deriving one,
    // and that reads the day's recovery in the user's timezone (#3669 item 6).
    if (knownTz === undefined && mutations.some(m =>
      m.domain === 'workout_log' || m.domain === 'manual_sleep' || m.domain === 'body_metrics' || m.domain === 'mood_logs')) {
      try {
        const user = await this.getUserById(userId)
        userTz = user?.timezone ?? DEFAULT_TZ
      } catch (err) {
        logError('[pushMutations] getUserById failed; defaulting timezone', err)
      }
    }

    // #4581: the workouts that already had a set or a finish answered with a retryable hold in this push. The
    // items of one workout are one story (the finish counts what the sets stored, the baseline step reads
    // every set's estimate), so once one of them is held the rest of that workout's items in this push are held
    // too, unrun, with the same answer: the phone sends them again in order, and a finish can never run
    // without a set the server just refused. Items of other workouts and other domains go on untouched.
    const heldWorkouts = new Set<string>()

    for (const mut of mutations) {
      const workoutKey = mut.domain === 'workout_log' || mut.domain === 'complete_workout'
        ? workoutSessionIdOf(mut.payload) : null
      if (workoutKey && heldWorkouts.has(workoutKey)) {
        errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: HELD_BEHIND_TEXT, retryable: true })
        continue
      }
      try {
        const { syncStatus, updatedAt, deletedAt, ...clean } = mut.payload as Record<string, unknown>
        void syncStatus; void updatedAt; void deletedAt

        if (mut.domain === 'body_metrics') {
          // #3674: the same day rule `POST /api/body-metadata` applies, on the path both apps
          // actually write manual entries through. A phone whose clock is set ahead dates a weigh-in
          // in the future, and that row would then outrank every later one as "the most recent
          // weight" for good (Q-494). A rejection, not a retry: the date will not improve.
          const dayReason = ingestDayRejection(mut.date, todayInTz(userTz))
          if (dayReason) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: `body_metrics: ${dayReason}` })
            continue
          }
          const p = clean as Record<string, unknown>
          // A waterMlDelta payload (water-log-sheet's quick-add) is an increment,
          // not an absolute set — route it through incrementWaterLog, the same
          // function the web route uses, so concurrent adds sum instead of
          // last-writer-wins clobbering each other (SYNC-P7).
          if (typeof p.waterMlDelta === 'number') {
            // Signed, whole, non-zero and within +-5000 (an undo is a negative delta). Unvalidated, a
            // -1e9 delta drove the day's hydration to minus a billion via the raw SQL add; the SQL
            // now also floors the day at 0 and caps it at WATER_ML_MAX.
            const delta = validWaterMlDeltaOrNull(p.waterMlDelta)
            if (delta == null) throw new Error(`body_metrics: implausible waterMlDelta ${p.waterMlDelta}`)
            // Q-481: the one non-idempotent branch of the nineteen, so it is the one that dedupes on
            // the mutation id. A replay is counted as processed — it WAS processed, on an earlier
            // delivery — so the client confirms and drops it rather than retrying forever. An
            // id-less mutation (a pre-id client) cannot be deduped and keeps the old behaviour.
            if (mut.id) {
              await this.incrementWaterLogOnce(userId, mut.date, delta, mut.id)
            } else {
              await this.incrementWaterLog(userId, mut.date, delta)
            }
            processed++
            continue
          }
          // Matches the web route's (BodyMetadataPostSchema) numeric bounds — without
          // this a corrupted local payload could push an out-of-range value straight
          // past the push path, which only checked `typeof === 'number'`.
          //
          // Q-485: the bounds were never the problem — both paths import the same
          // `validation/body-metrics.ts`, so they cannot drift. What differed was the *answer*.
          // Same value, same field, same instant: `POST /api/body-metadata` → 400
          // `{"error":"Invalid body"}`, `POST /api/sync/push` → 200
          // `{"processed":1,"errors":[]}` with `weight_kg` NULL. The drop was invisible in all three
          // places it could have been recorded — no `errors[]` entry, so the client confirmed and
          // deleted the mutation; no console line; no `error_events` row.
          //
          // `bounded` records what it discards. It does NOT throw: a throw quarantines the mutation,
          // and the poison-pill rule forbids retrying a validation failure forever, so twelve new
          // throw sites would trade an invisible failure for a queue of red badges over values the
          // user cannot correct from a badge. Deciding *per field* which values are "incomplete,
          // keep going" and which are "meaningless, quarantine" is a product call, not one to make
          // in passing — `waterMlDelta` and `sleep_session` throw today and both are defensible.
          const dropped: string[] = []
          const bounded = (name: string, v: unknown, validate: (n: number) => number | null): number | undefined => {
            if (typeof v !== 'number') return undefined
            const ok = validate(v)
            if (ok == null) { dropped.push(`${name}=${v}`); return undefined }
            return ok
          }
          const measurementField = (name: string, v: unknown): number | undefined =>
            bounded(name, v, validMeasurementCmOrNull)
          // Phase-2 A4: thread the payload's source instead of hardcoding 'manual'. An oura_ble /
          // health_connect body_metrics push must write at its real source rank so the per-field
          // mergeSet preserves higher-ranked values (a hardcoded 'manual' rank-4 would stomp genuine
          // manual weight with ring data). Whitelist to a known HealthSource; default 'manual' (the
          // web/hand-entry path sends no source, and manual is the correct default there).
          const pushSource: HealthSource =
            typeof p.source === 'string' && (HEALTH_SOURCES as readonly string[]).includes(p.source)
              ? (p.source as HealthSource) : 'manual'
          await this.upsertBodyMetrics(userId, [{
            date: mut.date,
            weightKg:         bounded('weightKg', p.weightKg, validWeightKgOrNull),
            bodyFatPct:       bounded('bodyFatPct', p.bodyFatPct, validBodyFatPctOrNull),
            calories:         bounded('calories', p.calories, validCaloriesOrNull),
            proteinG:         bounded('proteinG', p.proteinG, validMacroGOrNull),
            carbsG:           bounded('carbsG', p.carbsG, validMacroGOrNull),
            fatG:             bounded('fatG', p.fatG, validMacroGOrNull),
            steps:            bounded('steps', p.steps, validStepsOrNull),
            // #5238: the devices' count on the screen a typed number was typed on.
            stepsDevice:      bounded('stepsDevice', p.stepsDevice, validStepsOrNull),
            distanceKm:       bounded('distanceKm', p.distanceKm, validDistanceKmOrNull),
            // These four reach the DB ONLY here (the web schema doesn't accept them) and were
            // type-checked with no bounds while every sibling used a validator — so a 5,000% SpO2
            // at client-chosen rank `manual` overwrote the ring's real reading.
            waterMl:          bounded('waterMl', p.waterMl, validWaterMlOrNull),
            restingHeartRate: bounded('restingHeartRate', p.restingHeartRate, validRestingHrOrNull),
            hrvMs:            bounded('hrvMs', p.hrvMs, validHrvMsOrNull),
            spo2Pct:          bounded('spo2Pct', p.spo2Pct, validSpo2PctOrNull),
            waistCm:          measurementField('waistCm', p.waistCm),
            chestCm:          measurementField('chestCm', p.chestCm),
            armCm:            measurementField('armCm', p.armCm),
            thighCm:          measurementField('thighCm', p.thighCm),
            hipCm:            measurementField('hipCm', p.hipCm),
            neckCm:           measurementField('neckCm', p.neckCm),
          }], pushSource)
          // Q-485: the write succeeded, so this is not an error — but a value the web route refuses
          // with a message was discarded here without one. Recorded on both channels: the log line
          // makes it diagnosable at all, and the warning reaches the client without dead-lettering
          // the mutation (which `errors[]` would).
          if (dropped.length > 0) {
            console.warn('[pushMutations] body_metrics: discarded out-of-range value(s)', { date: mut.date, dropped })
            warnings.push({
              id: mut.id, domain: mut.domain, date: mut.date,
              warning: `${VALUE_DISCARDED_WARNING_PREFIX}${dropped.join(', ')}`,
            })
          }
          processed++
        } else if (mut.domain === 'mood_logs') {
          // Q-131: this branch used to cast straight through — an arbitrary string reached the
          // NOT NULL energy_level column and every readiness/energy surface then rendered it as a
          // real check-in. Same schema the web route parses.
          const moodCheck = MoodFieldsSchema.safeParse(clean)
          if (!moodCheck.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid mood_logs payload' })
            continue
          }
          const p = moodCheck.data
          await this.saveMoodLog(userId, {
            logDate:      mut.date,
            energyLevel:  p.energyLevel,
            // The mood check-in no longer collects sleep quality, so the queued
            // mutation omits it; default to 'ok' to match /api/mood and the local
            // store. Without this, the NOT NULL sleep_quality column rejects the
            // insert and the mood mutation is stranded in the outbox forever — so
            // the check-in reappears on every app open.
            sleepQuality: p.sleepQuality ?? 'ok',
            bodyState:    p.bodyState   ?? [],
            soreMuscles:  p.soreMuscles ?? [],
            // BF-173: the list the sheet showed, when it sent one. Dropping it here made the server
            // re-derive it at push time, against a recovery feed the lifter never saw (#3669 item 6).
            suggestedSoreMuscles: p.suggestedSoreMuscles,
          }, userTz)
          processed++
        } else if (mut.domain === 'day_checkins') {
          const p = clean as Record<string, unknown>
          // LA-128. **This path stays LENIENT about unknown keys while the web route is `.strict()`,
          // and the asymmetry is deliberate — do not "fix" it by stricting these two schemas.**
          //
          // Two reasons. First, stricting either one alone rejects everything: each is parsed
          // against the WHOLE payload, so the scales schema sees `journal`/`soreMuscles`/`phase`
          // and the extras schema sees the ten scales. Second, and the real argument: an outbox
          // item is rejected per-item and never retried, so a strict failure here does not surface
          // a mistake, it DELETES a check-in the user already wrote. Turning today's partial save
          // into no save is the wrong trade on a queue that may hold an older payload shape from
          // before an app update.
          //
          // The route needs `.strict()` because nothing else gates what a sheet can post. This path
          // is already gated: a new field must pass `store.upsertDayCheckin` and the local SQLite
          // column list first (LB-124 needed a local migration for exactly this), so it cannot
          // reach here unnoticed the way a POST body can.
          const scaleCheck = DayCheckinScalesSchema.safeParse(p)
          if (!scaleCheck.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid day_checkins scale value' })
            continue
          }
          // Matches the web route's journal max-length / soreMuscles element type
          // (SYNC-P4) — without this, an unbounded journal string or a non-string
          // soreMuscles entry could push straight past the outbox path.
          const extrasCheck = DayCheckinExtrasSchema.safeParse(p)
          if (!extrasCheck.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid day_checkins journal/soreMuscles value' })
            continue
          }
          // Matches the web route's z.enum(['evening', 'morning']).default('evening'):
          // omitted defaults to 'evening', but a present-and-invalid value is rejected
          // rather than silently coerced — a plain text column with no DB check
          // constraint would otherwise happily store an arbitrary string.
          if (p.phase !== undefined && p.phase !== 'evening' && p.phase !== 'morning') {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid day_checkins phase value' })
            continue
          }
          // Q-465, mirroring the web route: a body with no answers writes a row indistinguishable
          // from a real check-in in which the user said nothing. Rejected per-item rather than
          // retried — a mutation carrying no information will never carry any, so retrying it
          // forever is the poison-pill shape the outbox exists to avoid.
          if (!dayCheckinHasAnswers(p)) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Day check-in carries no answers' })
            continue
          }
          const phase = (p.phase as 'evening' | 'morning' | undefined) ?? 'evening'
          const num = (v: unknown) => typeof v === 'number' ? v : null
          await this.saveDayCheckin(userId, {
            logDate:           mut.date,
            phase,
            // #5044, mirroring the web route: an untouched evening scale is null.
            ...answeredEveningScales(phase, {
              physicalTiredness: num(p.physicalTiredness),
              mentalDrain:       num(p.mentalDrain),
              barelyMoved:       num(p.barelyMoved),
              hydration:         num(p.hydration),
              lateHeavyMeal:     num(p.lateHeavyMeal),
            }, extrasCheck.data.eveningAnswered),
            wakeMood:          num(p.wakeMood),
            // TN-57, mirroring the web route — including its ORDER. This runs after the Q-465
            // guard above, which here rejects per-item with no retry: nulling first would turn the
            // owner's daily untouched check-in into a poison pill that never reaches the server.
            ...answeredMorningScales({
              perceivedRecovery: num(p.perceivedRecovery),
              sleepQualityFeel:  num(p.sleepQualityFeel),
              perceivedRecoveryTouched: extrasCheck.data.perceivedRecoveryTouched ?? false,
              sleepQualityFeelTouched:  extrasCheck.data.sleepQualityFeelTouched ?? false,
            }),
            motivation:        num(p.motivation),
            restingSoreness:   num(p.restingSoreness),
            illnessContext:            extrasCheck.data.illnessContext ?? null,
            perceivedRecoveryTouched:  extrasCheck.data.perceivedRecoveryTouched ?? false,
            sleepQualityFeelTouched:   extrasCheck.data.sleepQualityFeelTouched ?? false,
            ...resolveVsAnswer(extrasCheck.data),
            soreMuscles:       extrasCheck.data.soreMuscles ?? [],
            journal:           extrasCheck.data.journal ?? null,
          }, dayCheckinColumnsNotGiven(p))
          processed++
        } else if (mut.domain === 'food_items') {
          // Q-24 §5: this branch previously had NO schema — `id`/`name` were type-checked and
          // every nutrition field went through `typeof v === 'number' ? v : 0`, so queueing the
          // write offline bypassed the web route's caps entirely and a non-number silently
          // became 0. Both paths now parse the same shared schema.
          const parsed = FoodItemPushSchema.safeParse(clean)
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid food_items payload' })
            continue
          }
          const p = parsed.data
          // The same call the web route makes (sibling-surface parity): a scanned food queued
          // offline gets the Atwater repair it would get online, and a hand-entered one keeps its
          // values (#2876), not a second, different rule.
          const sanitised = sanitiseFoodItemNutrition({
            calories: p.calories, proteinG: p.proteinG, carbsG: p.carbsG, fatG: p.fatG,
            servingSizeG: p.servingSizeG, fiberG: p.fiberG, sugarG: p.sugarG,
            sodiumMg: p.sodiumMg, satFatG: p.satFatG,
          }, p.source)
          // BF-35. The web route REFUSES a bad image; this branch drops it and keeps the food.
          // That asymmetry is the RV-32 precedent and it is deliberate: a 4xx here is a poison pill
          // the outbox quarantines, so refusing would cost the user a whole food item over a
          // picture. Same validator, same cap — only the consequence differs.
          const imageRejection = rejectMealImage(p.imageDataUri, FOOD_ITEM_IMAGE_MAX_BYTES)
          const foodImage = imageRejection ? null : (p.imageDataUri ?? null)
          await this.createFoodItem(userId, {
            id: p.id,
            name: p.name,
            brand: p.brand,
            servingSizeG: sanitised.servingSizeG ?? 100,  // web route's default (Q-131) — 0 makes every per-serving calculation collapse
            calories: sanitised.calories ?? 0,
            proteinG: sanitised.proteinG ?? 0,
            carbsG: sanitised.carbsG ?? 0,
            fatG: sanitised.fatG ?? 0,
            fiberG: sanitised.fiberG,
            sugarG: sanitised.sugarG,
            sodiumMg: sanitised.sodiumMg,
            satFatG: sanitised.satFatG,
            source: p.source ?? 'manual',
            // Q-131: the push branch dropped barcode entirely and hardcoded region to '' while the
            // web route passes both through with an 'AU' default — so the same item saved offline
            // lost its barcode (no rescan match afterwards) and landed region-less.
            barcode: p.barcode,
            region: p.region ?? 'AU',
            imageDataUri: foodImage,
          })
          // Q-485: accepted the mutation, silently dropped a field the web route would have named.
          if (imageRejection) {
            console.warn('[pushMutations] food_items: discarded image', { date: mut.date, reason: imageRejection })
            warnings.push({
              id: mut.id, domain: mut.domain, date: mut.date,
              warning: mealImageRejectionMessage(imageRejection, FOOD_ITEM_IMAGE_MAX_BYTES),
            })
          }
          processed++
        } else if (mut.domain === 'food_logs') {
          const p = clean as Record<string, unknown>
          if (p.deleted) {
            await this.deleteFoodLog(String(p.id), userId)
          } else {
            // Matches the web route's quantityMultiplier range check (`QUANTITY_MULTIPLIER_MIN` to
            // `QUANTITY_MULTIPLIER_MAX`, packages/shared/src/nutrition/quantity-bounds.ts) —
            // without it a corrupted local payload could push an out-of-range value straight
            // past the push path.
            const qm = p.quantityMultiplier ?? 1.0
            if (!quantityMultiplierInRange(qm)) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: `quantityMultiplier must be between ${QUANTITY_MULTIPLIER_MIN} and ${QUANTITY_MULTIPLIER_MAX}` })
              continue
            }
            // BF-39. Typed rather than String()-coerced: `String(undefined)` is the literal
            // "undefined", which a uuid column rejects at the driver — and a driver error here is a
            // poison pill the outbox quarantines, costing the whole log over an optional field.
            const savedMealId = typeof p.savedMealId === 'string' ? p.savedMealId : null
            const mealGroupId = typeof p.mealGroupId === 'string' ? p.mealGroupId : null
            // BF-97. Through the same helper the web route uses, so the two write paths cannot
            // disagree about what a name is — and it truncates rather than rejecting, because a 4xx
            // here quarantines the mutation and costs the whole log over a display string.
            const mealGroupName = normalizeMealGroupName(p.mealGroupName)
            // Same ownership check as the web route, savedMealId included — the sibling-surface
            // rule: a check the route makes and the push branch skips is how the two drift.
            if (!(await this.foodLogRefsValid(userId, String(p.mealTypeId), String(p.foodItemId), savedMealId))) {
              // #5255: the meal type can be deleted after its logs, so a skipped edit is told apart here.
              if (!(isUuid(p.id) && await n.isFoodLogDeleted(this.db, userId, p.id))) {
                errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'FK ownership check failed' })
                continue
              }
              warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: FOOD_LOG_DELETED_WARNING })
              processed++
              continue
            }
            try {
              await this.createFoodLog(userId, {
                id:                 String(p.id),
                date:               mut.date,
                mealTypeId:         String(p.mealTypeId),
                foodItemId:         String(p.foodItemId),
                quantityMultiplier: qm,
                loggedAt:           p.loggedAt ? new Date(String(p.loggedAt)) : undefined,
                savedMealId,
                mealGroupId,
                mealGroupName,
              })
            } catch (err) {
              // #5255: the log was deleted since this edit was queued. As for a saved meal (#4312).
              if (!isFoodLogDeletedError(err)) throw err
              warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: FOOD_LOG_DELETED_WARNING })
            }
          }
          processed++
        } else if (mut.domain === 'supplement_logs') {
          const p = clean as Record<string, unknown>
          if (p.deleted) {
            await this.unlogSupplement(String(p.supplementId), userId, String(p.logDate))
          } else {
            // BF-3 — the dose the DEVICE recorded when it was taken, not the definition's dose now.
            // A mutation queued offline can drain days later, by which time the definition may have
            // been titrated; stamping from the definition here would write the new dose onto an old
            // act. Absent (an older client), `logSupplement` falls back to the definition.
            //
            // LA-97 — the vial and the timestamp travel too. `logSupplement` re-reads the CURRENT
            // vial and stamps `new Date()` when these are absent, which is right for the web route
            // (the tick and the stamp are the same instant) and wrong here for the same reason the
            // dose is: a mutation queued offline drains later, and by then the current vial may be
            // a different mix. An older client that sends none still gets the old fallback.
            //
            // LA-98 — a key the payload does not carry stays ABSENT, so `resolveLoggedDose` fills
            // it from the definition; a key present as null is kept as null, because that is what
            // the device recorded. An older client sends none of them and gets the definition, as
            // before. The `in` test is what separates the two — `typeof p.amount === 'number'`
            // alone cannot, since it answers "no" to both.
            await this.logSupplement(String(p.supplementId), userId, String(p.logDate), {
              ...('amount' in p ? { amount: typeof p.amount === 'number' ? p.amount : null } : {}),
              ...('unit' in p ? { unit: typeof p.unit === 'string' ? p.unit : null } : {}),
              ...('doseText' in p ? { doseText: typeof p.doseText === 'string' ? p.doseText : null } : {}),
              takenAt: typeof p.takenAt === 'string' ? p.takenAt : null,
              vialStrengthMg: typeof p.vialStrengthMg === 'number' ? p.vialStrengthMg : null,
              vialWaterMl: typeof p.vialWaterMl === 'number' ? p.vialWaterMl : null,
              vialUnitsPerMl: typeof p.vialUnitsPerMl === 'number' ? p.vialUnitsPerMl : null,
            })
          }
          processed++
        } else if (mut.domain === 'supplements') {
          const p = clean as Record<string, unknown>
          if (p.deleted) {
            await this.deleteSupplement(String(p.id), userId)
          } else {
            // A missing name previously stringified to the literal "undefined"
            // (SYNC-P4) — reject instead of storing a nonsense supplement name.
            const name = typeof p.name === 'string' ? p.name.trim() : ''
            if (!name) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid supplements payload: missing name' })
              continue
            }
            try {
              await this.createSupplement(userId, {
                id:              String(p.id),
                name,
                dose:            p.dose ? String(p.dose) : null,
                defaultAmount:   typeof p.defaultAmount === 'number' ? p.defaultAmount : null,
                unit:            typeof p.unit === 'string' ? p.unit : null,
                reminderEnabled: Boolean(p.reminderEnabled),
                startedOn:       typeof p.startedOn === 'string' ? p.startedOn : null,
                stoppedOn:       typeof p.stoppedOn === 'string' ? p.stoppedOn : null,
                dosePrompt:      Boolean(p.dosePrompt),
                reminderTime:    p.reminderTime ? String(p.reminderTime) : null,
                sortOrder:       typeof p.sortOrder === 'number' ? p.sortOrder : 0,
                active:          p.active !== false,
              })
            } catch (err) {
              if (!isSupplementDeletedError(err)) throw err
              warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: SUPPLEMENT_DELETED_WARNING })
            }
          }
          processed++
        } else if (mut.domain === 'saved_meals') {
          const p = clean as Record<string, unknown>
          if (typeof p.id !== 'string') {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid saved_meals payload: missing id' })
            continue
          }
          if (p.deleted) {
            await this.deleteSavedMeal(p.id, userId)
          } else {
            const name = typeof p.name === 'string' ? p.name.trim() : ''
            if (!name) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid saved_meals payload: missing name' })
              continue
            }
            const rawItems = Array.isArray(p.items) ? p.items : []
            const items = rawItems
              .filter((it): it is { foodItemId: string; quantityMultiplier: number } =>
                !!it && typeof it === 'object'
                && typeof (it as Record<string, unknown>).foodItemId === 'string'
                && typeof (it as Record<string, unknown>).quantityMultiplier === 'number')
              .map(it => ({ foodItemId: it.foodItemId, quantityMultiplier: it.quantityMultiplier }))
            // createSavedMeal upserts idempotently on the client-minted id, so this
            // one branch replays both offline creates and edits (create+edit out of
            // order lands in place instead of duplicating or 404ing).
            // Mirrors the web route's default: an older client that predates `servings` sends
            // nothing, which must read as a single-portion meal rather than zero.
            const servings = typeof p.servings === 'number' && p.servings > 0 ? p.servings : 1
            // Same cap as the web route, re-checked here rather than trusted: this is the offline
            // replay path, and a client-side cap is not a cap (Q-396). `undefined` leaves a stored
            // image alone; an explicit null removes it; anything oversized quarantines the mutation
            // rather than wedging the queue behind it.
            const rawImage = p.imageDataUri
            let imageDataUri: string | null | undefined
            if (rawImage === null) imageDataUri = null
            else if (typeof rawImage === 'string') {
              const reject = rejectMealImage(rawImage)
              if (reject) {
                errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: mealImageRejectionMessage(reject) })
                continue
              }
              imageDataUri = rawImage
            }
            // BF-11e. Same `undefined` vs `[]` distinction as the web route and as `imageDataUri`
            // above: a mutation queued by an older bundle carries no `mealTypeIds` at all, and must
            // leave the stored tags alone rather than clearing them on replay. Non-string entries
            // are dropped here rather than trusted — this is the offline path, and the payload sat
            // in local SQLite since whenever the user acted.
            const rawTags = p.mealTypeIds
            const mealTypeIds = Array.isArray(rawTags)
              ? rawTags.filter((t): t is string => typeof t === 'string')
              : undefined
            try {
              await this.createSavedMeal(userId, name, items, p.id, servings, imageDataUri, mealTypeIds)
            } catch (err) {
              // #4312: the meal was deleted since this write was queued. The delete wins; the
              // mutation counts as processed so it leaves the phone's outbox instead of jamming it.
              // The warning tells the phone the write was skipped, so it does not wait for a
              // read-back that can never show the meal (it would retry and dead-letter the change).
              if (!isSavedMealDeletedError(err)) throw err
              warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: SAVED_MEAL_DELETED_WARNING })
            }
          }
          processed++
        } else if (mut.domain === 'activity_logs') {
          const p = clean as Record<string, unknown>
          if (typeof p.id !== 'string') {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid activity_logs payload: missing id' })
            continue
          }
          // Q-328. Delete was the one activity-log write with no outbox path, so it could not be
          // made offline at all — the client bare-`fetch`ed and simply failed. Same `deleted` flag
          // convention as `supplements` and `saved_meals` above, and the same repo function the web
          // route calls, so the two write paths cannot drift.
          //
          // A miss is NOT an error here. `deleteActivityLog` returns false for a row that is absent
          // or not yours, and quarantining on that would dead-letter the commonest benign replay —
          // a delete re-sent because its confirmation never landed. The row is gone either way,
          // which is what the mutation asked for.
          if (p.deleted) {
            await this.deleteActivityLog(userId, p.id)
            processed++
            continue
          }
          // Validate against the same schema as the web route (SYNC-P3) — without
          // this, a title-less/type-less local payload minted `String(undefined)`
          // ("undefined") straight into the DB instead of being rejected.
          const parsed = ActivityLogBody.safeParse({ ...p, date: mut.date })
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: `Invalid activity_logs payload — ${describeZodFailure(parsed.error)}` })
            continue
          }
          const { startTime, durationMin, endTime: providedEndTime } = parsed.data
          try {
            const saved = await this.saveActivityLog(userId, {
              ...parsed.data,
              id: p.id,
              endTime: deriveEndTime(startTime, durationMin, providedEndTime),
            }, { overwrite: true })
            // #5060: a retry of a save whose answer was lost is matched to the same row by
            // `sameActivity`, so it is told the same id as the first time.
            if (saved.id !== p.id && mut.id) filed.push({ id: mut.id, rowId: saved.id })
          } catch (err) {
            // #5256: the activity was deleted since this edit was queued. The delete wins.
            if (!isActivityDeletedError(err)) throw err
            warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: ACTIVITY_DELETED_WARNING })
          }
          processed++
        } else if (mut.domain === 'fitness_tests') {
          const p = clean as Record<string, unknown>
          if (typeof p.id !== 'string') {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid fitness_tests payload: missing id' })
            continue
          }
          const parsed = FitnessTestBody.safeParse({ ...p, date: mut.date })
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid fitness_tests payload' })
            continue
          }
          await this.saveFitnessTest(userId, { ...parsed.data, id: p.id })
          processed++
        } else if (mut.domain === 'prescribed_run') {
          const p = clean as Record<string, unknown>
          // Same shared schema + repo function as the web PATCH route — the two write
          // paths cannot drift. No this.db/raw sql here (CI check-push-mutations rule).
          const parsed = PrescribedRunPatchBody.safeParse(p)
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid prescribed_run payload' })
            continue
          }
          await this.updatePrescribedRun(userId, parsed.data.id, {
            status: parsed.data.status,
            activityLogId: parsed.data.activityLogId ?? null,
            completedAs: parsed.data.completedAs,
          })
          processed++
        } else if (mut.domain === 'injuries') {
          const p = clean as Record<string, unknown>
          type InjSeverity = import('@trainingai/shared/types/injury').Injury['severity']
          // #4426: an id the account does not own writes nothing and is refused for that mutation (counted in
          // `errors`, never in `processed`), for a create, an update and a delete alike. A retry cannot make
          // another person's id yours, so the client's bounded retries set it aside.
          const notOwned = () => errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'injuries: unknown or non-owned injury' })
          if (p.deleted) {
            // A delete re-sent after its confirmation was lost finds the tombstoned row and still matches.
            // An id that exists under no account is already gone: counted as processed, nothing written (as on
            // `main`). Only an id another account owns is refused.
            if (!(await this.deleteInjury(String(p.id), userId)) && (await this.injuryOwnedByAnotherAccount(String(p.id), userId))) { notOwned(); continue }
          } else if (p.resolvedDate !== undefined) {
            // Preserve the existing branch order: any payload carrying resolvedDate
            // is a resolve/unresolve patch (full upserts from the outbox never set it).
            try {
              await this.updateInjury(String(p.id), userId, {
                resolvedDate: p.resolvedDate ? String(p.resolvedDate) : null,
              })
            } catch (err) {
              if (err instanceof NotFoundError) { notOwned(); continue }
              throw err
            }
          } else {
            // Matches the web route's severity enum + muscleName presence check
            // (SYNC-P4) — without this, a corrupted local payload could cast an
            // arbitrary string straight into the `severity` column.
            const muscleName = typeof p.muscleName === 'string' && !isBlankInjuryArea(p.muscleName) ? normalizeInjuryArea(p.muscleName) : ''
            const severity = String(p.severity)
            if (!muscleName || !['mild', 'moderate', 'severe'].includes(severity)) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid injuries payload' })
              continue
            }
            try {
              await this.createInjury(userId, {
                id:           String(p.id),
                muscleName,
                notes:        p.notes ? String(p.notes) : null,
                severity:     severity as InjSeverity,
                startedDate:  String(p.startedDate),
                resolvedDate: null,
              })
            } catch (err) {
              if (err instanceof NotFoundError) { notOwned(); continue }
              throw err
            }
          }
          processed++
        } else if (mut.domain === 'workout_log') {
          // #3916: the `*-core` modules take this repository and never import `@/lib/data`, so the
          // data layer does not reach back into itself (the guard is data-layer-readiness-cycle.test.ts).
          const { logExerciseWithRepo } = await import('@trainingai/shared/workout/log-exercise-core')
          const { LogExerciseUploadSchema } = await import('@trainingai/shared/workout/log-payload')
          const parsed = LogExerciseUploadSchema.safeParse(mut.payload)
          if (!parsed.success) {
            console.error('[pushMutations] workout_log safeParse failed:', JSON.stringify(parsed.error.flatten()))
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid workout_log payload' })
            continue
          }
          const stamp = editStampFromPayload(parsed.data)
          const logged = await logExerciseWithRepo(this, userId, parsed.data, userTz, stamp)
          // Issue 2721: a superseded write is still `processed`, so the client confirms and drops it —
          // an `errors` entry would retry it and then dead-letter a copy that was never wanted.
          // Both warnings are added only once the write has gone through, so a failed mutation never
          // carries a warning that says it was applied.
          if (stamp.kind === 'unstamped') warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: UNSTAMPED_WARNING })
          if (logged.superseded) warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: SUPERSEDED_WARNING })
          if (logged.phaseReadSkipped) warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: STORED_WITHOUT_READ_WARNING })
          processed++
        } else if (mut.domain === 'exercise_log_edit') {
          // RV-175. The same write PATCH /api/workout-entry runs, given this repository (#3916).
          const { ExerciseLogEditSchema, editExerciseLogWithRepo } = await import('@/lib/workout/exercise-log-edits-core')
          const parsed = ExerciseLogEditSchema.safeParse(mut.payload)
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid exercise_log_edit payload' })
            continue
          }
          // A miss goes to `errors`, not `processed`: the commonest cause is the log itself still
          // being in the outbox behind a failed push, which a later attempt resolves. The client's
          // bounded retries then dead-letter a genuinely orphaned edit (see session_rpe below).
          const stamp = editStampFromPayload(parsed.data)
          const edited = await editExerciseLogWithRepo(this, userId, parsed.data, stamp)
          if (!edited.found) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'No matching exercise log for exercise_log_edit' })
            continue
          }
          if (stamp.kind === 'unstamped') warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: UNSTAMPED_WARNING })
          if (edited.superseded) warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: SUPERSEDED_WARNING })
          processed++
        } else if (mut.domain === 'exercise_log_delete') {
          const { ExerciseLogDeleteSchema, deleteExerciseLogWithRepo } = await import('@/lib/workout/exercise-log-edits-core')
          const parsed = ExerciseLogDeleteSchema.safeParse(mut.payload)
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid exercise_log_delete payload' })
            continue
          }
          // A miss is NOT an error, as with activity_logs (Q-328): a delete re-sent because its
          // confirmation never landed finds nothing, and the row is gone either way.
          // Issue 2721: a delete is never superseded — see `deleteExerciseLog`. It is still counted
          // when it arrives unstamped, so the old-client tally covers all three domains.
          await deleteExerciseLogWithRepo(this, userId, parsed.data.exerciseLogId)
          if (editStampFromPayload(parsed.data).kind === 'unstamped') warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: UNSTAMPED_WARNING })
          processed++
        } else if (mut.domain === 'workout_session_delete') {
          const { WorkoutSessionDeleteSchema, deleteWorkoutSessionAndReconcileWithRepo } = await import('@/lib/workout/delete-session-reconcile-core')
          const parsed = WorkoutSessionDeleteSchema.safeParse(mut.payload)
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid workout_session_delete payload' })
            continue
          }
          await deleteWorkoutSessionAndReconcileWithRepo(this, userId, parsed.data.workoutSessionId)
          processed++
        } else if (mut.domain === 'session_rpe') {
          const rpeCheck = SessionRpeSchema.safeParse(mut.payload)
          if (!rpeCheck.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid session_rpe payload' })
            continue
          }
          // Q-460: not `processed++` unconditionally. A session_rpe whose session row is absent
          // server-side — not yet synced, deleted from another device, or an id that drifted — used
          // to be counted as processed and dropped from the outbox, leaving the RPE on the device
          // forever with nothing to retry and no error surface.
          //
          // `errors` is the right channel and not a quarantine: the client gives a failed mutation
          // bounded retries with backoff (30 s → 2 m → 8 m → 32 m, `MAX_MUTATION_ATTEMPTS = 5`) and
          // then dead-letters it. So the common transient case — the RPE pushed before the session
          // that carries it — succeeds on a later attempt, and a genuinely orphaned one lands in the
          // dead-letter queue rather than vanishing.
          if (!await this.setSessionRpe(userId, rpeCheck.data.workoutSessionId, rpeCheck.data.sessionRpe)) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'No matching workout session for session_rpe' })
            continue
          }
          processed++
        } else if (mut.domain === 'complete_workout') {
          const { completeWorkoutWithRepo } = await import('@trainingai/shared/workout/complete-workout-core')
          const { CompleteWorkoutPayloadSchema } = await import('@trainingai/shared/workout/complete-payload')
          const parsed = CompleteWorkoutPayloadSchema.safeParse(mut.payload)
          if (!parsed.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid complete_workout payload' })
            continue
          }
          const completed = await completeWorkoutWithRepo(this, userId, parsed.data)
          if (completed.periodizationReadSkipped) warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: STORED_WITHOUT_READ_WARNING })
          // Same post-completion HR pipeline the web route runs — sync the Oura window, then
          // attribute it to the workout and its sets. This branch used to fire only the sync
          // half, and only when `ctx` carried an origin+cookie, so an offline-completed workout
          // never got per-set attribution: a silent regression of the Q-11 Defect B fix, which
          // landed on the web route alone. Sharing one function is what stops the two write
          // paths drifting again (Q-123a). Given this repository, so the data layer never imports
          // `@/lib/data` back (#3916).
          const { syncAndAttributeSessionHrWithRepo } = await import('@/lib/workout/post-completion-hr-core')
          syncAndAttributeSessionHrWithRepo(this, userId, parsed.data.workoutSessionId, userTz).catch(() => {})
          // The next prescription is generated on demand when the session is next opened,
          // not eagerly here — see app/api/complete-workout/route.ts for why.
          processed++
        } else if (mut.domain === 'oura_daily_summary') {
          // Phase-2 A1: the device-computed nightly summary + rolling EMA baselines, backed up to
          // Railway. Delegates to the shared window-scoped upsert (NOT replaceOuraDailySummary,
          // which deletes all rows — that would wipe history on every pushed night). Payload keys
          // mirror the Drizzle column props (flat camelCase); the six baselines arrive flattened as
          // *BaselineMeanX8/*BaselineDevX8 and are reassembled into BaselineStateRow objects.
          // Q-24 §4: these are client-supplied ANALYSIS outputs, not raw readings — the six
          // rolling EMA baselines and their shared n_history age counter are carried forward
          // night to night and drive every baseline-relative readiness/illness contributor. A
          // poisoned push is not one bad day, it is the state the next weeks are measured
          // against. Bounds reject the physically impossible only.
          const summaryCheck = OuraDailySummaryPushSchema.safeParse(clean)
          if (!summaryCheck.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Implausible oura_daily_summary value' })
            continue
          }
          const p = clean as Record<string, unknown>
          const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
          const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null)
          const baseline = (mean: unknown, dev: unknown) => {
            const m = int(mean)
            return m != null ? { meanX8: m, devX8: int(dev) ?? 0 } : null
          }
          await this.upsertOuraDailySummary(userId, [{
            date: mut.date,
            sleepDurationHours: num(p.sleepDurationHours),
            sleepEfficiency:    num(p.sleepEfficiency),
            deepSleepHours:     num(p.deepSleepHours),
            remSleepHours:      num(p.remSleepHours),
            restlessPeriods:    int(p.restlessPeriods),
            sleepLatencySec:    int(p.sleepLatencySec),
            hrvAvgMs:           num(p.hrvAvgMs),
            rhrLowBpm:          num(p.rhrLowBpm),
            rhrAvgBpm:          num(p.rhrAvgBpm),
            recoveryIndexHours: num(p.recoveryIndexHours),
            tempMeanC:          num(p.tempMeanC),
            tempDevC:           num(p.tempDevC),
            metAvg:             num(p.metAvg),
            breathAvgRpm:       num(p.breathAvgRpm),
            hrvBaseline:    baseline(p.hrvBaselineMeanX8, p.hrvBaselineDevX8),
            rhrBaseline:    baseline(p.rhrBaselineMeanX8, p.rhrBaselineDevX8),
            tempBaseline:   baseline(p.tempBaselineMeanX8, p.tempBaselineDevX8),
            sleepBaseline:  baseline(p.sleepBaselineMeanX8, p.sleepBaselineDevX8),
            metBaseline:    baseline(p.metBaselineMeanX8, p.metBaselineDevX8),
            breathBaseline: baseline(p.breathBaselineMeanX8, p.breathBaselineDevX8),
            nHistory:       int(p.nHistory) ?? 0,
          }])
          processed++
        } else if (mut.domain === 'oura_daily_derived') {
          // Phase-2 A2: the device-computed scored/analysis outputs (illness, resilience, chronic
          // stress, readiness/sleep/activity scores, body-comp, …), backed up to Railway. Delegates
          // to the shared COALESCE upsert (upsertOuraDailyDerived) — a null field never clobbers a
          // good stored value, so passing the whole patch with nulls for absent fields is safe. The
          // 7 JSONB columns arrive as TEXT from the local mirror and are JSON.parsed back to objects.
          // Q-24 §4: bound the fields whose range is definitional (scores are 0-100, minutes
          // cannot exceed a day). The open-ended research metrics stay unbounded on purpose —
          // see the schema's own note.
          const derivedCheck = OuraDailyDerivedPushSchema.safeParse(clean)
          if (!derivedCheck.success) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Implausible oura_daily_derived value' })
            continue
          }
          const p = clean as Record<string, unknown>
          const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
          const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null)
          const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
          const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
          const ts = (v: unknown): Date | null => {
            if (typeof v !== 'string') return null
            const d = new Date(v)
            return Number.isNaN(d.getTime()) ? null : d
          }
          const json = (v: unknown): unknown | null => {
            if (v == null) return null
            if (typeof v === 'string') { try { return JSON.parse(v) } catch { return null } }
            return v
          }
          await this.upsertOuraDailyDerived(userId, mut.date, {
            source:                str(p.source),
            modelVersions:         json(p.modelVersions),
            sleepScore:            int(p.sleepScore),
            sleepContributors:     json(p.sleepContributors),
            readinessScore:        int(p.readinessScore),
            readinessContributors: json(p.readinessContributors),
            readinessSource:       str(p.readinessSource),
            activityScore:         int(p.activityScore),
            activityContributors:  json(p.activityContributors),
            trainingLoadOts:       num(p.trainingLoadOts),
            acwr:                  num(p.acwr),
            trainingLoadHigh:      bool(p.trainingLoadHigh),
            trainingLoadGate:      str(p.trainingLoadGate),
            trainingLoadGridLen:   int(p.trainingLoadGridLen),
            trainingLoadValidMin:  int(p.trainingLoadValidMin),
            trainingLoadEvaluatedAt: ts(p.trainingLoadEvaluatedAt),
            recoveryIndexHours:    num(p.recoveryIndexHours),
            nightHrvBaselineMs:    num(p.nightHrvBaselineMs),
            illnessFlag:           str(p.illnessFlag),
            illnessScore:          int(p.illnessScore),
            illnessBiomarkers:     json(p.illnessBiomarkers),
            daytimeStressScaled:   num(p.daytimeStressScaled),
            stressHighMinutes:     int(p.stressHighMinutes),
            recoveryHighMinutes:   int(p.recoveryHighMinutes),
            chronicStressScore:    int(p.chronicStressScore),
            chronicStressContributors: json(p.chronicStressContributors),
            resilienceLevel:               num(p.resilienceLevel),
            resilienceDailyStress:         num(p.resilienceDailyStress),
            resilienceDailyRestorativeTime: num(p.resilienceDailyRestorativeTime),
            resilienceDailySleepRecovery:  num(p.resilienceDailySleepRecovery),
            resilienceGranular:            num(p.resilienceGranular),
            resilienceConfidence:          num(p.resilienceConfidence),
            // These two were in DERIVED_COLS, in the local mirror, in the outbox payload and in the
            // round-trip test's fixture, and absent from this branch — so a device backing up its
            // derived rows silently lost them. Exactly the class the field-coverage test exists to
            // catch; it compared the fixture against DERIVED_COLS rather than asserting what landed,
            // so it could not see a gap on this side. Found 2026-09-04 while adding trainingLoadGate.
            daytimeStressCoverageMin:      int(p.daytimeStressCoverageMin),
            chronicStressGranularNights:   int(p.chronicStressGranularNights),
            stillRhrBpm:                   num(p.stillRhrBpm),
            stillRhrCoverageMin:           int(p.stillRhrCoverageMin),
            bdiDerived:            num(p.bdiDerived),
            bodyComp:              json(p.bodyComp),
          })
          processed++
        } else if (mut.domain === 'sleep_session') {
          // Phase-2 A3: device-derived BLE sleep, backed up to Railway. Delegates to the shared
          // upsertOuraSleep with source='oura_ble' — which does the sourceMap/mergeSet per-field
          // rank merge, so it never stomps a higher-ranked Samsung-Health/manual sleep row (a plain
          // upsert would). Natural key is (user_id, sleep_start); the dedup id is oura_id. Missing
          // ouraId/sleepStart/sleepEnd quarantines the mutation (throws → per-item error), never
          // wedging the queue or upserting a bad row.
          const p = clean as Record<string, unknown>
          const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
          const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null)
          const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
          const toDate = (v: unknown): Date | null => (typeof v === 'string' || typeof v === 'number' ? new Date(v) : null)
          const ouraId = str(p.ouraId)
          const sleepStart = toDate(p.sleepStart)
          const sleepEnd = toDate(p.sleepEnd)
          if (!ouraId || !sleepStart || !sleepEnd || Number.isNaN(sleepStart.getTime()) || Number.isNaN(sleepEnd.getTime())) {
            throw new Error('sleep_session: missing/invalid ouraId, sleepStart or sleepEnd')
          }
          // Cross-field: the two timestamps parsing was the ENTIRE check. `sleepEnd < sleepStart`
          // was allowed, and the stage hours were each unbounded and never summed against the
          // window — four ≤24 h stages could total 96 hours inside a one-hour night. This writes at
          // rank `oura_ble`, the same rank the server's own rollup uses, so newer-wins means a bad
          // row REPLACES the server-computed session including its SleepNet staging.
          const spanHours = (sleepEnd.getTime() - sleepStart.getTime()) / 3_600_000
          const sleepReason = sleepImplausibleReason({
            spanHours,
            durationHours:   num(p.durationHours),
            deepSleepHours:  num(p.deepSleepHours),
            remSleepHours:   num(p.remSleepHours),
            lightSleepHours: num(p.lightSleepHours),
            awakHours:       num(p.awakHours),
          })
          if (sleepReason) throw new Error(`sleep_session: implausible — ${sleepReason}`)
          await this.upsertOuraSleep(userId, [{
            ouraId, date: mut.date, sleepStart, sleepEnd,
            durationHours:   num(p.durationHours),
            deepSleepHours:  num(p.deepSleepHours),
            remSleepHours:   num(p.remSleepHours),
            lightSleepHours: num(p.lightSleepHours),
            awakHours:       num(p.awakHours),
            efficiency:      num(p.efficiency),
            onsetLatencySec: int(p.onsetLatencySec),
            averageHrvMs:    num(p.averageHrvMs),
            avgHeartRate:    num(p.avgHeartRate),
            lowestHeartRate: num(p.lowestHeartRate),
            restlessPeriods: int(p.restlessPeriods),
            // No `sleepScore` (#3011): our sleep score lives in `oura_daily_derived`, and a device
            // value for the session column is never ours to store.
            respiratoryRate: num(p.respiratoryRate),
            sleepPhase5Min:  str(p.sleepPhase5Min),
            timeInBedHours:  num(p.timeInBedHours),
          }], 'oura_ble')
          processed++
        } else if (mut.domain === 'rest_days') {
          // BF-84. Calls the same `setRestDay` the web route calls, so the two write paths cannot
          // drift — the standing rule that a diverged push branch is how the web half works while
          // the APK mutation strands silently.
          //
          // `resting` must be a real boolean rather than truthy: a missing field would otherwise
          // read as "un-rest" and silently withdraw a choice the user made. A malformed payload is
          // a permanent 4xx — retrying cannot make it parse — so it quarantines.
          //
          // The slash→dash replace matches every sibling branch, but note it is NOT load-bearing
          // here: `date` is a DATE column and Postgres parses `2026/08/22` to the same day, which
          // was confirmed by mutation (removing it fails nothing). It stays for shape-consistency,
          // so a later change that does date arithmetic on this value starts from the ISO form.
          const p = clean as Record<string, unknown>
          if (typeof p.resting !== 'boolean') {
            throw new Error('rest_days: `resting` must be a boolean')
          }
          await this.setRestDay(userId, mut.date.replace(/\//g, '-'), p.resting)
          processed++
        } else if (mut.domain === 'manual_bedtime') {
          // Q-519. Calls the same `setManualSleepStart` the web route calls, so the two write paths
          // cannot drift — the standing rule that one bad `pushMutations` branch is how the web half
          // works while the APK mutation strands silently.
          //
          // **Deliberately NOT routed through `upsertOuraSleep`/`mergeSet`**, unlike the
          // `sleep_session` branch above. That merge ranks competing *measurements* of one quantity;
          // a remembered bedtime is a different quantity in its own column, and the audit behind that
          // split is docs/reviews/2026-08-26-manual-bedtime-write-audit.md.
          //
          // A date with no session row is a permanent 4xx, not a transient one — the night will not
          // appear later because of a retry — so it quarantines rather than retrying forever.
          const p = clean as Record<string, unknown>
          const raw = p.at
          if (raw != null && typeof raw !== 'string') {
            throw new Error('manual_bedtime: `at` must be an ISO string or null')
          }
          const at = raw != null ? new Date(raw) : null
          if (at != null && Number.isNaN(at.getTime())) {
            throw new Error('manual_bedtime: unparseable `at`')
          }
          const saved = await this.setManualSleepStart(userId, mut.date.replace(/\//g, '-'), at)
          if (!saved) {
            // #5258: a day whose every night was removed will not take this bedtime on any retry.
            if (!(await this.sleepNightRemoved(userId, mut.date.replace(/\//g, '-')))) {
              throw new Error(`manual_bedtime: no sleep session for ${mut.date}`)
            }
            warnings.push({ id: mut.id, domain: mut.domain, date: mut.date, warning: SLEEP_NIGHT_REMOVED_WARNING })
          }
          processed++
        } else if (mut.domain === 'partial_night') {
          // #2265. The same `setPartialNight` the web route calls. A night that is not the caller's
          // live device night is a permanent failure, not a transient one, so it quarantines.
          const p = clean as Record<string, unknown>
          const parsedMark = PartialNightPayloadSchema.safeParse(p)
          if (!parsedMark.success) {
            throw new Error(`partial_night: ${describeZodFailure(parsedMark.error)}`)
          }
          const saved = await withNightRescore(this, userId, () =>
            this.setPartialNight(userId, parsedMark.data.id, parsedMark.data.partial ? new Date() : null),
          partialNightRescore)
          if (saved === 'not_found') {
            throw new Error(`partial_night: no device night ${parsedMark.data.id}`)
          }
          processed++
        } else if (mut.domain === 'manual_sleep') {
          // #2338. The same parse and the same `saveManualSleepNight` the web route calls, so the two
          // write paths cannot drift. The date is derived from the wake time in the user's timezone,
          // exactly as the route derives it, and `mut.date` is not trusted for it: the row's key is
          // (user, wake date), and a device whose clock zone differs from the profile must not file
          // the night under another date than the web would.
          //
          // An implausible or malformed night is a permanent 4xx — a retry cannot make it plausible —
          // so it quarantines rather than wedging the queue. A replay of an applied mutation edits the
          // same row to the same values: (user, wake date) is a unique key for manual nights.
          //
          // Issue 2606: `{ id, deleted: true }` on the same domain is a removal, calling the same
          // `deleteManualSleepNight` as `DELETE /api/sleep-sessions/manual`. Already removed is a
          // replay and counts as processed. So does an id with no row for this user: the end state
          // the device asked for (no such night) already holds, and another user's id changes
          // nothing. A device night is a permanent refusal, quarantined: it can never be removed.
          if (isManualSleepRemoval(clean)) {
            const removal = ManualSleepRemovePayloadSchema.safeParse(clean)
            if (!removal.success) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: `Invalid manual_sleep removal — ${describeZodFailure(removal.error)}` })
              continue
            }
            const outcome = await this.deleteManualSleepNight(userId, removal.data.id)
            if (outcome === 'not_manual') {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'manual_sleep removal: a night a device measured cannot be removed' })
              continue
            }
            processed++
            continue
          }
          const parsedNight = parseManualNight(clean, userTz, new Date())
          if (!parsedNight.ok) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: `Invalid manual_sleep payload — ${parsedNight.issues ? describeZodFailure(parsedNight.issues) : parsedNight.reason}` })
            continue
          }
          await this.saveManualSleepNight(userId, parsedNight.night)
          processed++
        } else if (mut.domain === 'plan_meal_answers') {
          // Q-187 phase 2. Calls the same `mp.savePlanMealAnswer` / `mp.deletePlanMealAnswer` the
          // web route calls, so the two write paths cannot drift — including the two-level ownership
          // join, which is the part a hand-rolled push branch would be most likely to skip.
          const p = clean as Record<string, unknown>
          const planMealId = typeof p.planMealId === 'string' ? p.planMealId : ''
          const logDate = typeof p.logDate === 'string' ? p.logDate : mut.date
          if (!planMealId) {
            errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'Invalid plan_meal_answers payload: missing planMealId' })
            continue
          }
          const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
          if (p.deleted) {
            await mp.deletePlanMealAnswer(this.db, userId, planMealId, logDate.replace(/\//g, '-'))
          } else if (p.answer === 'estimated') {
            // BF-203a. A device estimate. Routing it to `savePlanMealAnswer` would store it as a
            // DECLINE. Calories are required, as the table's shape constraint also insists.
            const calories = num(p.estCalories)
            if (calories == null || calories < 0) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'plan_meal_answers: estimate without calories' })
              continue
            }
            const saved = await mp.saveClientEstimate(this.db, userId, logDate.replace(/\//g, '-'), {
              id: typeof p.id === 'string' ? p.id : undefined,
              planMealId,
              calories: Math.round(calories),
              proteinG: num(p.estProteinG) ?? 0,
              carbsG: num(p.estCarbsG) ?? 0,
              fatG: num(p.estFatG) ?? 0,
              biasKcal: Math.round(num(p.estBiasKcal) ?? 0),
            })
            if (!saved) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'plan_meal_answers: unknown or non-owned plan meal' })
              continue
            }
          } else {
            const saved = await mp.savePlanMealAnswer(this.db, userId, {
              id: typeof p.id === 'string' ? p.id : undefined,
              planMealId,
              logDate: logDate.replace(/\//g, '-'),
            })
            // A null means the plan meal is not this user's, or no longer exists. Quarantine rather
            // than retry: neither condition resolves by trying again, and a poison pill must never
            // block the mutations queued behind it.
            if (!saved) {
              errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: 'plan_meal_answers: unknown or non-owned plan meal' })
              continue
            }
          }
          processed++
        } else {
          // Unrecognized domain (SYNC-Q1): a newer client pushing against an older
          // server (mid-deploy) must not have its mutation silently confirmed and
          // dropped — falling through with neither `processed++` nor an error would
          // leave the mutation out of `errors`, so the client's `resolveFailedOutboxIds`
          // treats it as succeeded and deletes it forever. Report it as a retryable
          // failure instead: the client's existing bounded-retry/dead-letter path
          // (MAX_MUTATION_ATTEMPTS) already caps how long it survives, so a
          // genuinely-removed domain still can't wedge the queue forever.
          errors.push({ id: mut.id, domain: mut.domain, date: mut.date, error: `Unsupported domain: ${mut.domain}` })
        }
      } catch (err) {
        // Surface the real cause — per-mutation failures are otherwise only
        // returned in the 200 response body and never hit the server logs.
        logError(`[pushMutations] error ${mut.domain} ${mut.date}`, err)
        // Q-475: this catch is the only place that still holds the driver error. `String(err)`
        // flattens a dead database and a rejected payload into the same sentence, and the client
        // was then dead-lettering the first as if it were the second. Classify here, while the
        // cause chain is intact.
        errors.push({
          // #3673: `String(err)` of a Drizzle error ends with the mutation's bound values. This string
          // goes back to the device and, for a retryable one, into `error_events` via the route.
          id: mut.id, domain: mut.domain, date: mut.date, error: scrubErrorText(String(err)),
          ...(isRetryableWriteError(err) ? { retryable: true } : {}),
        })
        if (workoutKey && isRetryableWriteError(err)) heldWorkouts.add(workoutKey)
      }
    }

    return { processed, errors, ...(warnings.length && { warnings }), ...(filed.length && { filed }) }
  }

  private rowToInjury(r: typeof s.injuries.$inferSelect): Injury {
    return {
      id: r.id,
      userId: r.userId,
      muscleName: r.muscleName,
      notes: r.notes ?? null,
      severity: r.severity as Injury['severity'],
      startedDate: r.startedDate,
      resolvedDate: r.resolvedDate ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }
  }

  private rowToSupplement(r: typeof s.supplements.$inferSelect): Supplement {
    return {
      id: r.id,
      userId: r.userId,
      name: r.name,
      dose: r.dose ?? null,
      defaultAmount: r.defaultAmount ?? null,
      unit: r.unit ?? null,
      startedOn: r.startedOn ?? null,
      stoppedOn: r.stoppedOn ?? null,
      dosePrompt: r.dosePrompt,
      reminderEnabled: r.reminderEnabled,
      reminderTime: r.reminderTime ?? null,
      sortOrder: r.sortOrder,
      active: r.active,
      createdAt: r.createdAt.toISOString(),
    }
  }

  async createFeedback(userId: string, data: { type: string; title: string; description?: string | null; screenshotData?: string | null }): Promise<void> {
    await this.db.insert(s.feedbackSubmissions).values({
      userId,
      type: data.type,
      title: data.title,
      description: data.description ?? null,
      screenshotData: data.screenshotData ?? null,
    })
  }

  async listFeedback(): Promise<{ id: string; type: string; title: string; description: string | null; screenshotData: string | null; createdAt: string; userEmail: string; userName: string | null }[]> {
    const rows = await this.db
      .select({
        id: s.feedbackSubmissions.id,
        type: s.feedbackSubmissions.type,
        title: s.feedbackSubmissions.title,
        description: s.feedbackSubmissions.description,
        screenshotData: s.feedbackSubmissions.screenshotData,
        createdAt: s.feedbackSubmissions.createdAt,
        userEmail: s.users.email,
        userName: s.users.displayName,
      })
      .from(s.feedbackSubmissions)
      .innerJoin(s.users, eq(s.feedbackSubmissions.userId, s.users.id))
      .orderBy(desc(s.feedbackSubmissions.createdAt))
    return rows.map(r => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    }))
  }

  async insertAppLoadMetric(m: {
    userId: string; route: string; totalMs: number; cold: boolean
    responseStartMs?: number | null; domContentMs?: number | null; buildId?: string | null
  }): Promise<void> {
    await this.db.insert(s.appLoadMetrics).values({
      userId: m.userId,
      route: m.route,
      responseStartMs: m.responseStartMs ?? null,
      domContentMs: m.domContentMs ?? null,
      totalMs: m.totalMs,
      cold: m.cold,
      buildId: m.buildId ?? null,
    })

    const now = Date.now()
    if (shouldPrune(lastAppLoadPrune, now, APP_LOAD_PRUNE_THROTTLE_MS)) {
      lastAppLoadPrune = now
      this.db.execute(sql`DELETE FROM app_load_metrics WHERE created_at < now() - interval '14 days'`)
        .catch(err => logError('[prune] app_load_metrics failed:', err))
    }
  }

  async insertErrorEvent(event: { userId: string | null; source: 'client' | 'server'; message: string; stack?: string | null; url?: string | null; userAgent?: string | null }): Promise<void> {
    // #3673: the one sink every repository caller shares. A server-side message can quote a Drizzle
    // or pg error, so no row value reaches the table whichever caller built the text. (A client row
    // is the device's own report and is stored as sent.)
    const server = event.source === 'server'
    await this.db.insert(s.errorEvents).values({
      userId: event.userId,
      source: event.source,
      message: server ? scrubErrorText(event.message) : event.message,
      stack: event.stack == null ? null : server ? scrubErrorStack(event.stack) : event.stack,
      url: event.url ?? null,
      userAgent: event.userAgent ?? null,
    })

    const now = Date.now()
    if (shouldPrune(lastErrorEventPrune, now, ERROR_EVENT_PRUNE_THROTTLE_MS)) {
      lastErrorEventPrune = now
      trackPendingWrite(this.db.execute(sql`DELETE FROM error_events WHERE created_at < now() - interval '30 days'`).catch(err => logError('[prune] error_events failed:', err)))
    }
  }

  async listErrorEvents(limit: number): Promise<{ id: string; source: string; message: string; stack: string | null; url: string | null; userAgent: string | null; createdAt: string; userEmail: string | null }[]> {
    const rows = await this.db
      .select({
        id: s.errorEvents.id,
        source: s.errorEvents.source,
        message: s.errorEvents.message,
        stack: s.errorEvents.stack,
        url: s.errorEvents.url,
        userAgent: s.errorEvents.userAgent,
        createdAt: s.errorEvents.createdAt,
        userEmail: s.users.email,
      })
      .from(s.errorEvents)
      .leftJoin(s.users, eq(s.errorEvents.userId, s.users.id))
      .orderBy(desc(s.errorEvents.createdAt))
      .limit(limit)
    return rows.map(r => ({ ...r, userEmail: r.userEmail ?? null, createdAt: r.createdAt.toISOString() }))
  }

  // ── AI call observability (ai_call_log) ─────────────────────────────────────
  async insertAiCallLog(row: AiCallLogInput): Promise<void> {
    await this.db.insert(s.aiCallLog).values({
      userId: row.userId ?? null,
      section: row.section,
      model: row.model,
      inputTokens: row.inputTokens ?? null,
      outputTokens: row.outputTokens ?? null,
      totalTokens: row.totalTokens ?? null,
      latencyMs: row.latencyMs ?? null,
      ok: row.ok,
      outcome: row.outcome,
      fingerprint: row.fingerprint ?? null,
      payloadBytes: row.payloadBytes ?? null,
      cachedInputTokens: row.cachedInputTokens ?? null,
    })

    const now = Date.now()
    if (shouldPrune(lastAiCallLogPrune, now, AI_CALL_LOG_PRUNE_THROTTLE_MS)) {
      lastAiCallLogPrune = now
      this.db.execute(sql`DELETE FROM ai_call_log WHERE created_at < now() - interval '30 days'`).catch(err => logError('[prune] ai_call_log failed:', err))
    }
  }

  async getAiCallUsageSummary(sinceHours: number, windowSeconds: number, bucketHours: number): Promise<AiCallUsageSummary> {
    // #4474. Rows are read the way the migration backfilled them, so a row the PREVIOUS release's code
    // wrote after the migration (the minutes of a deploy when both run, or a rollback) is read right:
    // it leaves `outcome` at the default, files a stop under `<section>-stopped`, and marks a failure
    // only with `ok = false`. Same rule as migration 202612101635.
    const log = sql`(
      SELECT user_id, fingerprint, created_at, input_tokens, output_tokens, total_tokens, latency_ms,
             CASE WHEN outcome = 'ok' AND section LIKE '%-stopped' THEN left(section, length(section) - 8) ELSE section END AS section,
             CASE WHEN outcome = 'ok' AND section LIKE '%-stopped' THEN 'stopped'
                  WHEN outcome = 'ok' AND NOT ok THEN 'failed'
                  ELSE outcome END AS outcome
      FROM ai_call_log
      WHERE created_at > now() - make_interval(hours => ${sinceHours})
    ) AS log`
    // Per-section totals, worst-first by token spend. A stopped call (the person left) has no or
    // partial token counts, so it is kept out of the section's calls, tokens and latency (as when it
    // was filed under its own `-stopped` section) and counted beside them: `stopped_calls`, and what
    // tokens it did report in `stopped_total_tokens`, which stay in the grand total as they always
    // were. Never an estimate of the tokens.
    const sectionRows = (await this.db.execute(sql`
      SELECT section,
             count(*) FILTER (WHERE outcome <> 'stopped')::bigint AS calls,
             count(*) FILTER (WHERE outcome = 'failed')::bigint AS errors,
             count(*) FILTER (WHERE outcome = 'stopped')::bigint AS stopped_calls,
             COALESCE(sum(total_tokens) FILTER (WHERE outcome = 'stopped'), 0)::bigint AS stopped_total_tokens,
             COALESCE(sum(input_tokens) FILTER (WHERE outcome <> 'stopped'), 0)::bigint AS input_tokens,
             COALESCE(sum(output_tokens) FILTER (WHERE outcome <> 'stopped'), 0)::bigint AS output_tokens,
             COALESCE(sum(total_tokens) FILTER (WHERE outcome <> 'stopped'), 0)::bigint AS total_tokens,
             COALESCE(round(avg(latency_ms) FILTER (WHERE outcome <> 'stopped')), 0)::bigint AS avg_latency_ms
      FROM ${log}
      GROUP BY section
      ORDER BY total_tokens DESC, calls DESC
    `)).rows as Record<string, string | number>[]

    // Calls over time — fixed-width buckets, newest first.
    const timelineRows = (await this.db.execute(sql`
      SELECT to_char(date_bin(make_interval(hours => ${bucketHours}), created_at, now()), 'YYYY-MM-DD"T"HH24:MI:SS') AS bucket,
             count(*)::bigint AS calls,
             COALESCE(sum(total_tokens), 0)::bigint AS total_tokens
      FROM ai_call_log
      WHERE created_at > now() - make_interval(hours => ${sinceHours})
      GROUP BY bucket
      ORDER BY bucket DESC
    `)).rows as Record<string, string | number>[]

    // Double-trip detection: consecutive calls sharing (user, section, fingerprint)
    // within windowSeconds are redundant repeats. Deterministic — a diagnostic count,
    // never gates behaviour. A stopped call is left out: a stop followed at once by the same
    // question asked again is a legitimate re-ask, not a repeat (#4474; it was unpaired before only
    // because its section name differed).
    const dupRows = (await this.db.execute(sql`
      WITH gaps AS (
        SELECT section, fingerprint,
               EXTRACT(EPOCH FROM (created_at - LAG(created_at) OVER (
                 PARTITION BY user_id, section, fingerprint ORDER BY created_at))) AS gap_sec
        FROM ${log}
        WHERE fingerprint IS NOT NULL AND outcome <> 'stopped'
      )
      SELECT section,
             count(*) FILTER (WHERE gap_sec IS NOT NULL AND gap_sec <= ${windowSeconds})::bigint AS redundant_calls,
             count(DISTINCT fingerprint) FILTER (WHERE gap_sec IS NOT NULL AND gap_sec <= ${windowSeconds})::bigint AS affected_fingerprints
      FROM gaps
      GROUP BY section
      HAVING count(*) FILTER (WHERE gap_sec IS NOT NULL AND gap_sec <= ${windowSeconds}) > 0
      ORDER BY redundant_calls DESC
    `)).rows as Record<string, string | number>[]

    const sections = sectionRows.map(r => ({
      section: String(r.section),
      calls: Number(r.calls),
      errors: Number(r.errors),
      stoppedCalls: Number(r.stopped_calls),
      stoppedTotalTokens: Number(r.stopped_total_tokens),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      totalTokens: Number(r.total_tokens),
      avgLatencyMs: Number(r.avg_latency_ms),
    }))

    return {
      sinceHours,
      windowSeconds,
      ...sumSectionTotals(sections),
      sections,
      timeline: timelineRows.map(r => ({ bucket: String(r.bucket), calls: Number(r.calls), totalTokens: Number(r.total_tokens) })),
      doubleTrips: dupRows.map(r => ({ section: String(r.section), redundantCalls: Number(r.redundant_calls), affectedFingerprints: Number(r.affected_fingerprints) })),
    }
  }

  /** Latest clock anchor observation for the user. */
  async getOuraClockAnchor(userId: string): Promise<{ id: number; anchorDs: number; anchorUtc: Date } | null> {
    const [a] = await this.db
      .select({ id: s.ouraBleClockAnchors.id, anchorDs: s.ouraBleClockAnchors.anchorDs, anchorUtc: s.ouraBleClockAnchors.anchorUtc })
      .from(s.ouraBleClockAnchors)
      .where(eq(s.ouraBleClockAnchors.userId, userId))
      .orderBy(desc(s.ouraBleClockAnchors.createdAt))
      .limit(1)
    return a ? { id: a.id, anchorDs: Number(a.anchorDs), anchorUtc: new Date(a.anchorUtc) } : null
  }

  /**
   * The newest epoch and its highest `anchor_ds`, in one aggregate row.
   *
   * This is all the ingest path needs — it asks only "which epoch are we in, and has this batch
   * gone backwards past its high-water mark". It used to answer that by loading **every** anchor
   * row and reducing in JS, on every batch: in production that made this the single hottest scan
   * in the database, 17,045 sequential scans reading 45.2M tuples from a 3,297-row table (Q-143).
   *
   * An index would not have helped — the old query returned all rows for the only user, so the
   * sequential scan was the correct plan for it. The cost was the call pattern, and it grew for
   * the life of the ring. This reads one row regardless of how many anchors accumulate.
   *
   * Equivalent to `currentEpoch(anchors)` plus the max `anchorDs` within that epoch, since
   * `currentEpoch` is `max(epoch)` (`lib/oura-ble/clock.ts`). Returns null when the user has no
   * anchors, matching `currentEpoch`'s null.
   */
  async getOuraClockEpochHead(userId: string): Promise<{ epoch: number; maxAnchorDs: number } | null> {
    const [row] = await this.db
      .select({
        epoch: s.ouraBleClockAnchors.epoch,
        maxAnchorDs: sql<string>`max(${s.ouraBleClockAnchors.anchorDs})`,
      })
      .from(s.ouraBleClockAnchors)
      .where(eq(s.ouraBleClockAnchors.userId, userId))
      .groupBy(s.ouraBleClockAnchors.epoch)
      .orderBy(desc(s.ouraBleClockAnchors.epoch))
      .limit(1)
    return row ? { epoch: row.epoch, maxAnchorDs: Number(row.maxAnchorDs) } : null
  }

  /**
   * The single most recently *observed* anchor, by `anchor_utc`.
   *
   * The ingest path stamps `measured_at` off this one specifically. Ordered by `anchor_utc`
   * rather than `created_at` (which `getOuraClockAnchor` uses) to preserve exactly what the
   * previous full-table `reduce` picked: the max `anchorUtcMs`. The two agree for anchors this
   * path writes — it sets both to the same instant — but only `anchor_utc` is the value the
   * reduce actually compared.
   */
  async getNewestOuraClockAnchorByUtc(userId: string): Promise<{ anchorDs: number; anchorUtcMs: number } | null> {
    const [row] = await this.db
      .select({ anchorDs: s.ouraBleClockAnchors.anchorDs, anchorUtc: s.ouraBleClockAnchors.anchorUtc })
      .from(s.ouraBleClockAnchors)
      .where(eq(s.ouraBleClockAnchors.userId, userId))
      .orderBy(desc(s.ouraBleClockAnchors.anchorUtc))
      .limit(1)
    return row ? { anchorDs: Number(row.anchorDs), anchorUtcMs: new Date(row.anchorUtc).getTime() } : null
  }

  /** Every clock-anchor observation for the user, oldest first (migration 161). Reads that
   *  convert a ds resolve it against the observation nearest *that frame*, not the newest.
   *  The ingest path deliberately does NOT use this — see `getOuraClockEpochHead`. */
  async getOuraClockAnchors(userId: string): Promise<ClockAnchor[]> {
    const rows = await this.db
      .select({
        epoch: s.ouraBleClockAnchors.epoch,
        anchorDs: s.ouraBleClockAnchors.anchorDs,
        anchorUtc: s.ouraBleClockAnchors.anchorUtc,
      })
      .from(s.ouraBleClockAnchors)
      .where(eq(s.ouraBleClockAnchors.userId, userId))
      .orderBy(asc(s.ouraBleClockAnchors.anchorDs))
    return rows.map(r => ({ epoch: r.epoch, anchorDs: Number(r.anchorDs), anchorUtcMs: new Date(r.anchorUtc).getTime() }))
  }

  /** RV-182 ② — the offsets only, one row per epoch. Prefer this over `getOuraClockAnchors`
   *  whenever the anchors are merely reduced to an offset, which was every read path but the
   *  rollup's. */
  async getOuraClockOffsets(userId: string): Promise<ClockOffsets> {
    return oura.getOuraClockOffsets(this.db, userId)
  }

  /** How far the BLE rollup's derivation has reached, in wall-clock time.
   *
   *  The watermark is `anchor.anchorDs` written by a run that COMPLETED, which is what makes it
   *  the right measure for BF-83's provisional badge: `max(oura_raw_samples.measured_at)` says
   *  what has been ingested, and on 2026-09-01 that was already 6:38 while the sleep row still
   *  ended at 4:46, because the rollup had not re-derived from the batch yet. Resolved through
   *  `resolveDsToMs` rather than a stored timestamp so it cannot go stale when the clock model
   *  changes — the same reason `getOuraRawSamples` stopped reading `measured_at`. */
  async getSleepCoverageEnd(userId: string): Promise<Date | null> {
    const clock = await this.getOuraClockOffsets(userId)   // RV-182 ②
    const epoch = clock.epoch
    if (epoch == null) return null
    const ds = await oura.getOuraRollupWatermark(this.db, userId, epoch)
    if (ds == null) return null
    const ms = dsToMs(ds, clock, epoch)
    return ms == null ? null : new Date(ms)
  }

  async getOuraRollupState(userId: string): Promise<{ lastRolledDs: number; epoch: number } | null> {
    return oura.getOuraRollupState(this.db, userId)
  }

  async getOuraHeartrateBySource(userId: string, source: string, from: Date, to: Date): Promise<{ timestamp: Date; bpm: number }[]> {
    const rows = await this.db
      .select({ timestamp: s.ouraHeartrate.timestamp, bpm: s.ouraHeartrate.bpm })
      .from(s.ouraHeartrate)
      .where(and(
        eq(s.ouraHeartrate.userId, userId),
        eq(s.ouraHeartrate.source, source),
        gte(s.ouraHeartrate.timestamp, from),
        lte(s.ouraHeartrate.timestamp, to),
      ))
      .orderBy(asc(s.ouraHeartrate.timestamp))
    return rows
  }

  /** The stored daytime-stress buckets, for the body-battery stress-day route (PS-15). Read-only, and
   *  the only reader — everything else writes this table or reads it through the rollup. */
  async getOuraDaytimeStressBuckets(userId: string, from: Date, to: Date): Promise<{ bucketMid: Date; level: number }[]> {
    return this.db
      .select({ bucketMid: s.ouraDaytimeStressBuckets.bucketMid, level: s.ouraDaytimeStressBuckets.level })
      .from(s.ouraDaytimeStressBuckets)
      .where(and(
        eq(s.ouraDaytimeStressBuckets.userId, userId),
        gte(s.ouraDaytimeStressBuckets.bucketMid, from),
        lte(s.ouraDaytimeStressBuckets.bucketMid, to),
      ))
      .orderBy(asc(s.ouraDaytimeStressBuckets.bucketMid))
  }

  async getOuraDaytimeSignals(userId: string, from: Date, to: Date): Promise<{
    temp: { tsMs: number; valueC: number }[]
    met: { tsMs: number; value: number }[]
    still: number[]
    motion: { tsMs: number; lowIntensity: number }[]
  }> {
    // LA-139: resolve against the WHOLE anchor series, not the newest one. `getOuraClockAnchor`
    // returns a single `(ring_ds ↔ utc)` pair; measured 2026-09-25 the table holds 12,545 of them
    // and 39 of the 40 most recent consecutive pairs disagree by more than a minute about the
    // ring's clock rate (worst 56 min), because each is stamped per drained batch. One pair is
    // therefore a sample of a noisy series, and using it alone slides the whole window. The six
    // other readers in this file already use `resolveDsToMs`/`resolveMsToDs`, which take a robust
    // offset across the epoch — `getOuraClockAnchors`' own comment says reads "resolve it against
    // the observation nearest that frame, not the newest". These four were the exceptions.
    const clock = await this.getOuraClockOffsets(userId)   // RV-182 ②
    const epoch = clock.epoch
    if (epoch == null) return { temp: [], met: [], still: [], motion: [] }
    const fromDs = msToDs(from.getTime(), clock, epoch)
    const toDs = msToDs(to.getTime(), clock, epoch)
    if (fromDs == null || toDs == null) return { temp: [], met: [], still: [], motion: [] }
    const startDs = Math.floor(fromDs)
    const endDs = Math.ceil(toDs)
    const rows = await readRawFrames(this.db, userId, { tags: [0x46, 0x69, 0x50, 0x72, 0x47], startDs, endDs, caller: 'oura-daytime-signals' })
    const temp: { tsMs: number; valueC: number }[] = []
    const met: { tsMs: number; value: number }[] = []
    const still: number[] = []
    const motion: { tsMs: number; lowIntensity: number }[] = []
    for (const r of rows) {
      const tsMs = dsToMs(Number(r.ds), clock, epoch)
      if (tsMs == null) continue
      // #2115 v4: a 0x72 frame marks a still minute; its presence is the signal, not its values.
      if (r.tag === 0x72) { still.push(tsMs); continue }
      // #2781: the motion map reads the low-intensity byte as fitted (see `motionLowIntensity`).
      if (r.tag === 0x47) { if (r.bodyHex) motion.push({ tsMs, lowIntensity: motionLowIntensity(hexToBytes(r.bodyHex)) }); continue }
      const decoded = r.decoded ?? (r.bodyHex ? decodeEventBody(r.tag, hexToBytes(r.bodyHex)) : null)
      if (!decoded) continue
      if (r.tag === 0x50) {
        for (const v of numArr(decoded, 'met')) met.push({ tsMs, value: v })
      } else {
        for (const c of numArr(decoded, 'temps_c')) temp.push({ tsMs, valueC: c })
      }
    }
    return { temp, met, still, motion }
  }

  async insertOuraBatteryPoll(userId: string, percent: number, charging: boolean | null): Promise<void> {
    // Unpruned, like `strap_status`. This table once pruned at 90 days, with no source or user filter,
    // which would have eroded the Bluetooth history the ring battery health chart reads back through
    // (120 days) and the Oura Cloud rows beside it (#3069). The read bounds what it returns instead
    // (`getRingBatteryReadings` downsamples); a retention delete is the owner's call.
    await this.db.insert(s.ouraBleBatteryPoll).values({ userId, percent, charging })
  }

  // #2469. Unpruned, like `strap_status`: the client posts at most hourly while the app is open, so
  // the table grows by a few rows a day, and its value is looking back over a churn window nobody
  // knew to watch. A retention prune is a delete, which is the owner's call, not this PR's.
  // #2478. Insert-only and idempotent: the conflict target includes user_id, so a client-supplied
  // detection id can only ever name this user's own rows, and a repeat is skipped rather than
  // updated. Unpruned for now, like `oura_ble_link_stats`: a few rows per probe, and a prune is a
  // delete, which is the owner's call.
  async insertDetectionEvents(userId: string, events: DetectionEventWrite[]): Promise<number> {
    if (events.length === 0) return 0
    const inserted = await this.db.insert(s.detectionEvents)
      .values(events.map(e => ({ userId, ...e })))
      .onConflictDoNothing({ target: [s.detectionEvents.userId, s.detectionEvents.detectionId, s.detectionEvents.kind] })
      .returning({ id: s.detectionEvents.id })
    return inserted.length
  }

  async insertOuraLinkStats(userId: string, stats: OuraLinkStatsWrite): Promise<void> {
    await this.db.insert(s.ouraBleLinkStats).values({
      userId,
      serviceStartedAt: stats.serviceStartedAt,
      serviceUptimeMs: stats.serviceUptimeMs,
      state: stats.state,
      connectCount: stats.connectCount,
      dropCount: stats.dropCount,
      totalConnectedMs: stats.totalConnectedMs,
      lastTimeToConnectMs: stats.lastTimeToConnectMs,
      consecutiveFailures: stats.consecutiveFailures,
    })
  }

  // TN-54. Deliberately unpruned for now: the whole table is a handful of rows per day and its
  // entire value is being able to look back over a window the owner did not know they would need.
  // If it ever grows, prune it like its ring sibling rather than by shortening what it records.
  async insertStrapStatus(userId: string, status: StrapStatusWrite): Promise<void> {
    await this.db.insert(s.strapStatus).values({
      userId,
      state: status.state,
      batteryPercent: status.batteryPercent,
      lastSampleAt: status.lastSampleAt,
      consecutiveFailures: status.consecutiveFailures,
      worn: status.worn,
    })
  }

  async getLatestStrapStatus(userId: string): Promise<StrapStatusRow | null> {
    const [r] = await this.db.select().from(s.strapStatus)
      .where(eq(s.strapStatus.userId, userId))
      .orderBy(desc(s.strapStatus.recordedAt))
      .limit(1)
    return r ? rowToStrapStatus(r) : null
  }

  async listStrapStatus(userId: string, since: Date, limit: number): Promise<StrapStatusRow[]> {
    const rows = await this.db.select().from(s.strapStatus)
      .where(and(eq(s.strapStatus.userId, userId), gte(s.strapStatus.recordedAt, since)))
      .orderBy(desc(s.strapStatus.recordedAt))
      .limit(limit)
    return rows.map(rowToStrapStatus)
  }

  async getOuraBatteryPolls(userId: string, from: Date, to: Date): Promise<Array<{ tsMs: number; percent: number; charging: boolean | null }>> {
    const rows = await this.db
      .select({ measuredAt: s.ouraBleBatteryPoll.measuredAt, percent: s.ouraBleBatteryPoll.percent, charging: s.ouraBleBatteryPoll.charging })
      .from(s.ouraBleBatteryPoll)
      .where(and(
        eq(s.ouraBleBatteryPoll.userId, userId),
        gte(s.ouraBleBatteryPoll.measuredAt, from),
        lte(s.ouraBleBatteryPoll.measuredAt, to),
        // Bluetooth polls only (#3069): Oura Cloud readings share the table and read through getRingBatteryReadings.
        sql`${s.ouraBleBatteryPoll.source} IS DISTINCT FROM ${oura.OURA_CLOUD_BATTERY_SOURCE}`,
      ))
      .orderBy(asc(s.ouraBleBatteryPoll.measuredAt))
    return rows.map(r => ({ tsMs: r.measuredAt.getTime(), percent: r.percent, charging: r.charging }))
  }

  async insertOuraRawSamples(userId: string, rows: OuraRawSampleInput[]): Promise<number> {
    if (rows.length === 0) return 0

    // Clock-anchor maintenance (migrations 115 + 161): the newest ring ds in this batch was
    // drained ~seconds ago, so (batchMaxDs ↔ now) is a fresh correspondence. It is recorded
    // as a new **observation** rather than mutating the previous one — the old forward-only
    // update meant a single row's lag dated all of history, and that lag grew with time
    // since the last sync (see lib/oura-ble/clock.ts).
    //
    // A batch whose max ds sits below the epoch's high-water mark USED to be treated as a ring clock
    // reset outright. Q-314: a history re-drain produces exactly the same shape, and reading it as a
    // reset re-timed the owner's entire sleep history twice. `classifyClockRegression` decides now —
    // a declared re-key opens an epoch, a counter that genuinely restarted opens one as a net, and a
    // replay of history the ring already sent does not.
    const batchMaxDs = Math.max(...rows.map(r => r.ringTimestampDs))
    // Three single-row reads, not the whole anchor table — this runs on every ingest batch and was
    // the hottest scan in the database (Q-143). Everything below needs exactly these facts.
    const [head, storedNewest, pendingRekey] = await Promise.all([
      this.getOuraClockEpochHead(userId),
      this.getNewestOuraClockAnchorByUtc(userId),
      this.getPendingRekeyDeclaration(userId),
    ])
    const epochNow = head?.epoch ?? null
    const epochMaxDs = head?.maxAnchorDs ?? -Infinity

    let epoch = epochNow ?? 0
    let shouldObserve = epochNow == null || batchMaxDs > epochMaxDs
    if (epochNow != null) {
      const verdict = classifyClockRegression(batchMaxDs, epochMaxDs, pendingRekey != null)
      if (verdict.action === 'open-epoch') {
        epoch = epochNow + 1
        shouldObserve = true
        console.warn(`[oura-ble] opening clock epoch ${epoch} (${verdict.reason}; batchMaxDs=${batchMaxDs}, epoch ${epochNow} max ${epochMaxDs})`)
      } else if (verdict.reason === 'redrain') {
        // Deliberately loud but harmless. This is the case that used to corrupt the history, and it
        // is also the ordinary consequence of a re-pair — so it must be visible without being an
        // error, and the batch still extends the current epoch as it should.
        console.warn(`[oura-ble] ds regression treated as a history re-drain, NOT a reset (batchMaxDs=${batchMaxDs} is ${(batchMaxDs / epochMaxDs * 100).toFixed(0)}% of epoch ${epochNow} max ${epochMaxDs}); staying in epoch ${epochNow}. If the ring really was re-keyed, declare it: POST /api/oura-ble/rekey`)
      }
    }
    // Consumed only once the anchor for the new epoch is actually written, below.
    const consumeRekey = pendingRekey != null && epoch !== (epochNow ?? 0) ? pendingRekey.id : null
    let newest = storedNewest
    if (shouldObserve) {
      const anchorUtc = new Date()
      await this.db.insert(s.ouraBleClockAnchors)
        .values({ userId, anchorDs: batchMaxDs, anchorUtc, epoch, observedSource: 'drain' })
      oura.dropOuraClockOffsets(userId)   // #3793 ①
      // Stamped `now`, so it is necessarily the newest by anchor_utc — same row the old
      // full-table reduce would have selected after pushing it.
      newest = { anchorDs: batchMaxDs, anchorUtcMs: anchorUtc.getTime() }
      // After the anchor, never before: a declaration marked consumed without an epoch to point at
      // would be silently lost, and the owner would have no way to tell it had not taken effect.
      if (consumeRekey != null) await this.consumeRekeyDeclaration(consumeRekey, epoch)
    }

    // Reads still run on the single-newest-anchor path; only the recording changes here, so
    // this batch is stamped exactly as it would have been before (measured_at is a derived
    // convenience column, re-derivable from body_hex + anchors at any time).
    // `newest` cannot be null here: no anchors means epochNow == null, which forces
    // shouldObserve and the insert above.
    const anchor = newest!
    const measuredAt = (ds: number) => new Date(measuredAtMs(ds, anchor.anchorDs, anchor.anchorUtcMs))

    // Lever 1 (ingestion culling): stop persisting the `decoded` JSONB — it roughly
    // doubles per-row cost and is fully re-derivable from the archival body_hex. The
    // rollup and the diagnostic readers now decode from body_hex in-memory (coalescing
    // with any historical `decoded` still on older rows). body_hex stays untouched.
    const inserted = await this.db
      .insert(s.ouraRawSamples)
      .values(rows.map(r => ({
        userId,
        ringTimestampDs: r.ringTimestampDs,
        tag: r.tag,
        eventName: r.eventName,
        bodyHex: r.bodyHex,
        decoded: null,
        measuredAt: measuredAt(r.ringTimestampDs),
        epoch,
      })))
      .onConflictDoNothing()
      .returning({ id: s.ouraRawSamples.id })
    // #3793 ⑥: the switch day reads the newest frame.
    if (inserted.length > 0) ouraCloudTokens.dropOuraCloudSwitchDay(userId)

    // **There is no `measured_at` backfill here any more, and the invariant above is why.**
    // RV-182 — an idempotent `UPDATE … WHERE measured_at IS NULL` ran on every ingest to date rows
    // stored before migration 115 added the column. Its comment called it a cheap no-op once caught
    // up. Measured against production on 2026-09-25 it was **4,932 calls, 90 s, 8.0% of all
    // database time, and 0 rows updated** — no index serves that predicate, so each call seq-scanned
    // the hot window to find the nothing it was always going to find. `measured_at` has had 0 nulls
    // in ~192,772 rows since the backfill caught up.
    //
    // Deleting it is safe because a NULL can no longer be written: this is the only insert path into
    // the table, `anchor` is non-null by the argument above, and `measuredAt()` therefore always
    // returns a Date. (The only other writer sets `decoded`, and migration 190 sets `epoch`.)
    // `oura-raw-sample-measured-at.test.ts` pins that — if a path ever does write a NULL, it fails
    // there rather than being quietly re-dated by a statement nobody knew was load-bearing.

    // Q-541 Task 6 — retire sealed buckets to the cold tier. Fire-and-forget after the response's
    // work is done, throttled per user, and bounded; see `claimAutoPackSlot`.
    if (claimAutoPackSlot(userId, Date.now())) void this.autoPackRawSamples(userId)

    return inserted.length
  }

  /**
   * The unattended half of the packer.
   *
   * Everything here is about the fact that nobody is watching. A refused bucket is the packer
   * declining to delete frames it could not prove were stored — the single most important signal
   * this pipeline produces — and until Task 6 it was returned to whoever pressed the button. With no
   * caller it has to go somewhere a session will read, which is `error_events`, per the start-of-
   * session rule: a fault that stops on its own otherwise vanishes at the 30-day prune unrecorded.
   *
   * Never throws. It is invoked with `void` from an ingest path that has already done its real work,
   * and a packing failure must not turn a successful frame ingest into a 500.
   */
  private async autoPackRawSamples(userId: string): Promise<void> {
    try {
      const res = await packOuraRawBuckets(this.db, userId, AUTOPACK_MAX_BUCKETS)
      if (res.packed > 0) {
        console.info(`[oura-autopack] packed ${res.packed} bucket(s), ${res.framesMoved} frames -> ${res.bytesWritten} bytes in ${res.ms}ms; ${res.remaining} left`)
      }
      for (const b of res.buckets) {
        if (!b.refused) continue
        const where = `epoch ${b.epoch} tag 0x${b.tag.toString(16)} bucket ${b.dsBucket} (${b.frames} frames)`
        console.error(`[oura-autopack] REFUSED ${where}: ${b.refused}`)
        await this.insertErrorEvent({
          userId,
          source: 'server',
          message: `[oura-autopack] refused to pack ${where}: ${b.refused}`,
          url: 'oura-autopack',
        }).catch(() => {})
      }
    } catch (err) {
      logError('[oura-autopack] run failed:', err)
    }
  }

  /**
   * Formerly: re-stamp `measured_at` and refresh `event_name` over every stored row.
   *
   * **Both columns are dead as of Q-541 Task 7, so this pass has nothing to correct.** Every reader
   * now derives the event name from `tag` and the wall-clock time from the clock anchors, and a
   * packed frame carries neither column at all — so re-stamping wrote values nothing reads.
   *
   * That it is now a no-op is not a tidy-up. **This loop caused the 2026-08-17 `disk_full`
   * outage**: `measured_at` was indexed, so writing back a changed value could never be a HOT
   * update and rewrote an entry in all four of the table's indexes. Production reached 1,324,792
   * updates against 740,966 rows with **19** HOT, and a single full re-stamp rewrote 681,005 rows
   * without adding one frame. Q-46's `IS DISTINCT FROM` guard bounded the damage but could not
   * remove it — the Q-71/Q-536 clock fixes changed every row's derived value, so every row was
   * genuinely distinct. Deriving at read time is what removes the operation, and with it the reason
   * the documented remedy for five failure modes (ops-doc I12, I14, I19, I20, I25) was a disk-fill
   * hazard.
   *
   * Kept as a no-op rather than deleted because `/api/oura-ble/samples/redecode` still exists and
   * still does the part that matters — re-aggregating from `body_hex`, which is untouched. The
   * counters are reported as 0 rather than removed so the admin readout keeps its shape; the route
   * now reports `restamped: 0` because there is nothing to re-stamp, not because it failed.
   */
  async redecodeOuraRawSamples(_userId: string): Promise<{ scanned: number; updated: number; restamped: number }> {
    return { scanned: 0, updated: 0, restamped: 0 }
  }

  /** D5 — own daytime-HRV: throttled per-user refit (fittedAt-gated, not an in-memory timer, so it
   *  survives process restarts and is correctly per-user). Pulls a 60-day lookback of decoded
   *  0x5d/0x46/0x69 raw samples + sleep windows, extracts night-time (hr,temp)→rmssd training
   *  tuples, fits the closed-form regression, and upserts. A no-op (not an error) when there isn't
   *  enough data yet — cold start returns null from `fitDaytimeHrvModel`, same contract as before. */
  private async maybeRefitDaytimeHrvModel(userId: string, timezone: string): Promise<void> {
    const REFIT_THROTTLE_MS = 24 * 60 * 60 * 1000
    // Was 60, which getOuraRawSamplesForTags silently clamped to 31 — so the sleep-window lookup
    // below spanned twice the range the samples could ever cover. Ask for what is actually served.
    const REFIT_LOOKBACK_DAYS = MAX_RAW_SAMPLE_WINDOW_DAYS
    const existing = await this.getDaytimeHrvModel(userId)
    if (existing && !shouldPrune(existing.fittedAt.getTime(), Date.now(), REFIT_THROTTLE_MS)) return

    // Throttle ATTEMPTS, not just successes. The check above keys off the stored model's fittedAt,
    // so with no model yet it does nothing and the refit runs on EVERY rollup — which was free
    // while the query returned zero rows, and is a ~43k-row read + decode (503 KB, measured against
    // production 2026-08-05) now that it returns data. Without this, a user with no model yet — or
    // one whose fit keeps failing — pays that on every ingest drain, forever.
    // Per-process (the adapter is a singleton); a replica restart re-arms it, which is fine for a
    // once-a-day pass.
    const lastAttempt = PostgresWorkoutRepository.lastHrvRefitAttemptMs.get(userId)
    if (lastAttempt != null && Date.now() - lastAttempt < REFIT_THROTTLE_MS) return
    PostgresWorkoutRepository.lastHrvRefitAttemptMs.set(userId, Date.now())

    const rows = await this.getOuraRawSamplesForTags(userId, [0x5d, 0x46, 0x69], REFIT_LOOKBACK_DAYS, 'daytime-hrv-refit')
    if (rows.length === 0) return // genuinely no ring data in the window — nothing to say
    const toIso = todayInTz(timezone)
    const fromIso = shiftDateStr(toIso, -REFIT_LOOKBACK_DAYS)
    // Measured windows only (#2338). A typed-in night reaches this list only when the ring recorded
    // no sleep for it, and labelling the ring's samples inside a remembered window as "nightly" is
    // the Q-519 hazard: awake hours in the training set (docs/reviews/2026-08-26-manual-bedtime-write-audit.md).
    const sleepSessions = (await this.listSleepSessions(userId, fromIso, toIso)).filter(r => !r.manualEntry)
    const samples = extractNightlyTrainingSamples(rows, sleepSessions)

    // Both bails below used to be a bare `return`, which is why this went unnoticed for the life of
    // the feature: the model was empty in production while the pipeline reported success every day.
    // Throwing routes the reason into the rollup's `stepErrors`, which the caller surfaces.
    // Deliberately NOT thrown for a genuine cold start (some samples, just not enough yet) — an
    // alert that fires during normal ramp-up is an alert nobody reads.
    if (samples.length === 0) {
      throw new Error(`no training samples from ${rows.length} raw rows over ${REFIT_LOOKBACK_DAYS}d `
        + `(${sleepSessions.length} sleep windows) — decode or sleep-window matching is failing, not cold start`)
    }
    const model = fitDaytimeHrvModel(samples)
    if (!model) {
      if (samples.length >= MIN_TRAINING_SAMPLES) {
        throw new Error(`fit returned null on ${samples.length} samples (>= ${MIN_TRAINING_SAMPLES}) — singular system`)
      }
      return // below the minimum: real cold start, stay quiet
    }
    await this.upsertDaytimeHrvModel(userId, model)
  }

  /** Roll decoded raw BLE samples up into the product tables the health screens
   *  read — sleep_sessions (bedtime windows + hypnogram + sleep HR/HRV) and
   *  body_metrics (HRV, RHR, SpO₂ per wake day). Reuses the same non-clobbering
   *  upserts as the Oura Cloud sync (one write function per domain). */
  async aggregateOuraRawSamples(userId: string, timezone: string, opts?: import('@/lib/oura-ble/rollup/run').RollupOptions): Promise<import('../repository').OuraRawAggregateResult> {
    ensureServerOuraConstants()
    return runOuraRollup(createPostgresRollupIO({
      db: this.db,
      userId,
      getOuraClockAnchor: id => this.getOuraClockAnchor(id),
      getOuraClockAnchors: id => this.getOuraClockAnchors(id),
      upsertBodyMetrics: (id, rows, source) => this.upsertBodyMetrics(id, rows, source),
      getBodyFatCalibration: id => this.getBodyFatCalibration(id),
      refitDaytimeHrvModel: (id, tz) => this.maybeRefitDaytimeHrvModel(id, tz),
      listSleepSessions: (id, from, to) => this.listSleepSessions(id, from, to),
      caller: opts?.fullHistory ? 'rollup:full-history' : 'rollup',
    }), nodeModelRuntime, timezone, opts)
  }

  /**
   * Issue 2236: add the daytime-stress buckets history never got, from what is stored. Add-only,
   * dry-run by default at every caller; see `lib/oura-ble/stress-backfill.ts` for the rules. Reads
   * the raw archive through the two-tier reader and never writes it.
   */
  async backfillDaytimeStressBuckets(userId: string, timezone: string, opts: { dryRun: boolean }): Promise<import('@/lib/oura-ble/stress-backfill').StressBackfillReport> {
    // Only the daytime-stress table is needed here; reading the others would fail this on a host
    // that lacks the steps tables for no reason of the backfill's.
    if (!hasDaytimeStressConstants()) setDaytimeStressConstants(getDaytimeStressConstants())
    return runStressBackfill({
      readClockAnchors: () => this.getOuraClockAnchors(userId),
      readRawFrames: q => readRawFrames(this.db, userId, { ...q, caller: 'stress-backfill' }),
      readDaytimeHrvModel: () => oura.getDaytimeHrvModel(this.db, userId),
      readDailySummaries: () => oura.getOuraDailySummary(this.db, userId, '0001-01-01', '9999-12-31'),
      readSleepWindows: async (from, to) => (await this.listSleepSessions(userId, from, to))
        .map(r => ({ sleepStart: r.sleepStart, sleepEnd: r.sleepEnd })),
      readStressBucketKeys: () => oura.listDaytimeStressBucketKeys(this.db, userId),
      addStressBuckets: rows => oura.addMissingDaytimeStressBuckets(this.db, userId, rows),
    }, timezone, opts)
  }

  async upsertStepLiveWindow(
    userId: string,
    window: { startDs: number; endDs: number; steps: number; source?: string },
  ): Promise<import('../repository').StepLiveWindow> {
    const [row] = await this.db.insert(s.stepLiveWindows).values({
      userId,
      startDs: window.startDs,
      endDs: window.endDs,
      steps: window.steps,
      source: window.source ?? 'live-accel',
    }).onConflictDoUpdate({
      target: [s.stepLiveWindows.userId, s.stepLiveWindows.startDs],
      set: { endDs: window.endDs, steps: window.steps, source: window.source ?? 'live-accel' },
      setWhere: eq(s.stepLiveWindows.userId, userId),
    }).returning()

    // Lever 3 retention: prune windows older than 30 days (by wall-clock created_at — start_ds is
    // ring-relative and resets). Throttled, fire-and-forget; never fails the write.
    const now = Date.now()
    if (shouldPrune(lastStepWindowPrune, now, STEP_WINDOW_PRUNE_THROTTLE_MS)) {
      lastStepWindowPrune = now
      this.db.execute(sql`DELETE FROM step_live_windows WHERE created_at < now() - interval '30 days'`).catch(err => logError('[prune] step_live_windows failed:', err))
    }

    return {
      id: row.id, userId: row.userId, startDs: Number(row.startDs), endDs: Number(row.endDs),
      steps: row.steps, source: row.source, createdAt: row.createdAt,
    }
  }

  async insertOuraAccelChunk(
    userId: string,
    chunk: { startedAt: Date; sampleRate: number; magnitudes: number[]; steps: number },
  ): Promise<{ inserted: boolean }> {
    const rows = await this.db.insert(s.ouraAccelChunks).values({
      userId,
      startedAt: chunk.startedAt,
      sampleRate: chunk.sampleRate,
      n: chunk.magnitudes.length,
      steps: chunk.steps,
      magnitudes: chunk.magnitudes,
    }).onConflictDoNothing({
      target: [s.ouraAccelChunks.userId, s.ouraAccelChunks.startedAt],
    }).returning({ id: s.ouraAccelChunks.id })
    // Raw retention is bounded at 7 days (recount/calibration window). No cron layer —
    // ingest-time housekeeping, user-scoped. Throttled + fire-and-forget: a transient delete
    // failure must not fail the accel POST that already stored its chunk (H-5c).
    const nowMs = Date.now()
    if (shouldPrune(lastAccelChunkPrune, nowMs, ACCEL_CHUNK_PRUNE_THROTTLE_MS)) {
      lastAccelChunkPrune = nowMs
      this.db.delete(s.ouraAccelChunks).where(and(
        eq(s.ouraAccelChunks.userId, userId),
        sql`${s.ouraAccelChunks.createdAt} < now() - interval '7 days'`,
      )).catch(err => logError('[oura-ble] accel-chunk prune failed:', err))
    }
    return { inserted: rows.length > 0 }
  }

  async getOuraRawSampleSummary(userId: string): Promise<OuraRawSampleSummary> {
    const where = eq(s.ouraRawSamples.userId, userId)

    // The aggregates below count BOTH tiers. A packed bucket is still the owner's history, so a
    // total that silently reported "the last 7 days" would read as data loss on the one screen that
    // exists to answer whether the ring is delivering.
    //
    // The hot side is anti-joined against the packed side on `(epoch, tag, ds_bucket)`, because the
    // packer writes a blob, verifies it, and only THEN deletes the hot rows — so a bucket is
    // legitimately in both tiers for the width of that window, and permanently if the packer is
    // interrupted between the two. Measured on the dev server before this anti-join existed: 80
    // frames read as 120. A packed bucket is therefore counted from its blob and never from the hot
    // rows it duplicates, which is exact because the packer's unit is a whole bucket.
    const notAlreadyPacked = sql`NOT EXISTS (
      SELECT 1 FROM ${s.ouraRawPacked} p
       WHERE p.user_id = ${s.ouraRawSamples.userId}
         AND p.epoch = ${s.ouraRawSamples.epoch}
         AND p.tag = ${s.ouraRawSamples.tag}
         AND p.ds_bucket = ${s.ouraRawSamples.ringTimestampDs} / ${DS_BUCKET_SPAN}
    )`

    const [[hotTotals], [packedTotals]] = await Promise.all([
      this.db
        .select({
          total: sql<number>`count(*) FILTER (WHERE ${notAlreadyPacked})::int`,
          newest: sql<Date | null>`max(${s.ouraRawSamples.recordedAt})`,
        })
        .from(s.ouraRawSamples)
        .where(where),
      this.db
        .select({ frames: sql<number>`coalesce(sum(${s.ouraRawPacked.frameCount}), 0)::int` })
        .from(s.ouraRawPacked)
        .where(eq(s.ouraRawPacked.userId, userId)),
    ])
    const totals = { total: (hotTotals?.total ?? 0) + (packedTotals?.frames ?? 0), newest: hotTotals?.newest ?? null }

    const [hotByTag, packedByTag] = await Promise.all([
      this.db
        .select({ tag: s.ouraRawSamples.tag, count: sql<number>`count(*)::int` })
        .from(s.ouraRawSamples)
        .where(and(where, notAlreadyPacked))
        .groupBy(s.ouraRawSamples.tag),
      this.db
        .select({ tag: s.ouraRawPacked.tag, count: sql<number>`coalesce(sum(${s.ouraRawPacked.frameCount}), 0)::int` })
        .from(s.ouraRawPacked)
        .where(eq(s.ouraRawPacked.userId, userId))
        .groupBy(s.ouraRawPacked.tag),
    ])
    // Grouped by tag alone and named from `eventName(tag)` rather than the stored column: a packed
    // frame has no stored name, and grouping on a column one tier lacks would split one tag into
    // two rows.
    const countsByTag = new Map<number, number>()
    for (const r of [...hotByTag, ...packedByTag]) countsByTag.set(r.tag, (countsByTag.get(r.tag) ?? 0) + r.count)
    const byName = [...countsByTag.entries()]
      .map(([tag, count]) => ({ tag, eventName: eventName(tag), count }))
      .sort((a, b) => b.count - a.count)

    // One newest decoded row per event type for the tester's field inspector.
    // DISTINCT ON (tag) keeps the highest ring clock per tag — cheap (~1 row/tag). Hot-tier only,
    // then a per-tag cold lookup for any tag that has gone quiet for longer than the hot window —
    // without which a dormant tag reads as having no data rather than as stale.
    const summaryAnchors = await this.getOuraClockAnchors(userId)
    const derivedMeasuredAt = (ds: number): Date | null => {
      const ms = resolveDsToMs(ds, summaryAnchors)
      return ms != null ? new Date(ms) : null
    }
    const hotLatest = (await this.db
      .selectDistinctOn([s.ouraRawSamples.tag], {
        tag: s.ouraRawSamples.tag,
        ds: s.ouraRawSamples.ringTimestampDs,
        decoded: s.ouraRawSamples.decoded,
        bodyHex: s.ouraRawSamples.bodyHex,
      })
      .from(s.ouraRawSamples)
      .where(where)
      .orderBy(s.ouraRawSamples.tag, desc(s.ouraRawSamples.ringTimestampDs)))
      // Both metadata columns are derived rather than read (Q-541 Task 7). `measured_at` was the
      // last projection of a column that is now dead, and a packed frame carries neither — leaving
      // one branch reading and the other deriving is how a field starts disagreeing with itself.
      .map(r => ({ tag: r.tag, eventName: eventName(r.tag), measuredAt: derivedMeasuredAt(Number(r.ds)), decoded: r.decoded, bodyHex: r.bodyHex }))
    const hotLatestTags = new Set(hotLatest.map(r => r.tag))
    const dormantTags = [...countsByTag.keys()].filter(t => !hotLatestTags.has(t))
    const coldLatest = dormantTags.length === 0 ? [] : (await Promise.all(
      dormantTags.map(async tag => {
        const [newest] = await readRecentRawFrames(this.db, userId, [tag], 1)
        return newest
          ? { tag, eventName: eventName(tag), measuredAt: derivedMeasuredAt(newest.ds), decoded: newest.decoded, bodyHex: newest.bodyHex }
          : null
      }),
    )).filter((r): r is NonNullable<typeof r> => r != null)
    const latestRows = [...hotLatest, ...coldLatest]

    // Latest decoded values are pulled from the most recent candidate rows and
    // extracted in JS (the decoded arrays live in JSONB; a summary is low-volume).
    const lastArrayValue = (rows: { decoded: unknown }[], key: string): number | null => {
      for (const r of rows) {
        const arr = (r.decoded as Record<string, unknown> | null)?.[key]
        if (Array.isArray(arr) && arr.length > 0) {
          const v = arr[arr.length - 1]
          if (typeof v === 'number') return v
        }
      }
      return null
    }
    // Rows ordered newest-first by the ring's own clock; enough per metric to
    // estimate cadence. Includes ring_timestamp_ds so we can anchor to wall-clock.
    // Coalesce decoded ?? decode-from-hex (Lever 1: decoded no longer persisted).
    const recent = async (tags: number[]) => {
      const rows = await readRecentRawFrames(this.db, userId, tags, 200)
      return rows.map(r => ({ ds: r.ds, decoded: r.decoded ?? (r.bodyHex ? decodeEventBody(r.tag, hexToBytes(r.bodyHex)) : null) }))
    }

    // Clock anchor: the newest event by ring clock, and when we ingested it.
    // The newest drained event is measured ~seconds before ingest, so its
    // recorded_at anchors every older event's ring_timestamp_ds to real time.
    const anchorQuery = this.db
      .select({ ds: s.ouraRawSamples.ringTimestampDs, recordedAt: s.ouraRawSamples.recordedAt })
      .from(s.ouraRawSamples)
      .where(where)
      .orderBy(desc(s.ouraRawSamples.ringTimestampDs))
      .limit(1)

    // Both tiers, min-of-mins in JS rather than one query: the oldest frame is by definition the one
    // most likely to have been packed, so a hot-only MIN would report the history as starting 7 days
    // ago — and a join-shaped version returns no row at all once the hot tier is empty.
    const spanQuery = Promise.all([
      this.db
        .select({ minDs: sql<number | null>`min(${s.ouraRawSamples.ringTimestampDs})::bigint` })
        .from(s.ouraRawSamples)
        .where(where),
      this.db
        .select({ minDs: sql<number | null>`min(${s.ouraRawPacked.minDs})::bigint` })
        .from(s.ouraRawPacked)
        .where(eq(s.ouraRawPacked.userId, userId)),
    ]).then(([[hot], [packed]]) => {
      const candidates = [hot?.minDs, packed?.minDs]
        .map(v => (v == null ? null : Number(v)))
        .filter((v): v is number => v != null)
      return { minDs: candidates.length > 0 ? Math.min(...candidates) : null }
    })

    const [hrRows, tempRows, hrvRows, spo2Rows, spo2RPiRows, [anchor], span] = await Promise.all([
      recent([0x80, 0x60, 0x5d]),
      recent([0x46, 0x69, 0x75]),
      recent([0x5d]),
      recent([0x6f]),
      recent([0x8b]),
      anchorQuery,
      spanQuery,
    ])

    // Anchor conversion: ring_timestamp_ds → wall-clock ISO string.
    const anchorDs = anchor ? Number(anchor.ds) : null
    const anchorUtcMs = anchor?.recordedAt ? new Date(anchor.recordedAt).getTime() : null
    const measuredAt = (ds: number | null): string | null =>
      ds != null && anchorDs != null && anchorUtcMs != null
        ? new Date(measuredAtMs(ds, anchorDs, anchorUtcMs)).toISOString()
        : null

    const timing = (rows: { ds: number }[]): OuraRawSampleSummary['hrTiming'] => ({
      latestAt: rows.length > 0 ? measuredAt(Number(rows[0].ds)) : null,
      cadenceSec: cadenceSecFromDs(rows.map(r => Number(r.ds))),
      count: rows.length,
    })

    const latestSpo2Pct = lastArrayValue(spo2Rows, 'spo2_percent')
    // No firmware % on the Ring 5 — estimate from the newest R/PI sample.
    const latestDerivedSpo2 = latestSpo2Pct == null ? spo2PctFromR(lastArrayValue(spo2RPiRows, 'r') ?? NaN) : null

    return {
      totalEvents: totals?.total ?? 0,
      byEventName: byName.map(b => ({ tag: b.tag, eventName: b.eventName, count: b.count })),
      latestHrBpm: lastArrayValue(hrRows, 'hr_bpm'),
      latestTempC: lastArrayValue(tempRows, 'temps_c'),
      latestHrvRmssd: lastArrayValue(hrvRows, 'rmssd_ms'),
      latestSpo2: latestSpo2Pct != null
        ? { pct: latestSpo2Pct, calibrated: true }
        : latestDerivedSpo2 != null
          ? { pct: Math.round(latestDerivedSpo2), calibrated: false }
          : null,
      latestByTag: latestRows.map((r): OuraRawSampleLatest => ({
        tag: r.tag,
        eventName: r.eventName,
        measuredAt: r.measuredAt ? new Date(r.measuredAt).toISOString() : null,
        decoded: (r.decoded as Record<string, unknown> | null) ?? (r.bodyHex ? decodeEventBody(r.tag, hexToBytes(r.bodyHex)) : null),
        bodyHex: r.bodyHex,
      })),
      newestRecordedAt: totals?.newest ? new Date(totals.newest).toISOString() : null,
      clockAnchorDs: anchorDs,
      clockAnchorUtc: anchorUtcMs != null ? new Date(anchorUtcMs).toISOString() : null,
      oldestMeasuredAt: measuredAt(span?.minDs != null ? Number(span.minDs) : null),
      newestMeasuredAt: measuredAt(anchorDs),
      hrTiming: timing(hrRows),
      tempTiming: timing(tempRows),
    }
  }

  async getOuraRawSamplesByTags(userId: string, tags: number[], limit: number): Promise<OuraRawSampleRow[]> {
    if (tags.length === 0) return []
    const [rows, anchors] = await Promise.all([
      readRecentRawFrames(this.db, userId, tags, Math.min(Math.max(limit, 1), 1000)),
      this.getOuraClockAnchors(userId),
    ])
    // `event_name` and `measured_at` are columns on a hot row and derivations for a packed one, so
    // both are derived here for every row rather than read where available — a field that comes
    // from two places drifts, and `event_name` already had to be repaired once by a full-table
    // refresh for exactly that reason.
    return rows.map((r): OuraRawSampleRow => {
      const ms = resolveDsToMs(r.ds, anchors)
      return {
        ringTimestampDs: Number(r.ds),
        tag: r.tag,
        eventName: eventName(r.tag),
        measuredAt: ms != null ? new Date(ms).toISOString() : null,
        decoded: r.decoded ?? (r.bodyHex ? decodeEventBody(r.tag, hexToBytes(r.bodyHex)) : null),
        bodyHex: r.bodyHex,
      }
    })
  }

  /**
   * Raw samples for a tag set, decoded.
   *
   * This used to filter on `decoded IS NOT NULL` and hand back the stored column. **That column has
   * never been written**: 0 of 812,816 production rows across all 30 tags carry a value, because
   * `body_hex` is the archival source of truth and every other consumer decodes it on the fly (see
   * `step-counter-pipeline.ts`). So the filter matched nothing and this function returned an empty
   * array for every caller, forever — which is why the daytime-HRV model never fitted and why
   * `/api/oura-ble/device-metrics` answered `{"days": []}` on a device that had been ingesting all
   * day.
   *
   * Decodes from `body_hex` now, preferring the stored column if it is ever populated.
   */
  async readOuraRawFrames(userId: string, q: import('./slices/oura-raw-frames').RawFrameQuery) {
    return readRawFrames(this.db, userId, { caller: 'read-oura-raw-frames', ...q })
  }

  async getOuraRawSamplesForTags(userId: string, tags: number[], days: number, caller = 'raw-samples-for-tags'): Promise<OuraRawSampleRow[]> {
    if (tags.length === 0) return []
    const windowDays = Math.min(Math.max(Math.floor(days), 1), MAX_RAW_SAMPLE_WINDOW_DAYS)

    // Q-541 Task 7 / Q-534: the window is converted to a RING ds range and the read is ds-keyed,
    // rather than filtering on the stored `measured_at` column.
    //
    // Three things that buys, in order of how much they matter:
    //   1. It removes the last read of `idx_oura_raw_samples_user_measured` — 136 MB, and the reason
    //      a `measured_at` re-stamp rewrote 681,005 rows with zero HOT updates and filled the disk.
    //   2. It reads BOTH tiers. A packed frame has no `measured_at` column at all, so a filter on
    //      one would have silently returned only the hot window.
    //   3. `measured_at` is a stored derivation and goes stale whenever the clock model changes —
    //      which it did, twice (Q-71, Q-536). Deriving it per read cannot go stale.
    const anchors = await this.getOuraClockAnchors(userId)
    if (anchors.length === 0) return []
    const startDs = resolveMsToDs(Date.now() - windowDays * 86_400_000, anchors)
    if (startDs == null) return []

    const rows = await readRawFrames(this.db, userId, { tags, startDs: Math.floor(startDs), caller })
    return rows.map((r): OuraRawSampleRow => ({
      ringTimestampDs: Number(r.ds),
      tag: r.tag,
      eventName: eventName(r.tag),
      measuredAt: (() => {
        const ms = resolveDsToMs(r.ds, anchors)
        return ms != null ? new Date(ms).toISOString() : null
      })(),
      // Infallible by contract: decodeEventBody returns null on an unknown or malformed body rather
      // than throwing, and consumers already treat a null decode as "skip this row".
      decoded: r.decoded ?? (r.bodyHex ? decodeEventBody(r.tag, hexToBytes(r.bodyHex)) : null),
      bodyHex: r.bodyHex,
    }))
  }

  /** Owner-only by its one caller (`DELETE /api/admin/feedback/[id]` requires the admin and the owner session,
   *  #3951): feedback belongs to the people who sent it and this inbox is the owner's, so the id alone is the
   *  intended key and no user id is passed. A missing row answers as done, so a retried delete is not a failure.
   *  Do not call it from a user-facing route (#4621). */
  async deleteFeedback(id: string): Promise<void> {
    await this.db.delete(s.feedbackSubmissions).where(eq(s.feedbackSubmissions.id, id))
  }

  async countFeedback(): Promise<number> {
    const rows = await this.db.select({ id: s.feedbackSubmissions.id }).from(s.feedbackSubmissions)
    return rows.length
  }

  async listInjuries(userId: string): Promise<Injury[]> {
    const rows = await this.db.select().from(s.injuries)
      .where(and(eq(s.injuries.userId, userId), isNull(s.injuries.deletedAt)))
      .orderBy(asc(s.injuries.startedDate))
    return rows.map(r => this.rowToInjury(r))
  }

  async createInjury(userId: string, data: Omit<Injury, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<Injury> {
    const { id, ...rest } = data
    const [r] = await this.db.insert(s.injuries).values({
      ...(id ? { id } : {}),
      userId,
      muscleName: rest.muscleName,
      notes: rest.notes ?? null,
      severity: rest.severity,
      startedDate: rest.startedDate,
      resolvedDate: rest.resolvedDate ?? null,
    }).onConflictDoUpdate({
      target: s.injuries.id,
      set: {
        muscleName:   rest.muscleName,
        notes:        rest.notes ?? null,
        severity:     rest.severity,
        startedDate:  rest.startedDate,
        resolvedDate: rest.resolvedDate ?? null,
        updatedAt:    new Date(),
      },
      setWhere: eq(s.injuries.userId, userId),
    }).returning()
    // #4426: the conflict update is skipped when the id belongs to another account, and nothing comes back.
    if (!r) throw new NotFoundError('Injury')
    return this.rowToInjury(r)
  }

  /**
   * #4426: logging an injury by hand, with the Coach's rule for an area that already has an active injury.
   * Under the same per-user, per-area lock the Coach's create takes, the active injury of this area (by the
   * one area key, the most recently updated) is looked up. None: a new row is inserted. One: it is updated
   * rather than stacked, writing the severity and, when the person gave a note, the note; its area, start
   * date and id are kept. A repeat that changes nothing writes nothing and returns the row as it is.
   */
  async logActiveInjury(
    userId: string,
    data: { muscleName: string; severity: Injury['severity']; notes?: string | null; startedDate: string },
  ): Promise<{ injury: Injury; created: boolean }> {
    const { injuryAreaKeySql, lockInjuryAreaKey } = await import('@/lib/coach/domains/injury')
    const muscleName = normalizeInjuryArea(data.muscleName)
    // A note that was not given (undefined, null, empty or whitespace-only) is not a note: it leaves a stored one alone.
    const note = typeof data.notes === 'string' && data.notes.trim() !== '' ? data.notes.trim() : undefined
    return this.db.transaction(async tx => {
      const t = tx as unknown as import('@/lib/coach/domains/types').Db
      await lockInjuryAreaKey(t, userId, injuryAreaKeySql(muscleName))
      const [existing] = await tx.select().from(s.injuries)
        .where(and(
          eq(s.injuries.userId, userId),
          sql`${injuryAreaKeySql(s.injuries.muscleName)} = ${injuryAreaKeySql(muscleName)}`,
          isNull(s.injuries.resolvedDate),
          isNull(s.injuries.deletedAt),
        ))
        .orderBy(desc(s.injuries.updatedAt), desc(s.injuries.id))
        .limit(1)
      if (!existing) {
        const [r] = await tx.insert(s.injuries).values({
          userId, muscleName, severity: data.severity, notes: note ?? null,
          startedDate: data.startedDate, resolvedDate: null,
        }).returning()
        return { injury: this.rowToInjury(r), created: true }
      }
      const set: Record<string, unknown> = {}
      if (existing.severity !== data.severity) set.severity = data.severity
      if (note !== undefined && note !== (existing.notes ?? null)) set.notes = note
      if (Object.keys(set).length === 0) return { injury: this.rowToInjury(existing), created: false }
      const [r] = await tx.update(s.injuries).set({ ...set, updatedAt: new Date() })
        .where(and(eq(s.injuries.id, existing.id), eq(s.injuries.userId, userId)))
        .returning()
      if (!r) throw new Error('injury update wrote no row')
      return { injury: this.rowToInjury(r), created: false }
    })
  }

  async updateInjury(id: string, userId: string, data: Partial<Omit<Injury, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>): Promise<Injury> {
    // Truly partial: only fields present in the patch are written — a
    // resolvedDate-only PATCH must not null-clobber notes (and updated_at must
    // bump, or getSyncDelta never carries the edit to other devices).
    const set: Record<string, unknown> = { updatedAt: new Date() }
    if (data.muscleName !== undefined) set.muscleName = data.muscleName
    if (data.notes !== undefined) set.notes = data.notes
    if (data.severity !== undefined) set.severity = data.severity
    if (data.startedDate !== undefined) set.startedDate = data.startedDate
    if (data.resolvedDate !== undefined) set.resolvedDate = data.resolvedDate
    const [r] = await this.db.update(s.injuries)
      .set(set)
      .where(and(eq(s.injuries.id, id), eq(s.injuries.userId, userId)))
      .returning()
    if (!r) throw new NotFoundError('Injury')
    return this.rowToInjury(r)
  }

  /**
   * #4453: the PATCH route's update. Same writes as `updateInjury`, plus the rule that no write leaves two active
   * injuries for one area: under the area lock(s), a change that moves an active injury to another area, or
   * reopens a recovered one, is refused when another active injury already holds that area. Nothing is written
   * then, and the answer names the injury in the way. A rename that keeps the area key (case or spacing only) is
   * allowed. Not used by the sync push, which keeps the phone's row (#4426).
   */
  async updateInjuryOneActivePerArea(
    id: string,
    userId: string,
    data: Partial<Omit<Injury, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<{ ok: true; injury: Injury } | { ok: false; conflictingId: string; conflictingArea: string }> {
    const { injuryAreaKeySql, lockInjuryArea, otherActiveInjury } = await import('@/lib/coach/domains/injury')
    return this.db.transaction(async tx => {
      const t = tx as unknown as import('@/lib/coach/domains/types').Db
      const { row } = await lockInjuryArea(t, userId, id, data.muscleName)
      if (!row) throw new NotFoundError('Injury')
      const nextResolved = data.resolvedDate !== undefined ? data.resolvedDate : row.resolvedDate
      if (nextResolved == null) {
        const nextArea = data.muscleName ?? row.muscleName
        const moved = data.muscleName !== undefined && (await t.execute(
          sql`SELECT ${injuryAreaKeySql(nextArea)} <> ${injuryAreaKeySql(row.muscleName)} AS moved`,
        )).rows[0]?.moved === true
        if (row.resolvedDate != null || moved) {
          const other = await otherActiveInjury(t, userId, nextArea, id)
          if (other) return { ok: false as const, conflictingId: other.id, conflictingArea: other.muscleName }
        }
      }
      const set: Record<string, unknown> = { updatedAt: new Date() }
      if (data.muscleName !== undefined) set.muscleName = data.muscleName
      if (data.notes !== undefined) set.notes = data.notes
      if (data.severity !== undefined) set.severity = data.severity
      if (data.startedDate !== undefined) set.startedDate = data.startedDate
      if (data.resolvedDate !== undefined) set.resolvedDate = data.resolvedDate
      const [r] = await tx.update(s.injuries).set(set)
        .where(and(eq(s.injuries.id, id), eq(s.injuries.userId, userId))).returning()
      if (!r) throw new NotFoundError('Injury')
      return { ok: true as const, injury: this.rowToInjury(r) }
    })
  }

  // RV-45. See deleteSupplement — reports the match, does not change it.
  async deleteInjury(id: string, userId: string): Promise<boolean> {
    const rows = await this.db.update(s.injuries)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(s.injuries.id, id), eq(s.injuries.userId, userId)))
      .returning({ id: s.injuries.id })
    return rows.length > 0
  }

  async injuryOwnedByAnotherAccount(id: string, userId: string): Promise<boolean> {
    const rows = await this.db.select({ id: s.injuries.id }).from(s.injuries)
      .where(and(eq(s.injuries.id, id), ne(s.injuries.userId, userId))).limit(1)
    return rows.length > 0
  }

  async listSupplements(userId: string, date: string): Promise<SupplementWithStatus[]> {
    const rows = await this.db.select().from(s.supplements)
      .where(and(eq(s.supplements.userId, userId), isNull(s.supplements.deletedAt)))
      .orderBy(asc(s.supplements.sortOrder), asc(s.supplements.createdAt))
    const logs = await this.db.select({
      supplementId: s.supplementLogs.supplementId,
      amount: s.supplementLogs.amount, unit: s.supplementLogs.unit, doseText: s.supplementLogs.doseText,
      source: s.supplementLogs.source,
    })
      .from(s.supplementLogs)
      .where(and(
        eq(s.supplementLogs.userId, userId),
        eq(s.supplementLogs.logDate, date),
        isNull(s.supplementLogs.deletedAt),
      ))
    // BF-3: the LOG's dose, never the definition's. A screen reading the definition shows what you
    // would take now; a log has to show what you actually took, and the difference is the whole
    // point of stamping it.
    //
    // BF-69: there can now be SEVERAL live contributions on one day, so `loggedDose` cannot be
    // "the row" any more. `loggedAmount` is the day's exposure — the SUM, derived on read rather
    // than stored, per the Stored Counters rule. `loggedDose` keeps its meaning for the single
    // manual contribution the supplements page ticks, which is what that screen shows and unticks.
    //
    // LB-57: the derivation itself is shared with the device, which never reaches this code — the
    // nutrition page's local-first branch returns early, so it derived the same three rules a second
    // time. `summariseSupplementDay` is now the only implementation; its doc comment carries what
    // each rule is load-bearing for.
    const day = summariseSupplementDay(logs)
    return rows.map(r => {
      const d = day.get(r.id)
      return {
        ...this.rowToSupplement(r),
        loggedToday: d?.loggedToday === true,
        loggedDose: d?.loggedDose ?? null,
        loggedAmount: d?.loggedAmount ?? null,
      }
    })
  }

  async createSupplement(userId: string, data: Omit<Supplement, 'id' | 'userId' | 'createdAt'> & { id?: string }): Promise<Supplement> {
    const { id, ...rest } = data
    // Optional client id: an offline-created supplement keeps its local UUID so the
    // outbox replay is idempotent — a re-push updates in place instead of duplicating.
    const [r] = await this.db.insert(s.supplements)
      .values({ ...(id ? { id } : {}), userId, ...rest })
      .onConflictDoUpdate({
        target: s.supplements.id,
        set: { ...rest, updatedAt: new Date() },
        // #5255: a deleted supplement takes no write, so the answer below can say so.
        setWhere: and(eq(s.supplements.userId, userId), isNull(s.supplements.deletedAt)),
      })
      .returning()
    if (!r && id) {
      const [own] = await this.db.select({ deletedAt: s.supplements.deletedAt }).from(s.supplements)
        .where(and(eq(s.supplements.id, id), eq(s.supplements.userId, userId))).limit(1)
      if (own?.deletedAt) throw new SupplementDeletedError()
    }
    return this.rowToSupplement(r)
  }

  async updateSupplement(id: string, userId: string, data: Partial<Omit<Supplement, 'id' | 'userId' | 'createdAt'>>): Promise<Supplement> {
    // Allowlisted column by column, not `.set(data)`: the `Omit<>` is compile-time only, so a raw
    // body reaching `.set()` can write `userId`/`deletedAt`/`createdAt` — safe until now only
    // because the single caller happens to use `.strict()`, i.e. safety living one route away
    // (Q-134). `updateInjury` is the reference shape.
    //
    // `updatedAt` is set explicitly rather than left to the `trg_set_updated_at` BEFORE UPDATE
    // trigger migration 078 installs on this table. The trigger already covers it — Q-124(c)'s
    // claim that a web edit never reached getSyncDelta was wrong, verified against a live PATCH —
    // but a sync-critical column should not depend on a trigger no code here references.
    const set: Record<string, unknown> = { updatedAt: new Date() }
    if (data.name !== undefined) set.name = data.name
    if (data.dose !== undefined) set.dose = data.dose
    if (data.defaultAmount !== undefined) set.defaultAmount = data.defaultAmount
    if (data.unit !== undefined) set.unit = data.unit
    if (data.startedOn !== undefined) set.startedOn = data.startedOn
    if (data.stoppedOn !== undefined) set.stoppedOn = data.stoppedOn
    if (data.dosePrompt !== undefined) set.dosePrompt = data.dosePrompt
    if (data.reminderEnabled !== undefined) set.reminderEnabled = data.reminderEnabled
    if (data.reminderTime !== undefined) set.reminderTime = data.reminderTime
    if (data.sortOrder !== undefined) set.sortOrder = data.sortOrder
    if (data.active !== undefined) set.active = data.active
    const [r] = await this.db.update(s.supplements)
      .set(set)
      .where(and(eq(s.supplements.id, id), eq(s.supplements.userId, userId), isNull(s.supplements.deletedAt)))
      .returning()
    if (!r) {
      // #5255: deleted since this was read. Another account's id and an unknown one answer as before.
      const [own] = await this.db.select({ deletedAt: s.supplements.deletedAt }).from(s.supplements)
        .where(and(eq(s.supplements.id, id), eq(s.supplements.userId, userId))).limit(1)
      if (own?.deletedAt) throw new SupplementDeletedError()
      throw new NotFoundError('Supplement')
    }
    return this.rowToSupplement(r)
  }

  // RV-45: returns whether a row actually matched, so the route can answer 404 instead of
  // confirming a delete that removed nothing. The predicate is unchanged — this reports on the
  // match, it does not alter which rows match.
  async deleteSupplement(id: string, userId: string): Promise<boolean> {
    // Sets both active=false (the pre-existing local-read hide signal — kept for
    // clients not yet reading deletedAt) and deletedAt (the real tombstone, so the
    // delete finally reaches getSyncDelta/other devices — a hard DELETE here never
    // did, since the row simply vanished before the next sync could see it).
    const rows = await this.db.update(s.supplements)
      .set({ active: false, deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(s.supplements.id, id), eq(s.supplements.userId, userId)))
      .returning({ id: s.supplements.id })
    return rows.length > 0
  }

  /**
   * @param dose what was actually taken. **Omit it and the definition's CURRENT dose is stamped**,
   *   which is right for the web route (the log and the stamp are the same instant) and for a
   *   device that has not been updated to send one. A caller that logged earlier — an offline
   *   mutation drained later — must pass what it recorded then, or the dose it was taken at is lost
   *   in exactly the window BF-3 is about. `lib/local-store/sync-engine.ts` fills it from the local
   *   row for that reason.
   */
  async logSupplement(
    supplementId: string, userId: string, date: string,
    dose?: Partial<SupplementDose>,
  ): Promise<void> {
    const [owns] = await this.db.select({
      id: s.supplements.id, dose: s.supplements.dose,
      defaultAmount: s.supplements.defaultAmount, unit: s.supplements.unit,
    }).from(s.supplements)
      .where(and(eq(s.supplements.id, supplementId), eq(s.supplements.userId, userId)))
      .limit(1)
    if (!owns) throw new NotFoundError('Supplement')

    // BF-3 — freeze the dose on the log. `dose_text` is the half that matters today: every existing
    // supplement carries only free text, so this is what makes a titration survive a dose change
    // without the owner first re-entering anything as a number.
    // OR-102a — the reconstitution is frozen alongside the dose, and for the same reason one layer
    // up. `amount`/`unit` keep the milligrams honest across a titration; these keep a historical
    // dose in SYRINGE UNITS honest across a re-mix. Mix the next vial at a different water volume
    // and the same milligrams become a different number of units, so a past "15 units" would
    // silently start reading wrong with nothing in the row to show it changed.
    //
    // Taken from the CURRENT vial at log time — the newest un-deleted one, which is the same
    // sticky default the log screen offers. A supplement with no vial stamps nulls, and
    // `frozenReconstitution()` then reports "cannot be expressed in units" rather than reaching
    // for whatever vial is current later, which is the rewrite this exists to prevent.
    // LA-97 — a caller that supplies the reconstitution WINS, and the read below is skipped
    // entirely. Without this the sync push had no way to say "this dose was mixed from that vial":
    // it could only send the dose, and the current vial was re-read here at PUSH time, silently
    // replacing an offline tick's frozen numbers with whatever mix happened to be current when the
    // device next reached the network. #1073 widened that window further by making `openedOn` a
    // user-entered mix date, so "the newest vial" can now change without a new vial being entered.
    //
    // All-or-nothing on the triple, mirroring `upsertSupplementLog`'s identical guard and
    // `frozenReconstitution()`'s "all three or none" rule — a partial triple cannot be rendered, so
    // there is no reading under which two of the caller's numbers should be mixed with one of the
    // definition's.
    const callerVial = dose?.vialStrengthMg != null || dose?.vialWaterMl != null || dose?.vialUnitsPerMl != null
      ? { strengthMg: dose.vialStrengthMg ?? null, waterMl: dose.vialWaterMl ?? null, unitsPerMl: dose.vialUnitsPerMl ?? null }
      : null
    const [currentVial] = callerVial ? [undefined] : await this.db.select({
      strengthMg: s.supplementVials.strengthMg,
      waterMl: s.supplementVials.waterMl,
      unitsPerMl: s.supplementVials.syringeUnitsPerMl,
    }).from(s.supplementVials)
      .where(and(
        eq(s.supplementVials.supplementId, supplementId),
        eq(s.supplementVials.userId, userId),
        isNull(s.supplementVials.deletedAt),
      ))
      .orderBy(desc(s.supplementVials.openedOn), desc(s.supplementVials.createdAt))
      .limit(1)
    const vial = callerVial ?? currentVial

    // OR-104 / LA-90 — the whole merge of the caller's dose against the definition is
    // `resolveLoggedDose`, shared with the offline store so the two write paths cannot drift. It
    // used to be three expressions here and a different rule (all-or-nothing) over there; see that
    // function for what diverged and why per-field is the half that was kept.
    // BF-185 — "did the caller state a time?" is now asked once and reused by the conflict clause
    // below, because the two arms need different answers: an explicit time wins everywhere, an
    // absent one means `now` on an INSERT and the row's existing stamp on a RE-TICK.
    const explicitTakenAt = dose?.takenAt != null ? new Date(dose.takenAt) : null

    const stamped = {
      ...resolveLoggedDose(dose, { defaultAmount: owns.defaultAmount, unit: owns.unit, dose: owns.dose }),
      // An explicit `takenAt` wins; otherwise the moment of the tick, which is what the owner
      // means by ticking it now. Never back-filled onto rows that predate the column.
      //
      // LA-97 — this branch was already correct and still produced push-time timestamps, because
      // nothing ever SUPPLIED a `takenAt`: the payload did not carry one and the local mapper did
      // not read one back. A correct fallback behind a caller that never calls is indistinguishable
      // from no fallback at all, which is why the fix is in the three steps before this line.
      takenAt: explicitTakenAt ?? new Date(),
      vialStrengthMg: vial?.strengthMg ?? null,
      vialWaterMl: vial?.waterMl ?? null,
      vialUnitsPerMl: vial?.unitsPerMl ?? null,
    }

    // BF-69 — this writes the MANUAL contribution, and only that one.
    //
    // The conflict target is the partial unique index over `source = 'manual'` (migration 254),
    // not the old whole-day unique constraint. Two consequences, both deliberate: a meal
    // contribution on the same day is untouched and keeps adding, and a re-tick still revives the
    // soft-deleted manual row rather than duplicating it — a double-tap or a replayed outbox
    // mutation re-stamps instead of recording the dose twice.
    //
    // BF-185 — re-logging NO LONGER re-stamps `taken_at`, reversing the decision this comment used
    // to record. The old reasoning was that the row is one act of taking it, so a dose corrected
    // between the untick and the re-tick makes the second value the true one. That holds for the
    // DOSE, which still re-stamps and should. It does not hold for the TIME, because the two things
    // a re-tick can mean are indistinguishable from the toggle: "I mis-tapped" and "I took it just
    // now" produce the same two taps, and the old rule silently assumed the second. Measured on the
    // owner's Retatrutide row 2026-09-20, an untick and re-tick moved `taken_at` 10:46:33 → 11:21:13
    // — 35 minutes — on an injection that happened once, with nothing on screen saying so.
    //
    // A caller that STATES a time still wins, which is what leaves room for an editable control to
    // express "I dosed at a different time" deliberately (the Lane B half, still owed). The
    // COALESCE keeps a row that predates the column fillable rather than pinning it NULL forever.
    //
    // This half alone does not fix the owner's case. The device sends an explicit `takenAt` read
    // back from its local row, so a local store that re-stamps would push the re-stamped value and
    // win here — `lib/local-store/sqlite-backend.ts` carries the mirror of this fix, and it is the
    // load-bearing one on the APK.
    await this.db.insert(s.supplementLogs)
      .values({ supplementId, userId, logDate: date, source: 'manual', ...stamped })
      .onConflictDoUpdate({
        target: [s.supplementLogs.supplementId, s.supplementLogs.logDate],
        targetWhere: eq(s.supplementLogs.source, 'manual'),
        set: {
          deletedAt: null, updatedAt: new Date(), ...stamped,
          takenAt: explicitTakenAt ?? sql`COALESCE(${s.supplementLogs.takenAt}, excluded.taken_at)`,
        },
        setWhere: eq(s.supplementLogs.userId, userId),
      })
  }

  // ── Supplement vials (OR-102a) ─────────────────────────────────────────────
  //
  // Concentration is never stored, only `strengthMg` and `waterMl`. Every read below is ordered
  // `openedOn DESC, createdAt DESC` — the tie-break is load-bearing, because two vials opened on
  // the same day are otherwise ordered arbitrarily and the sticky default would flip between page
  // loads.

  /** Every vial for one supplement, newest first. */
  async listSupplementVials(userId: string, supplementId: string): Promise<SupplementVial[]> {
    const rows = await this.db.select().from(s.supplementVials)
      .where(and(
        eq(s.supplementVials.userId, userId),
        eq(s.supplementVials.supplementId, supplementId),
        isNull(s.supplementVials.deletedAt),
      ))
      .orderBy(desc(s.supplementVials.openedOn), desc(s.supplementVials.createdAt))
    return rows.map(r => this.rowToSupplementVial(r))
  }

  /** The sticky default: the newest un-deleted vial, or null when none has been recorded. */
  async currentSupplementVial(userId: string, supplementId: string): Promise<SupplementVial | null> {
    const [row] = await this.db.select().from(s.supplementVials)
      .where(and(
        eq(s.supplementVials.userId, userId),
        eq(s.supplementVials.supplementId, supplementId),
        isNull(s.supplementVials.deletedAt),
      ))
      .orderBy(desc(s.supplementVials.openedOn), desc(s.supplementVials.createdAt))
      .limit(1)
    return row ? this.rowToSupplementVial(row) : null
  }

  async createSupplementVial(
    userId: string,
    data: Omit<SupplementVial, 'id' | 'userId' | 'createdAt'>,
  ): Promise<SupplementVial> {
    // Ownership of the parent is checked rather than assumed: `supplementId` arrives from the
    // client, and the table has its own `user_id`, so an unchecked insert would file a vial under
    // this user against someone else's substance (ownership rule (c)).
    const [owns] = await this.db.select({ id: s.supplements.id }).from(s.supplements)
      .where(and(eq(s.supplements.id, data.supplementId), eq(s.supplements.userId, userId)))
      .limit(1)
    if (!owns) throw new NotFoundError('Supplement')

    // RV-55 — the id is the database's to choose. It was previously accepted from the request and
    // inserted unguarded, which made a duplicate UUID a 500 rather than a refusal.
    const [row] = await this.db.insert(s.supplementVials).values({
      userId,
      supplementId: data.supplementId,
      strengthMg: data.strengthMg,
      waterMl: data.waterMl,
      syringeUnitsPerMl: data.syringeUnitsPerMl,
      openedOn: data.openedOn,
    }).returning()
    return this.rowToSupplementVial(row)
  }

  async updateSupplementVial(
    id: string, userId: string,
    patch: Partial<Omit<SupplementVial, 'id' | 'userId' | 'supplementId' | 'createdAt'>>,
  ): Promise<SupplementVial> {
    // Whitelisted field by field, never spread from the request body: `userId` and `deletedAt` are
    // settable column keys and the TypeScript Omit is compile-time only (write-path rule (b)).
    const set: Record<string, unknown> = { updatedAt: new Date() }
    if (patch.strengthMg !== undefined) set.strengthMg = patch.strengthMg
    if (patch.waterMl !== undefined) set.waterMl = patch.waterMl
    if (patch.syringeUnitsPerMl !== undefined) set.syringeUnitsPerMl = patch.syringeUnitsPerMl
    if (patch.openedOn !== undefined) set.openedOn = patch.openedOn

    const [row] = await this.db.update(s.supplementVials).set(set)
      .where(and(
        eq(s.supplementVials.id, id),
        eq(s.supplementVials.userId, userId),
        isNull(s.supplementVials.deletedAt),
      ))
      .returning()
    if (!row) throw new NotFoundError('Vial')
    return this.rowToSupplementVial(row)
  }

  /**
   * RV-45 — reports the match rather than changing it.
   *
   * Soft delete, and editing a vial does NOT touch logs already stamped from it: the whole point of
   * the freeze is that a past dose keeps meaning what it meant.
   */
  async deleteSupplementVial(id: string, userId: string): Promise<boolean> {
    const rows = await this.db.update(s.supplementVials)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(
        eq(s.supplementVials.id, id),
        eq(s.supplementVials.userId, userId),
        isNull(s.supplementVials.deletedAt),
      ))
      .returning({ id: s.supplementVials.id })
    return rows.length > 0
  }

  private rowToSupplementVial(r: typeof s.supplementVials.$inferSelect): SupplementVial {
    return {
      id: r.id,
      userId: r.userId,
      supplementId: r.supplementId,
      strengthMg: r.strengthMg,
      waterMl: r.waterMl,
      syringeUnitsPerMl: r.syringeUnitsPerMl,
      openedOn: r.openedOn,
      createdAt: r.createdAt.toISOString(),
    }
  }

  /**
   * BF-69 — removes the MANUAL contribution only.
   *
   * Under the old whole-day unique constraint this soft-deleted "the row for that day" with no
   * notion of who wrote it, so unticking on the supplements page would have wiped a dose that a
   * meal had contributed, and deleting a meal would have wiped a hand-logged dose. That is the
   * silent data loss the contribution rows exist to prevent, and it is the assertion to look for
   * first when reviewing this: a meal's contribution must still be there afterwards.
   */
  // RV-45. See deleteSupplement — reports the match, does not change it.
  async listDoseEvents(userId: string, from: string, to: string) {
    const rows = await this.db
      .select({ name: s.supplements.name, date: s.supplementLogs.logDate, amount: s.supplementLogs.amount, unit: s.supplementLogs.unit })
      .from(s.supplementLogs)
      .innerJoin(s.supplements, eq(s.supplements.id, s.supplementLogs.supplementId))
      .where(and(
        eq(s.supplementLogs.userId, userId),
        gte(s.supplementLogs.logDate, from),
        lte(s.supplementLogs.logDate, to),
        isNull(s.supplementLogs.deletedAt),
        isNotNull(s.supplementLogs.amount),
        isNotNull(s.supplementLogs.vialStrengthMg),
      ))
      .orderBy(asc(s.supplementLogs.logDate))
    return rows.map(r => ({ supplementName: r.name, date: r.date, amount: Number(r.amount), unit: r.unit }))
  }

  /**
   * #2185 — the candidates for Home's dose rows: live MANUAL ticks in [from, to] that carry the
   * time they were taken and an amount. The route keeps the milligram-dosed ones
   * (`isMilligramDosed`, the rule the syringe control and the phone's own overlay use), so the
   * phone and the server agree on which ticks are doses.
   */
  async listTimedDoses(userId: string, from: string, to: string) {
    const rows = await this.db
      .select({
        supplementId: s.supplementLogs.supplementId, date: s.supplementLogs.logDate,
        amount: s.supplementLogs.amount, unit: s.supplementLogs.unit, takenAt: s.supplementLogs.takenAt,
      })
      .from(s.supplementLogs)
      .innerJoin(s.supplements, eq(s.supplements.id, s.supplementLogs.supplementId))
      .where(and(
        eq(s.supplementLogs.userId, userId),
        eq(s.supplementLogs.source, 'manual'),
        gte(s.supplementLogs.logDate, from),
        lte(s.supplementLogs.logDate, to),
        isNull(s.supplementLogs.deletedAt),
        isNull(s.supplements.deletedAt),
        isNotNull(s.supplementLogs.takenAt),
        isNotNull(s.supplementLogs.amount),
      ))
      .orderBy(asc(s.supplementLogs.takenAt))
    return rows.map(r => ({
      supplementId: r.supplementId, date: r.date, amount: Number(r.amount), unit: r.unit,
      takenAt: r.takenAt!.toISOString(),
    }))
  }

  /**
   * #2184 — every live dose log of EVERY supplement in [from, to], plus the definitions that were
   * stopped in that span, for the maintenance recommendation's dose-change caveat. Unlike
   * `listDoseEvents` this is not vial-only and keeps null amounts: creatine through a meal and a
   * vitamin logged as "2 capsules" are doses too. Both `manual` and `meal` contributions count.
   */
  async listDoseHistory(userId: string, from: string, to: string) {
    const [logRows, courseRows] = await Promise.all([
      this.db
        .select({
          supplementId: s.supplementLogs.supplementId, name: s.supplements.name, date: s.supplementLogs.logDate,
          amount: s.supplementLogs.amount, unit: s.supplementLogs.unit, doseText: s.supplementLogs.doseText,
          // Issue 2152: the moment the dose was taken, for the reta heart-response card. NULL for
          // doses logged before the column existed (the first Retatrutide row); never back-filled.
          takenAt: s.supplementLogs.takenAt,
        })
        .from(s.supplementLogs)
        .innerJoin(s.supplements, eq(s.supplements.id, s.supplementLogs.supplementId))
        .where(and(
          eq(s.supplementLogs.userId, userId),
          gte(s.supplementLogs.logDate, from),
          lte(s.supplementLogs.logDate, to),
          isNull(s.supplementLogs.deletedAt),
          isNull(s.supplements.deletedAt),
        ))
        .orderBy(asc(s.supplementLogs.logDate)),
      this.db
        .select({ supplementId: s.supplements.id, name: s.supplements.name, stoppedOn: s.supplements.stoppedOn })
        .from(s.supplements)
        .where(and(
          eq(s.supplements.userId, userId),
          isNull(s.supplements.deletedAt),
          gte(s.supplements.stoppedOn, from),
          lte(s.supplements.stoppedOn, to),
        )),
    ])
    return {
      logs: logRows.map(r => ({
        supplementId: r.supplementId, supplementName: r.name, date: r.date,
        amount: r.amount == null ? null : Number(r.amount), unit: r.unit, doseText: r.doseText,
        takenAt: r.takenAt ? r.takenAt.toISOString() : null,
      })),
      courses: courseRows.map(r => ({ supplementId: r.supplementId, supplementName: r.name, stoppedOn: r.stoppedOn })),
    }
  }

  async unlogSupplement(supplementId: string, userId: string, date: string): Promise<boolean> {
    const rows = await this.db.update(s.supplementLogs)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(
        eq(s.supplementLogs.supplementId, supplementId),
        eq(s.supplementLogs.userId, userId),
        eq(s.supplementLogs.logDate, date),
        eq(s.supplementLogs.source, 'manual'),
      ))
      .returning({ id: s.supplementLogs.id })
    return rows.length > 0
  }

  // ── AI Periodization (delegated to slices/periodization.ts) ─────────────────
  async getSessionPeriodization(userId: string, programSessionId: string) { return period.getSessionPeriodization(this.db, userId, programSessionId) }
  async ensureSessionPeriodization(userId: string, programSessionId: string, mode?: { read?: boolean }) { return period.ensureSessionPeriodization(this.db, userId, programSessionId, mode) }
  async setBaselineComplete(userId: string, programSessionId: string, baseline1rm: Record<string, Baseline1rmEntry>, mode?: { read?: boolean }) { return period.setBaselineComplete(this.db, userId, programSessionId, baseline1rm, mode) }
  async getSessionExercise1rms(userId: string, workoutSessionId: string) { return period.getSessionExercise1rms(this.db, userId, workoutSessionId) }
  async recordBaselineAnchors(userId: string, programSessionId: string, anchors: Record<string, Baseline1rmEntry>, complete: boolean, keepStored?: boolean) { return period.recordBaselineAnchors(this.db, userId, programSessionId, anchors, complete, keepStored) }
  async revertAutoAdoptedBaseline(userId: string, programSessionId: string) { return period.revertAutoAdoptedBaseline(this.db, userId, programSessionId) }
  async advancePhase(userId: string, programSessionId: string, newPhase: PeriodizationPhase) { return period.advancePhase(this.db, userId, programSessionId, newPhase) }
  async exitDeload(userId: string, programSessionId: string, newPhase: PeriodizationPhase, deloadStartedAt: Date) { return period.exitDeload(this.db, userId, programSessionId, newPhase, deloadStartedAt) }
  async advanceProgramPhase(userId: string, programSessionId: string, newPhase: PeriodizationPhase, expected?: { phase: PeriodizationPhase; phaseStartedAt: Date; finishMarker?: string | null }) { return period.advanceProgramPhase(this.db, userId, programSessionId, newPhase, expected) }
  async setProgramPhase(userId: string, programId: string, phase: PeriodizationPhase, startedAt: Date, pendingTransition: PendingTransition | null, opts?: import('@trainingai/shared/ai-periodization/program-phase').ProgramMoveOptions) { return period.setProgramPhase(this.db, userId, programId, phase, startedAt, pendingTransition, opts) }
  async setProgramPendingTransition(userId: string, programId: string, decide: import('@trainingai/shared/ai-periodization/program-phase').DecidePending, mode?: { read?: boolean }) { return period.setProgramPendingTransition(this.db, userId, programId, decide, mode) }
  async realignProgramPhase(userId: string, programId: string, decide: import('@trainingai/shared/ai-periodization/program-phase').DecideTarget, mode?: { read?: boolean }) { return period.realignProgramPhase(this.db, userId, programId, decide, mode) }
  async listProgramCompletions(userId: string, programId: string, since: Date) { return period.listProgramCompletions(this.db, userId, programId, since) }
  async listModelPhaseAnswers(userId: string, programSessionIds: string[], since: Date) { return period.listModelPhaseAnswers(this.db, userId, programSessionIds, since) }
  async recordPrescriptionShadow(userId: string, programSessionId: string, shadow: import('@trainingai/shared/ai-periodization/prescription-shadow').PrescriptionShadow): Promise<void> {
    await this.db.insert(s.prescriptionShadow).values({
      userId, programSessionId,
      modelPhase: shadow.modelPhase, modelPhaseAction: shadow.modelPhaseAction,
      finalPhase: shadow.finalPhase, finalPhaseAction: shadow.finalPhaseAction,
      rows: shadow.rows,
    })
  }

  async storePrescription(userId: string, programSessionId: string, prescription: AiPrescription, expiresAt: Date, status?: PrescriptionStatus, generatedFor?: import('@trainingai/shared/types/ai-periodization').PrescriptionGeneratedFor, mode?: { read?: boolean }) { return period.storePrescription(this.db, userId, programSessionId, prescription, expiresAt, status, generatedFor, mode) }
  async storePrescriptionForCurrentPreferences(userId: string, programSessionId: string, prescription: AiPrescription, expiresAt: Date, status: PrescriptionStatus, generatedFor: import('@trainingai/shared/types/ai-periodization').PrescriptionGeneratedFor | undefined, guard: Parameters<typeof period.storePrescriptionForCurrentPreferences>[7]) { return period.storePrescriptionForCurrentPreferences(this.db, userId, programSessionId, prescription, expiresAt, status, generatedFor, guard) }
  async getSessionStructureStamp(userId: string, programSessionId: string) { return period.getSessionStructureStamp(this.db, userId, programSessionId) }
  // One repeatable-read snapshot: both reads see the database as of the first (#3927).
  async getActiveProgramWithStructureStamp(userId: string, programSessionId: string) {
    return this.db.transaction(async tx => {
      const db = tx as unknown as typeof this.db
      const program = await prog.getActiveProgram(db, userId)
      const structure = await period.getSessionStructureStamp(db, userId, programSessionId)
      // #4113: read here, before anything the plan is built from, so a finish after it is a finish the plan was made without.
      const finishMarker = await period.getSessionFinishMarker(db, userId, programSessionId)
      return { program, structure, finishMarker }
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  }
  async clearProgramPrescriptions(userId: string, programId: string) { return period.clearProgramPrescriptions(this.db, userId, programId) }
  async updatePrescriptionStatus(userId: string, programSessionId: string, status: PrescriptionStatus) { return period.updatePrescriptionStatus(this.db, userId, programSessionId, status) }
  async voidSessionPrescription(userId: string, programSessionId: string, mode?: { read?: boolean }) { return period.voidSessionPrescription(this.db, userId, programSessionId, mode) }
  async listUnfinishedLoggedSessions(userId: string, lastSetSince: Date) { return period.listUnfinishedLoggedSessions(this.db, userId, lastSetSince) }
  async adoptPendingPrescription(userId: string, programSessionId: string, generatedAt: Date, status: PrescriptionStatus, expiresAt: Date) { return period.adoptPendingPrescription(this.db, userId, programSessionId, generatedAt, status, expiresAt) }
  async updatePrescriptionExercisesCache(userId: string, programSessionId: string, prescription: AiPrescription) { return period.updatePrescriptionExercisesCache(this.db, userId, programSessionId, prescription) }
  async replacePrescriptionIfUnchanged(userId: string, programSessionId: string, before: AiPrescription, after: AiPrescription) { return period.replacePrescriptionIfUnchanged(this.db, userId, programSessionId, before, after) }
  async storePendingTransition(userId: string, programSessionId: string, transition: PendingTransition | null) { return period.storePendingTransition(this.db, userId, programSessionId, transition) }
  async incrementSessionsInPhase(userId: string, programSessionId: string, workoutSessionId: string) { return period.incrementSessionsInPhase(this.db, userId, programSessionId, workoutSessionId) }
  async setLastSessionRanPrescription(userId: string, programSessionId: string, ranPrescription: boolean, startedAt?: Date) { return period.setLastSessionRanPrescription(this.db, userId, programSessionId, ranPrescription, startedAt) }
  async listSessionPeriodizationForProgram(userId: string, programId: string) { return period.listSessionPeriodizationForProgram(this.db, userId, programId) }
  async reconcileSessionsInPhase(userId: string, programId: string) { return period.reconcileSessionsInPhase(this.db, userId, programId) }
  async reconcileUserStats(userId: string) { return userStatsSlice.reconcileUserStats(this.db, userId) }
  async listVolumeTargets(userId: string, programId: string) { return period.listVolumeTargets(this.db, userId, programId) }
  async replaceVolumeTargets(userId: string, programId: string, targets: { muscleGroup: string; targetSetsPerWeek: number }[]) { return period.replaceVolumeTargets(this.db, userId, programId, targets) }
  async getWorkoutSessionProgramSessionId(userId: string, workoutSessionId: string) { return period.getWorkoutSessionProgramSessionId(this.db, userId, workoutSessionId) }
  async wasProgramSessionTrainedSince(userId: string, programSessionId: string, since: Date) { return period.wasProgramSessionTrainedSince(this.db, userId, programSessionId, since) }
  async getRecentSessionsOfType(userId: string, programSessionId: string, limit: number) { return period.getRecentSessionsOfType(this.db, userId, programSessionId, limit) }
  async getLastCompletedWorkoutBySession(userId: string, programSessionIds: string[]) { return period.getLastCompletedWorkoutBySession(this.db, userId, programSessionIds) }
  async getSetLogsForSessions(workoutSessionIds: string[]) { return period.getSetLogsForSessions(this.db, workoutSessionIds) }
  async getLatestExerciseEfforts(userId: string, workoutSessionIds: string[], exerciseNames: string[]) { return period.getLatestExerciseEfforts(this.db, userId, workoutSessionIds, exerciseNames) }
  async getSessionReadLogs(userId: string, from: Date, to: Date) { return getSessionReadLogs(this.db, userId, from, to) }
  async listCheckinHeldLifts(userId: string, weekStart: string, exerciseNames: string[]) { return listCheckinHeldLifts(this.db, userId, weekStart, exerciseNames) }
  async getCheckinSessionBudgetMin(userId: string, weekStart: string) { return getCheckinSessionBudgetMin(this.db, userId, weekStart) }
  async listExercisePreferences(userId: string, exerciseNames: string[], opts?: { checkinWeekStart?: string }) {
    const cleared: ClearedOneShot[] = []
    const stale: ClearedOneShot[] = []
    const out = await listExercisePreferences(this.db, userId, exerciseNames, cleared, stale, opts?.checkinWeekStart)
    // A one-shot the row no longer holds can still be stamped on stored plans (#4007): one just expired
    // (cleared above), or one used up whose restate failed (`stale`, found by the same select). Take it
    // out. At most MAX_RESTATES_PER_READ per read keeps this off the request path; the rest wait for the
    // next read. Nothing here can change or fail the read's result.
    try {
      const seen = new Set<string>()
      const work = [...cleared, ...stale].filter(c => {
        const key = `${c.exerciseName}\u0000${Math.round(c.setAtMs)}`
        return seen.has(key) ? false : (seen.add(key), true)
      }).slice(0, MAX_RESTATES_PER_READ)
      // #4098 review: a read's restate waits for a plan row at most `readLockWait`; the first miss ends the loop
      // (a held row means the rest would wait too) and the next read restates what is left.
      for (const c of work) await this.restateSpentOneShot(userId, c.exerciseName, new Date(c.setAtMs), { read: true })
    } catch (err) {
      if (!isBusyError(err)) logError('[lift-preference] restating stored plans with a spent one-shot failed:', err)
    }
    return out
  }

  /** Restate the stored plans that still carry a spent one-shot (#4007). Never throws: the log or read
   *  that spent the step must not fail on it. It runs on no transaction of its own, so no path holds one
   *  pooled connection while another is awaited: each read and each guarded plan update is a short
   *  statement on the pool, and a plan changed since it was read is left alone by its own guard. */
  private async restateSpentOneShot(userId: string, exerciseName: string, spentAt: Date, mode: { read?: boolean } = {}) {
    try {
      const { restateSpentOneShot } = await import('@/lib/coach/domains/lift-preference')
      await restateSpentOneShot(this.db, this, userId, exerciseName, spentAt, mode)
    } catch (err) {
      if (mode.read && isBusyError(err)) throw err
      logError('[lift-preference] restating stored plans after a spent one-shot failed:', err)
    }
  }
  // The consume is one conditional UPDATE, atomic on its own, but it is a writer of the lift's
  // preference row, so it takes the per-user lift lock first, in a transaction of its own that holds
  // nothing else (docs/lift-write-lock-order.md). Without it, a generation's store could re-read the
  // preference (one-off still there), the consume then clear it and scan the stored plans before the
  // store committed, and the plan would be stored carrying the spent step (#4007). A miss past
  // `lockWait` throws 55P03 with nothing written; the log's caller leaves the one-off for the next log.
  // The restate runs after the commit and the lock's release, on its own connections; if that fails,
  // the next preferences read retries it (#4007).
  async consumeLiftOneShot(userId: string, exerciseName: string, servedSetAt: Date) {
    const took = await this.db.transaction(async tx => {
      await lockLiftWrites(tx as never, userId)
      return consumeLiftOneShot(tx as never, userId, exerciseName, servedSetAt)
    })
    if (took) await this.restateSpentOneShot(userId, exerciseName, servedSetAt)
    return took
  }
  async getSetTimingRows(userId: string, exerciseNames: string[], opts?: { sinceDays?: number }) { return period.getSetTimingRows(this.db, userId, exerciseNames, opts) }
  async getExercise1rmHistory(userId: string, exerciseNames: string[], tz: string, windowDays?: number, opts?: { forPlan?: boolean }) { return period.getExercise1rmHistory(this.db, userId, exerciseNames, tz, windowDays, opts) }
  async getWeeklySetsByMuscleGroup(userId: string, programId: string, weekStart: string, weekEnd: string, tz: string) { return period.getWeeklySetsByMuscleGroup(this.db, userId, programId, weekStart, weekEnd, tz) }
  async getSetsByMuscleInWindow(userId: string, from: string, to: string, tz: string) { return period.getSetsByMuscleInWindow(this.db, userId, from, to, tz) }
  async getFinishedSetsByMusclePeriod(userId: string, from: string, to: string, tz: string, group: 'week' | 'month') { return period.getFinishedSetsByMusclePeriod(this.db, userId, from, to, tz, group) }
  async getMuscleTonnageByWeek(userId: string, from: string, to: string, tz: string) { return period.getMuscleTonnageByWeek(this.db, userId, from, to, tz) }

  // ── Oura Ring (delegated to slices/oura.ts) ───────────────────────────────
  async upsertOuraDaily(userId: string, rows: import('../repository').OuraDailyRow[], source: HealthSource) { return oura.upsertOuraDaily(this.db, userId, rows, source) }
  async getOuraDaily(userId: string, startDate: string, endDate: string) { return oura.getOuraDaily(this.db, userId, startDate, endDate) }
  async getDerivedScoresForDay(userId: string, day: string) { return oura.getDerivedScoresForDay(this.db, userId, day) }
  async getLatestOuraCloudVitals(userId: string) { return oura.getLatestOuraCloudVitals(this.db, userId) }
  async getLatestOuraBleMeasuredAt(userId: string) { return oura.getLatestOuraBleMeasuredAt(this.db, userId) }
  async hasOuraBleSamples(userId: string) { return oura.hasOuraBleSamples(this.db, userId) }
  async getRecentSourceFacts(userId: string, since: Date) { return oura.getRecentSourceFacts(this.db, userId, since) }
  async declareOuraRekey(userId: string, note: string | null) { return oura.declareOuraRekey(this.db, userId, note) }
  async getPendingRekeyDeclaration(userId: string) { return oura.getPendingRekeyDeclaration(this.db, userId) }
  async consumeRekeyDeclaration(id: number, epoch: number) { return oura.consumeRekeyDeclaration(this.db, id, epoch) }
  async cancelPendingRekeyDeclaration(userId: string) { return oura.cancelPendingRekeyDeclaration(this.db, userId) }
  async startRedecodeJob(userId: string, opts: Record<string, unknown>) { return oura.startRedecodeJob(this.db, userId, opts) }
  async getRedecodeJob(userId: string, id: number) { return oura.getRedecodeJob(this.db, userId, id) }
  async getLatestRedecodeJob(userId: string) { return oura.getLatestRedecodeJob(this.db, userId) }
  async finishRedecodeJob(id: number, result: Record<string, unknown> | null, error: string | null) { return oura.finishRedecodeJob(this.db, id, result, error) }
  async reapStaleRedecodeJobs(userId: string) { return oura.reapStaleRedecodeJobs(this.db, userId) }
  async startAgentAction(input: agentActions.StartAgentActionInput) { return agentActions.startAgentAction(this.db, input) }
  async finishAgentAction(id: string, result: agentActions.FinishAgentActionInput) { return agentActions.finishAgentAction(this.db, id, result) }
  async getAgentAction(id: string) { return agentActions.getAgentAction(this.db, id) }
  async listAgentActions(filter?: agentActions.ListAgentActionsFilter) { return agentActions.listAgentActions(this.db, filter) }
  async listOuraSessions(userId: string, startDay: string, endDay: string) { return oura.listOuraSessions(this.db, userId, startDay, endDay) }
  // Colmi R09, learning mode (PS-8). Reads/writes only the colmi_* tables.
  async insertColmiReadings(userId: string, rows: import('./slices/colmi').ColmiReadingInput[]) { return colmi.insertColmiReadings(this.db, userId, rows) }
  async insertColmiRawFrames(userId: string, rows: import('./slices/colmi').ColmiRawFrameInput[]) { return colmi.insertColmiRawFrames(this.db, userId, rows) }
  async insertColmiSleepSegments(userId: string, rows: import('./slices/colmi').ColmiSleepSegmentInput[]) { return colmi.insertColmiSleepSegments(this.db, userId, rows) }
  async getColmiReadings(userId: string, kinds: import('./slices/colmi').ColmiReadingKind[], from: Date, to: Date) { return colmi.getColmiReadings(this.db, userId, kinds, from, to) }
  async getColmiSleepSegments(userId: string, fromDate: string, toDate: string) { return colmi.getColmiSleepSegments(this.db, userId, fromDate, toDate) }
  async getColmiLatestReadingAt(userId: string) { return colmi.getColmiLatestReadingAt(this.db, userId) }

  async upsertBodyBatteryDaily(userId: string, row: import('../repository').BodyBatteryDailyRow, asOf?: Date) { return bodyBattery.upsertBodyBatteryDaily(this.db, userId, row, asOf) }
  async markBodyBatterySettled(userId: string, date: string, asOf: Date) { return bodyBattery.markBodyBatterySettled(this.db, userId, date, asOf) }
  async listBodyBatteryDaysToSettle(userId: string, tz: string, from: string, before: string, recheckBefore: Date) { return bodyBattery.listBodyBatteryDaysToSettle(this.db, userId, tz, from, before, recheckBefore) }
  async getBodyBatteryHistory(userId: string, startDate: string, endDate: string) { return bodyBattery.getBodyBatteryHistory(this.db, userId, startDate, endDate) }
  async releaseBodyBatteryAnchor(userId: string, date: string) { return bodyBattery.releaseBodyBatteryAnchor(this.db, userId, date) }
  async upsertOuraSleep(userId: string, sessions: import('../repository').OuraSleepUpsertRow[], source: HealthSource) { return oura.upsertOuraSleep(this.db, userId, sessions, source) }
  async upsertOuraCloudSleep(userId: string, sessions: import('../repository').OuraSleepUpsertRow[]) { return oura.upsertOuraCloudSleep(this.db, userId, sessions) }
  async tombstoneOuraCloudSleep(userId: string, ouraIds: string[], opts?: { keepPeriodType?: boolean }) { return oura.tombstoneOuraCloudSleep(this.db, userId, ouraIds, opts) }
  /**
   * #3080. A day's HRV and resting heart rate in `body_metrics` stand for its main Oura period
   * (`getOuraMainSleepPeriods`, never a nap), set after every Oura sleep write for the days it touched. They used
   * to be set from whichever `long_sleep` document a batch held, so the last webhook won, a night Oura
   * typed `sleep` wrote none, and a delete, a retype or a revision to null left the old value standing.
   * A value goes in through the normal merge (`oura_cloud`, so the ring and manual still outrank it
   * where they hold the field); a missing one clears only a value Oura Cloud owns.
   *
   * #3075, stage 1: the night's HRV is OURS, the median of the period's stored 5-minute HRV series
   * (the ring-era definition), not Oura's per-night average. Oura's average stays on
   * `sleep_sessions.average_hrv_ms` beside it. A period with no usable series keeps Oura's average
   * rather than losing the night. Resting HR is still Oura's (a later stage).
   *
   * #3374: the series median is also stored on the main period's row (`overnight_hrv_ms`), which the
   * Sleep Score reads. No usable series leaves it empty, and the score falls back to the average there.
   *
   * #3376: the series-or-average choice is the generic `chooseNightHrv`, and the row is marked with the
   * method it took (`stampNightHrvMethod`), so a normal can tell the two rulers apart.
   */
  // #3374: the person's `oura-sleep-write` lock is held whenever a re-score target is given
  // (`withNightRescore`), which every production caller gives.
  async fillOvernightHrv(userId: string) {
    let tz: string
    try {
      tz = (await this.getUserById(userId))?.timezone ?? DEFAULT_TZ
      await fillMissingOvernightHrv(this.db, userId, tz)
    } catch (err) {
      logError('[oura] could not fill the past nights\' overnight HRV; this sync stores none:', err)
      return false
    }
    try {
      await this.scoreOvernightHrvOwedDays(userId, tz)
    } catch (err) {
      logError('[oura] could not score the days a failed overnight HRV fill left owed:', err)
    }
    return true
  }
  /** #3374: scores again the days a failed fill left on the source's average. They stay owed until it works. */
  private async scoreOvernightHrvOwedDays(userId: string, tz: string) {
    const days = await oura.getOvernightHrvOwedDays(this.db, userId)
    if (days.length === 0) return
    let switchDayLost = false
    const sessions = await this.listSleepSessions(userId, shiftDateStr(days[0], -SLEEP_SCORE_HISTORY_DAYS), days[days.length - 1],
      { onSwitchDayUnread: () => { switchDayLost = true } })
    if (switchDayLost) return
    for (const day of days) {
      const scored = scoreNightForDate(sessions, day, tz)
      await this.upsertOuraDailyDerived(userId, day, {
        ...(scored ? { sleepScore: scored.score, sleepContributors: scored.contributors } : {}),
        modelVersions: { ...(scored ? { sleep: scored.modelVersion } : {}), [oura.SLEEP_HRV_OWED_KEY]: 'restored' },
      })
    }
  }
  async syncOuraMainSleepBodyMetrics(userId: string, touched: { days: string[]; ouraIds: string[] }, opts: { overnightHrv?: boolean } = {}) {
    const dates = [...new Set([...touched.days, ...await oura.getOuraCloudSleepDatesForIds(this.db, userId, touched.ouraIds)])].sort()
    if (dates.length === 0) return { written: 0, cleared: 0 }
    const tz = (await this.getUserById(userId))?.timezone ?? DEFAULT_TZ
    const main = new Map((await oura.getOuraMainSleepPeriods(this.db, userId, dates, tz)).map(m => [m.date, m]))
    const values: { date: string; hrvMs?: number; restingHeartRate?: number }[] = []
    const methods: { date: string; method: NightHrvMethod }[] = []
    let cleared = 0
    const today = todayInTz(tz)
    for (const date of dates) {
      const m = main.get(date)
      const hrv = chooseNightHrv(m?.overnightHrvMs, m?.averageHrvMs)
      const hrvMs = hrv?.hrvMs ?? null
      if (hrv) methods.push({ date, method: hrv.method })
      // #3374: on the night's own row only the series figure; the source's average is already beside it.
      // After a failed fill (`overnightHrv: false`) nothing new is stored, and a night left without its
      // figure may be owed a score once a fill restores it, inside the night re-score's window only.
      const emptied = await oura.setOvernightHrv(this.db, userId, date, m ?? null, opts.overnightHrv === false)
      if (opts.overnightHrv === false && m?.overnightHrvMs != null && date >= shiftDateStr(today, -RESCORE_WINDOW_DAYS) && date <= today) {
        await oura.markOvernightHrvOwed(this.db, userId, date, m.sleepSessionId, emptied > 0)
      }
      const restingHeartRate = m?.lowestHeartRate ?? null
      if (hrvMs != null || restingHeartRate != null) {
        values.push({ date, ...(hrvMs != null ? { hrvMs } : {}), ...(restingHeartRate != null ? { restingHeartRate } : {}) })
      }
      if (hrvMs == null && await oura.clearOuraCloudBodyField(this.db, userId, date, 'hrv_ms')) cleared++
      if (restingHeartRate == null && await oura.clearOuraCloudBodyField(this.db, userId, date, 'resting_heart_rate')) cleared++
    }
    await this.upsertBodyMetrics(userId, values, 'oura_cloud')
    for (const { date, method } of methods) await stampNightHrvMethod(this.db, userId, date, 'oura_cloud', method)
    return { written: values.length, cleared }
  }
  async listDeletedOuraCloudSleepDates(userId: string, from: string, to: string, tz: string) { return oura.listDeletedOuraCloudSleepDates(this.db, userId, from, to, tz) }
  async withOuraSleepWriteLock<T>(userId: string, run: () => Promise<T>) { return withUserLock(getPool(), `oura-sleep-write:${userId}`, run, { label: 'oura sleep write' }) }
  async upsertOuraWorkouts(userId: string, rows: oura.OuraWorkoutUpsertRow[]) { return oura.upsertOuraWorkouts(this.db, userId, rows) }
  async tombstoneOuraWorkouts(userId: string, ids: string[]) { return oura.tombstoneOuraWorkouts(this.db, userId, ids) }
  async tombstoneOuraWorkoutsAbsent(userId: string, range: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date }) { return oura.tombstoneOuraWorkoutsAbsent(this.db, userId, range) }
  async upsertSourceDayTags(userId: string, source: string, rows: sourceNotes.SourceDayTagRow[], generations: sourceNotes.TagGenerations, readStartedAt?: Date) { return sourceNotes.upsertSourceDayTags(this.db, userId, source, rows, generations, readStartedAt) }
  async upsertSourceRestPeriods(userId: string, source: string, rows: sourceNotes.SourceRestPeriodRow[], readStartedAt?: Date) { return sourceNotes.upsertSourceRestPeriods(this.db, userId, source, rows, readStartedAt) }
  async tombstoneSourceDayTags(userId: string, source: string, ids: string[]) { return sourceNotes.tombstoneSourceDayTags(this.db, userId, source, ids) }
  async tombstoneSourceRestPeriods(userId: string, source: string, ids: string[]) { return sourceNotes.tombstoneSourceRestPeriods(this.db, userId, source, ids) }
  async tombstoneSourceDayTagsAbsent(userId: string, source: string, range: sourceNotes.AbsentSourceRecords) { return sourceNotes.tombstoneSourceDayTagsAbsent(this.db, userId, source, range) }
  async tombstoneSourceRestPeriodsAbsent(userId: string, source: string, range: sourceNotes.AbsentSourceRecords) { return sourceNotes.tombstoneSourceRestPeriodsAbsent(this.db, userId, source, range) }
  async upsertOuraCloudHeartrate(userId: string, rows: { timestamp: Date; bpm: number; context?: string | null }[], tz: string) { return oura.upsertOuraCloudHeartrate(this.db, userId, rows, tz) }
  async upsertOuraCloudSleepPeriods(userId: string, rows: oura.OuraCloudSleepPeriodRow[]) { return oura.upsertOuraCloudSleepPeriods(this.db, userId, rows) }
  async upsertOuraCloudDaily(userId: string, rows: oura.OuraCloudDailyRow[]) { return oura.upsertOuraCloudDaily(this.db, userId, rows) }
  async getOuraCloudReadinessContributors(userId: string, from: string, to: string) { return oura.getOuraCloudReadinessContributors(this.db, userId, from, to) }
  async upsertOuraSessions(userId: string, rows: oura.OuraSessionRow[]) { return oura.upsertOuraSessions(this.db, userId, rows) }
  async tombstoneOuraSessions(userId: string, ids: string[]) { return oura.tombstoneOuraSessions(this.db, userId, ids) }
  async tombstoneOuraSessionsAbsent(userId: string, range: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date }) { return oura.tombstoneOuraSessionsAbsent(this.db, userId, range) }
  async getOuraCloudActivitySeries(userId: string, from: string, to: string) { return oura.getOuraCloudActivitySeries(this.db, userId, from, to) }
  async getPerMinuteMovementSeries(userId: string, from: string, to: string) { return perMinuteMovementSeries(this.db, userId, from, to) }
  async getSourceActivitySessions(userId: string, range: { from: string; to: string }) { return sourceActivitySessions(this.db, userId, range) }
  async getOuraCloudMetChangedAt(userId: string, from: string, to: string) { return oura.getOuraCloudMetChangedAt(this.db, userId, from, to) }
  async getLatestOuraCloudHeartrateAt(userId: string, since: Date) { return oura.getLatestOuraCloudHeartrateAt(this.db, userId, since) }
  async getLatestOuraCloudBatteryAt(userId: string, since: Date) { return oura.getLatestOuraCloudBatteryAt(this.db, userId, since) }
  async insertOuraCloudBatteryReadings(userId: string, readings: { measuredAt: Date; percent: number; charging: boolean | null }[]) { return oura.insertOuraCloudBatteryReadings(this.db, userId, readings) }
  async getRingBatteryReadings(userId: string, from: Date, to: Date) { return oura.getRingBatteryReadings(this.db, userId, from, to) }
  async upsertOuraHeartrate(userId: string, rows: { timestamp: Date; bpm: number; source: string | null }[]) { return oura.upsertOuraHeartrate(this.db, userId, rows) }
  async upsertAggregatorHeartrate(userId: string, rows: { timestamp: Date; bpm: number }[], source: HealthSource, tz: string) { return oura.upsertAggregatorHeartrate(this.db, userId, rows, source, tz) }
  async dropZoneMinutesFrom(userId: string, fromDay: string, tz: string) { return oura.deleteZoneMinutesFrom(this.db, userId, fromDay, tz) }
  // #4338: also the one call every session or exercise-log delete makes, so it forgets the remembered recovery.
  async dropZoneMinutesForWorkoutSessions(userId: string, sessionIds: readonly string[], spans?: readonly { startedAt: Date; completedAt: Date | null }[], tz?: string) { dropSessionHrr(userId); return oura.deleteZoneMinutesForWorkoutSessions(this.db, userId, sessionIds, spans, tz) }
  async dropZoneMinutesForActivityDates(userId: string, dates: readonly (string | null | undefined)[], tz?: string) { return oura.deleteZoneMinutesForActivityDates(this.db, userId, dates, tz) }
  async upsertHealthConnectIntervals(userId: string, rows: readonly import('../repository').HealthConnectIntervalRow[]) { return hcIntervals.upsertHealthConnectIntervals(this.db, userId, rows) }
  async getHealthConnectHistoryOldest(userId: string) { return hcHistory.getHealthConnectHistoryOldest(this.db, userId) }
  async advanceHealthConnectHistoryOldest(userId: string, date: string) { return hcHistory.advanceHealthConnectHistoryOldest(this.db, userId, date) }
  async getHealthConnectIntervals(userId: string, kind: import('../repository').HealthConnectIntervalKind, from: Date, to: Date) { return hcIntervals.getHealthConnectIntervals(this.db, userId, kind, from, to) }
  async getNativeMovementIntervals(userId: string, kind: 'steps' | 'active_kcal', from: Date, to: Date) { return getNativeMovementIntervals(this.db, userId, kind, from, to) }
  async upsertShadowReadiness(userId: string, record: import('@trainingai/shared/types').ShadowReadinessRecord) { return shadowReadinessSlice.upsertShadowReadiness(this.db, userId, record) }
  async getShadowReadiness(userId: string, from: string, to: string, modelVersion?: number) { return shadowReadinessSlice.getShadowReadiness(this.db, userId, from, to, modelVersion) }
  async getHrForWindow(userId: string, from: Date, to: Date) { return oura.getHrForWindow(this.db, userId, from, to) }
  async getDailyHrPeaks(userId: string, fromDay: string, beforeDay: string, tz: string) { return oura.getDailyHrPeaks(this.db, userId, fromDay, beforeDay, tz) }
  async getObservedHrProfile(userId: string, from: Date, to: Date, tz?: string, expectedMax?: number) {
    if (tz) return oura.getObservedHrProfileForDay(this.db, userId, from, to, tz, expectedMax)
    return oura.getObservedHrProfile(this.db, userId, from, to, expectedMax == null ? undefined : { expectedMax, tz: DEFAULT_TZ })
  }
  async getZoneMinutesRange(userId: string, fromDay: string, toDay: string, tz: string, profile: { maxHr: number; restingHr: number }) { return oura.getZoneMinutesRange(this.db, userId, fromDay, toDay, tz, profile) }
  async insertRrIntervals(userId: string, rows: { at: Date; rrMs: number }[]) { return oura.insertRrIntervals(this.db, userId, rows) }
  async getRrForWindow(userId: string, from: Date, to: Date) { return oura.getRrForWindow(this.db, userId, from, to) }
  async getDaytimeHrvModel(userId: string) { return oura.getDaytimeHrvModel(this.db, userId) }
  async upsertDaytimeHrvModel(userId: string, model: { intercept: number; hrCoef: number; tempCoef: number; residualStd: number; nSamples: number }) { return oura.upsertDaytimeHrvModel(this.db, userId, model) }
  async upsertWorkoutHrStats(userId: string, sessionId: string, stats: import('../repository').WorkoutHrStatsInput) { return oura.upsertWorkoutHrStats(this.db, userId, sessionId, stats) }
  async getWorkoutHrStats(userId: string, sessionId: string) { return oura.getWorkoutHrStats(this.db, userId, sessionId) }
  async getWorkoutHrDensity(userId: string, sessionId: string) { return oura.getWorkoutHrDensity(this.db, userId, sessionId) }
  async getAvgBpmBySession(userId: string, sessionIds: string[]) { return oura.getAvgBpmBySession(this.db, userId, sessionIds) }
  async listSessionsMissingHrStats(userId: string, since: Date, limit: number) { return oura.listSessionsMissingHrStats(this.db, userId, since, limit) }
  async listCompletedSessionsOverlapping(userId: string, from: Date, to: Date, limit: number) { return oura.listCompletedSessionsOverlapping(this.db, userId, from, to, limit) }
  async getSetDetailsForSession(userId: string, workoutSessionId: string) { return oura.getSetDetailsForSession(this.db, userId, workoutSessionId) }
  async upsertSetHrStats(userId: string, workoutSessionId: string, rows: import('@trainingai/shared/workout/set-hr-stats').SetHrRow[]) { return oura.upsertSetHrStats(this.db, userId, workoutSessionId, rows) }
  async getSetHrStatsForSession(userId: string, workoutSessionId: string) { return oura.getSetHrStatsForSession(this.db, userId, workoutSessionId) }
  async getSetHrStatsForExercise(userId: string, opts: { exerciseId?: string | null; exerciseName?: string; since: Date }) { return oura.getSetHrStatsForExercise(this.db, userId, opts) }
  async getSetHrStatsSince(userId: string, since: Date, limit?: number) { return oura.getSetHrStatsSince(this.db, userId, since, limit) }
  async listSessionsMissingSetHrStats(userId: string, since: Date, limit: number) { return oura.listSessionsMissingSetHrStats(this.db, userId, since, limit) }
  async listSetHrStatsForHrr1Backfill(userId: string) { return oura.listSetHrStatsForHrr1Backfill(this.db, userId) }
  async writeSetHrr1(userId: string, updates: readonly oura.SetHrr1Write[]) { return oura.writeSetHrr1(this.db, userId, updates) }
  async getOuraWorkouts(userId: string, opts: { unreviewed?: boolean; from?: string; to?: string; timezone?: string }) { return oura.getOuraWorkouts(this.db, userId, opts) }
  async getSetTimestampsForSession(userId: string, workoutSessionId: string) { return oura.getSetTimestampsForSession(this.db, userId, workoutSessionId) }
  async markHrSynced(userId: string, workoutSessionId: string) { return oura.markHrSynced(this.db, userId, workoutSessionId) }
  async getUnsyncedHrSessionsForDay(userId: string, day: string, timezone = DEFAULT_TZ) { return oura.getUnsyncedHrSessionsForDay(this.db, userId, day, timezone) }
  async getUnsyncedHrSessions(userId: string, from: Date, to: Date) { return oura.getUnsyncedHrSessions(this.db, userId, from, to) }
  async getWorkoutSessionById(userId: string, id: string) { return oura.getWorkoutSessionById(this.db, userId, id) }
  async isDeletedUnfinishedWorkout(userId: string, id: string) { return oura.isDeletedUnfinishedWorkout(this.db, userId, id) }
  async replaceOuraDailySummary(userId: string, rows: import('../repository').OuraDailySummaryRow[]) { return oura.replaceOuraDailySummary(this.db, userId, rows) }
  async upsertOuraDailySummary(userId: string, rows: import('../repository').OuraDailySummaryRow[]) { return oura.upsertOuraDailySummary(this.db, userId, rows) }
  async getOuraDailySummary(userId: string, from: string, to: string) { return oura.getOuraDailySummary(this.db, userId, from, to) }
  async getOvernightRecoveryHours(userId: string, dates: string[], tz: string) { return overnightRecoveryHours(this.db, userId, dates, tz) }
  async getRecoveryContributors(userId: string, from: string, to: string) { return recoveryContributors(this.db, userId, from, to) }
  async upsertOuraDailyDerived(userId: string, day: string, patch: import('../repository').OuraDailyDerivedPatch) { return oura.upsertOuraDailyDerived(this.db, userId, day, patch) }
  async clearNightDerivedScores(userId: string, day: string, pillars: { sleep: boolean; readiness: boolean; activity?: boolean }) { return oura.clearNightDerivedScores(this.db, userId, day, pillars) }
  async getOuraStorageStats() { return oura.getOuraStorageStats(this.db) }
  async vacuumOuraRawSamples() { return oura.vacuumOuraRawSamples() }
  async vacuumTableFull(table: import('./slices/oura').VacuumFullTable) { return oura.vacuumTableFull(table) }
  async packOuraRawBuckets(userId: string, maxBuckets?: number) { return packOuraRawBuckets(this.db, userId, maxBuckets) }
  async countPackableBuckets(userId: string) { return countPackableBuckets(this.db, userId) }
  async getOuraTimeseriesDelta(userId: string, opts: { heartrate?: oura.TimeseriesCursor | null; bucket?: oura.TimeseriesCursor | null; budget?: number }) { return oura.getOuraTimeseriesDelta(userId, opts) }
  async getOuraDailyDerived(userId: string, from: string, to: string) { return oura.getOuraDailyDerived(this.db, userId, from, to) }
  async persistBodyCompFromMetrics(userId: string) {
    return oura.persistBodyCompFromMetrics(this.db, userId, () => this.getBodyFatCalibration(userId))
  }
}
