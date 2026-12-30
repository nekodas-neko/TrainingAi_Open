import type { AuthProvider, AppleAuthAttempt } from '@/lib/auth/identity'
import type { SyncedMutationDomain } from '@trainingai/shared/sync/mutation-schema'
import type { EditStamp } from '@trainingai/shared/sync/edited-at'
import type { DayNutrientRow, SlotDayRow } from '@trainingai/shared/nutrition/nutrient-days'
import type { UserPreferences } from '@trainingai/shared/user/preferences'
import type {
  User, Program, ProgressionStyle,
  WorkoutSession, ExerciseLog, SetLog, ExerciseHistoryLogRow,
  BodyMetrics, ActivityLog, ActivityType, SleepSession, SleepVerdictRecord, ReadinessVerdictRecord, ShadowReadinessRecord, MoodLog,
  NextSessionRecommendation, GoalRecommendation,
} from '@trainingai/shared/types'
import type { ExerciseLibraryEntry, MuscleAssignment, ProgramPhase, ProgramPhaseType, PhaseSetWithPhases, ExerciseType } from '@trainingai/shared/types/program'
import type { HealthSource } from '@/lib/data/health-source'
import type { SetHrRow, RichSetMarker } from '@trainingai/shared/workout/set-hr-stats'
import type {
  MealType, FoodItem, FoodLog, FoodLogWithItem,
  SavedMeal, NutritionTargets, NutritionTargetsInput,
  MealPlan, MealPlanMeal, DietaryRestriction, UserDietaryRestriction, DietarySeverity,
} from '@trainingai/shared/types/nutrition'
import type {
  CreateMealPlanInput, UpdateMealPlanInput, UpdateMealInput, ReplaceStructureInput, PlanMealAnswer, EstimateToStore,
} from './postgres/slices/meal-plans'
import type { Friendship, Season } from '@trainingai/shared/types/friends'
import type {
  TrainerRelationship, TrainerRelationships, HeldRelationshipState, AssignedProgramSummary, ReceivedProgramAssignment,
  LinkKind, ProgramLink, ProgramLinks, FriendProgramAssignment,
} from '@trainingai/shared/types/trainer'
import type { AssignProgramBody, HeldRelationship } from '@trainingai/shared/validation/trainer'
import type { AddReactionBody, ReactionEventKind, ReactionKind } from '@trainingai/shared/validation/friend-reactions'
import type { FriendReactionList } from './postgres/slices/friend-reactions'
import type { CreateChallengeBody } from '@trainingai/shared/validation/friend-challenges'
import type { FriendChallengeList, FriendChallengeScoreboard, TeamWeekScoreboard } from '@trainingai/shared/types/friends'
import type { AccountDeletionResult, AdminWipeGuard, AdminWipeAudit } from './postgres/slices/account-deletion'
import type { SetAdminOutcome } from './postgres/slices/admin-grants'
import type {
  NativeRefreshToken, NativeRefreshTokenRevokedReason, CreateNativeRefreshTokenInput, NativeDevice, RotateNativeRefreshTokenInput, RegrantNativeRefreshTokenInput,
} from './postgres/slices/native-refresh-tokens'
import type { RefreshTokenHash } from '@/lib/auth/refresh-token-hash'
import type { AssistantKey, CreateAssistantKeyInput } from './postgres/slices/assistant-keys'
import type { AssistantKeyHash } from '@/lib/auth/assistant-key-hash'
import type { OuraCloudTokenRow, SaveOuraCloudTokensInput } from './postgres/slices/oura-cloud-tokens'
import type {
  SessionPeriodization, PeriodizationPhase, AiPrescription,
  Baseline1rmEntry, PendingTransition, PrescriptionStatus, ProgramVolumeTarget,
} from '@trainingai/shared/types/ai-periodization'
import type { TimeseriesCursor, TimeseriesPage, OuraHrDeltaRow, OuraBucketDeltaRow } from './postgres/slices/oura'
import type { BodyFatCalibration } from '@trainingai/shared/health/body-fat-calibration'
import type { ObservedHrProfile } from '@trainingai/shared/health/observed-hr'
import type { BudgetWorkout, BudgetBodyMetric } from '@trainingai/shared/nutrition/day-budget'

// Result of an upsert-by-client-id workout session write. `wasInserted` is false when a
// session with that id already existed — in that case the phase fields reflect what was
// already stamped on the row (from the first exercise logged into this session), not the
// caller's freshly-computed values, so every exercise in a session shares one phase.
export interface EnsuredWorkoutSession {
  id: string
  wasInserted: boolean
  phaseId?: string
  phaseType?: ProgramPhaseType
  isEarlyDeload: boolean
}

export interface OuraRawSampleInput {
  ringTimestampDs: number
  tag: number
  eventName: string
  bodyHex: string
  decoded: Record<string, unknown> | null
}

export type ScaleSampleStatus = 'confirmed' | 'pending' | 'dismissed'

export interface ScaleRawSampleInput {
  measuredAt: Date
  rawHex: string
  decoded: Record<string, unknown> | null
  status: ScaleSampleStatus
}

export interface ScalePendingSample {
  id: number
  measuredAt: Date
  decoded: Record<string, unknown> | null
}

/** Per-epoch staging detail for one BLE night — a tuning/diagnostic view of what the heuristic
 *  stager saw and decided, so the onset trim / wake detection / REM signal can be inspected against
 *  a real night's raw data (which only exists on-device). Populated only when aggregate is called
 *  with a matching `debugDate`. */
export interface SleepEpochDebug {
  epoch: number
  /** Local HH:mm of the epoch start. */
  time: string
  hr: number | null
  /** IBI beats binned into this epoch (drives whether hrVar is trustworthy). */
  beats: number
  movement: number | null
  hrv: number | null
  /** Within-epoch HR spread (SD of beat HRs) — the REM signal; null below 5 beats. */
  hrVar: number | null
  /** Breathing-rate irregularity (CV of breath timing from IBI) — a REM signal; null when sparse. */
  breathVar: number | null
  /** LF/HF frequency-domain HRV ratio — an independent REM signal; null when beats too sparse. */
  lfhf: number | null
  /** Within-epoch SpO₂ spread (SD, percentage points) — a REM/wake signal off the oximeter rather
   *  than the tachogram; null when the oximeter was too sparse in the epoch. */
  spo2Var: number | null
  stage: string
}
export interface SleepNightDebug {
  date: string
  windowStart: string
  windowEnd: string
  /** HR at/below which the onset trim counts an epoch as settled-asleep (median sleep HR + margin). */
  settleHr: number | null
  /** Index of the first epoch counted as asleep after the onset trim. */
  onsetEpoch: number
  epochs: SleepEpochDebug[]
  /** Neural SleepNet dump for the same night (admin device-validation harness); null if it fell back. */
  sleepNet?: import('@/lib/oura-models/sleepnet-assemble').SleepNetDump | null
}

export interface OuraRawAggregateResult {
  /** Sleep sessions written (bedtime windows found in the raw samples). */
  sleepSessions: number
  /** Distinct local days that received a body_metrics upsert. */
  bodyMetricDays: number
  /** The local days touched (YYYY-MM-DD). */
  daysWritten: string[]
  /** 5-min binned HR points materialized into oura_heartrate (source 'ble'). */
  hrSeriesPoints: number
  /** Local days that received a derived wear-time (non_wear_time_sec) upsert. */
  wearDays: number
  /** Per-step write failures (sleep/body_metrics/hr_series/wear); empty on success.
   *  Steps are isolated so one failing write never starves the others. */
  stepErrors: string[]
  /** Per-epoch staging detail for the night matching the requested `debugDate`, if any. */
  debugNight?: SleepNightDebug | null
}

export interface StepLiveWindow {
  id: number
  userId: string
  startDs: number
  endDs: number
  steps: number
  source: string
  createdAt: Date
}

export interface OuraRawSampleMetricTiming {
  /** Wall-clock time of the most recent sample of this metric (anchored). */
  latestAt: string | null
  /** Median seconds between consecutive events of this metric (measured cadence). */
  cadenceSec: number | null
  /** Number of events of this metric considered for the cadence estimate. */
  count: number
}

/** One newest decoded row per event type — the tester's "what exactly are we
 *  pulling" inspector. `decoded` is the full JSONB; `bodyHex` is the archival raw. */
export interface OuraRawSampleLatest {
  tag: number
  eventName: string
  measuredAt: string | null
  decoded: Record<string, unknown> | null
  bodyHex: string
}

/** A raw ring event row, for the tester's frame-dump diagnostic (cracking undecoded
 *  tags — e.g. hunting a step count across activity/step-feature frames). Ordered
 *  newest-first by ring clock; `bodyHex` is the archival raw the decode works from. */
export interface OuraRawSampleRow {
  ringTimestampDs: number
  tag: number
  eventName: string
  measuredAt: string | null
  decoded: Record<string, unknown> | null
  bodyHex: string
}

export interface OuraRawSampleSummary {
  totalEvents: number
  // Grouped by (tag, eventName) so undecoded tags stay distinct — all share the
  // eventName 'unknown', so the tag is what the tester renders (unknown_0x77).
  byEventName: { tag: number; eventName: string; count: number }[]
  latestHrBpm: number | null
  latestTempC: number | null
  latestHrvRmssd: number | null
  // Calibrated SpO₂ % (0x6f) only; r/PI (0x8b) is surfaced via the event
  // breakdown/inspector, not as a fake %.
  latestSpo2: { pct: number; calibrated: boolean } | null
  // Newest decoded row per event type, for the tester's field inspector.
  latestByTag: OuraRawSampleLatest[]
  newestRecordedAt: string | null
  // Wall-clock anchoring (the ring clock is monotonic deciseconds; the newest
  // drained event ≈ ingest time, so it anchors every older event to real time).
  clockAnchorDs: number | null
  clockAnchorUtc: string | null
  oldestMeasuredAt: string | null
  newestMeasuredAt: string | null
  hrTiming: OuraRawSampleMetricTiming
  tempTiming: OuraRawSampleMetricTiming
}

export interface SessionLoad {
  startedAt: Date
  isEarlyDeload: boolean
  phaseType: ProgramPhaseType | null
  volume: number
}

/** One workout with its total volume, for the Health trends route: no exercise or set rows. */
export interface SessionVolume {
  id: string
  startedAt: Date
  completedAt: Date | null
  pausedSec: number | null
  volume: number
  /** Exercise logs not removed: a workout with none is an abandoned start, which the Coach's tools leave out. */
  exerciseCount: number
}

export interface YearReviewTotals {
  sessionCount: number
  totalSets: number
  totalVolumeKg: number
  totalMinutes: number
}

export interface YearReviewTopExercise {
  exerciseName: string
  setCount: number
  first1rm: number | null
  last1rm: number | null
  /** `'bodyweight'` means the 1RMs are a BW_REF-relative index, NOT kilograms — render via
   *  `displayOneRm`, never with a `kg` suffix. Null when the log has no library row. */
  exerciseType: string | null
}

export interface SyncDelta {
  programs:           unknown[];
  programSessions:    unknown[];
  sessionExercises:   unknown[];
  schedules:          unknown[];
  scheduleDays:       unknown[];
  progressionStyles:  unknown[];
  styleSets:          unknown[];
  // RV-174: every program and style id the user HAS, on every page, whatever changed. Both are hard
  // deletes with no tombstone, so the delta above can say what changed but never what is gone; the
  // device prunes its read-only mirror to these. Optional so a delta without them prunes nothing.
  programRoster?:         string[];
  progressionStyleRoster?: string[];
  bodyMetrics:        unknown[];
  sleepSessions:      unknown[];
  moodLogs:           unknown[];
  activityLogs:       unknown[];
  fitnessTests:       unknown[];
  prescribedRuns:     unknown[];
  workoutSessions:    unknown[];
  exerciseLogs:       unknown[];
  setLogs:            unknown[];
  personalRecords:    unknown[];
  // Issue 2763: `personal_records` has no `updated_at`, so the delta cannot say which bests changed.
  // True means `personalRecords` is the user's whole set on every page, and the device replaces its
  // synced copy with it (dropping a best the server no longer has). Absent: a window, prune nothing.
  personalRecordsComplete?: boolean;
  ouraDaily:          unknown[];
  ouraDailySummary?:  unknown[];
  ouraDailyDerived?:  unknown[];
  foodItems?:         unknown[];
  foodLogs:           unknown[];
  supplements:        unknown[];
  supplementLogs:     unknown[];
  injuries:           unknown[];
  dayCheckins?:       unknown[];
  // Meal Plan (Q-186). Plans carry a tombstone so a delete reaches a device that has not synced;
  // variants and meals cascade with the plan and need none of their own.
  mealPlans?:         unknown[];
  mealPlanVariants?:  unknown[];
  mealPlanMeals?:     unknown[];
  // Q-187 phase 2. Carries its own tombstone, unlike variants/meals above: an answer is undoable
  // on its own, without the plan being deleted, so the reversal needs a channel of its own.
  planMealAnswers?:   unknown[];
  syncedAt:           string;
  hasMore?:           boolean;
}

/** One result on a panel, as stored (BF-1). */
export interface BloodAnalyte {
  analyteKey: string
  label: string
  unit: string | null
  valueNum: number | null
  valueOperator: '<' | '>' | null
  refLow: number | null
  refHigh: number | null
  /** The provider's own words. Displayed verbatim; never parsed into a verdict. */
  flagText: string | null
  /** Only on `latestAnalytes`, so a caller can say how old the reading is. */
  collectedOn?: string
}

export interface BloodPanel {
  id: string
  collectedOn: string
  /** `'day'` | `'month'` — the real report's date is a month, and the record must not claim a day. */
  datePrecision: 'day' | 'month'
  labName: string | null
  source: 'manual' | 'extracted'
  analytes: BloodAnalyte[]
}

export type BloodPanelInput = Omit<BloodPanel, 'id'> & { id?: string }

// Derived, not listed (RV-175): this was a hand-kept copy of SYNCED_MUTATION_DOMAINS, identical to it
// member for member, and adding a domain meant remembering both. The canonical list's own comment
// says every domain type derives from it so the two cannot drift; this one had not.
export type MutationDomain = SyncedMutationDomain

/** #3044. One Health Connect exercise session, already validated and dated in the user's zone. */
export interface HealthConnectActivityLogInput {
  date: string
  activityType: string
  title: string
  startTime: string
  endTime: string
  durationMin: number
  distanceKm?: number
  caloriesBurned?: number
  avgHr?: number
  maxHr?: number
}

/** `taken`: another row holds the session's start minute, so this one was not stored or moved.
 *  `deleted`: the row is tombstoned and stays so (the owner deleted it, #3309).
 *  `revived`: the row had been swept and its id came back, so it is live again. */
export type HealthConnectActivityLogOutcome = 'inserted' | 'updated' | 'unchanged' | 'taken' | 'deleted' | 'revived'

export interface FitnessTest {
  id: string
  userId: string
  testType: string
  date: string
  durationSec?: number
  distanceM?: number
  avgHr?: number
  maxHr?: number
  restingHr?: number
  hrr1Bpm?: number
  vo2maxEst?: number
  method?: string
  notes?: string
}

export interface RunningPlan {
  id: string; userId: string; goalKind: string; targetDistanceKm: number | null
  targetDate: string | null; frameworkKey: string; fitnessSnapshot: unknown
  timePerSessionMinutes: number | null
  isActive: boolean; createdAt: Date; updatedAt: Date
}
export interface PrescribedRun {
  id: string; userId: string; planId: string; date: string; runType: string
  durationMin: number | null; distanceKm: number | null
  targetHrLow: number | null; targetHrHigh: number | null; targetZoneIds: number[]
  rationale: string; gateAction: string; status: 'pending' | 'completed' | 'skipped'
  activityLogId: string | null; updatedAt: Date
  /** LB-179: how it was satisfied; null = before this was tracked, i.e. a run. */
  completedAs: 'run' | 'walk' | null
  /** Present only on a read with `includeDeleted`: the tombstone, null for a live row. */
  deletedAt?: Date | null
}
export interface PrescribedRunUpdate {   // Zod-whitelisted PATCH body — never a raw request body into .set()
  status?: 'completed' | 'skipped'
  activityLogId?: string | null
  completedAs?: 'run' | 'walk' | null
}

export interface IncomingMutation {
  id?:     string;   // client outbox row id — echoed back in per-item errors
  domain:  MutationDomain;
  date:    string;
  payload: Record<string, unknown>;
}

export interface PushResult {
  processed: number;
  /**
   * Q-475 — `retryable: true` means the *server* could not write (database down, out of disk,
   * connection killed), not that anything is wrong with the mutation. The client must not count
   * those against MAX_MUTATION_ATTEMPTS, exactly as it already declines to count transport
   * failures. Absent/false is the safe default: bounded retry, then dead-letter.
   */
  errors:    Array<{ id?: string; domain: string; date: string; error: string; retryable?: boolean }>;
  /**
   * Q-485 — the mutation was accepted, but a field in it was silently discarded for being
   * out of range. Deliberately NOT an `errors` entry: an error dead-letters the whole mutation,
   * and a discarded field is no reason to throw away the fields that landed. The client can surface
   * these without quarantining anything.
   */
  warnings?: Array<{ id?: string; domain: string; date: string; warning: string }>;
  /**
   * #5060 — activities filed under a row the server already had (an import taken over, or a deleted
   * one revived) rather than the id sent: `id` is the mutation, `rowId` the row. A client that
   * ignores it behaves as before.
   */
  filed?: Array<{ id: string; rowId: string }>;
}

/** #5235: hashes of a day's inputs when it was last scored, kept while it waits to be scored again.
 *  `'*'` equals no input, so that kind is scored whatever the day holds by then. A kind that is
 *  absent is owed nothing: today keeps only the kinds whose score an import cleared. */
export interface OwedImportDay {
  night?: string | null
  vitals?: string | null
  movement?: string | null
  /** An import changed the day's heart rate, which the hashes do not cover. */
  heart: boolean
}

/** What a rebuild stores on a day it rewrites; undefined for a day no score is owed on. */
export type OweImportDay = (day: string, heartChanged: boolean, stored: OwedImportDay | undefined) => OwedImportDay | undefined

export interface UserGoals {
  stepsGoal: number | null
  stepsGoalType: 'daily' | 'weekly' | null
  sleepGoalHours: number | null
  calorieGoal: number | null
  calorieGoalType: 'daily' | 'weekly' | 'own' | null
  waterGoalMl: number | null
  waterGoalType: 'daily' | 'weekly' | null
  targetWeightKg: number | null
  targetBfPct: number | null
}

export interface UnitFixSetChange {
  setNumber: number
  reps: number
  oldWeightKg: number
  newWeightKg: number
}

export interface UnitFixLogChange {
  exerciseLogId: string
  exerciseName: string
  loggedAt: Date
  oldEstimated1rm: number | null
  newEstimated1rm: number | null
  oldVolume: number | null
  newVolume: number | null
  sets: UnitFixSetChange[]
}

export interface UnitFixExerciseSummary {
  exerciseName: string
  oldPersonalRecord: number | null
  newPersonalRecord: number | null
}

export interface UnitFixResult {
  logs: UnitFixLogChange[]
  exercises: UnitFixExerciseSummary[]
  /** Logs in range that an earlier Apply already converted, left alone (issue 2383). */
  alreadyConverted?: number
}

// Daily Body Battery snapshot — see migration 100 + docs/body-battery-tuning.md.
export interface BodyBatteryDailyRow {
  date: string                 // 'YYYY-MM-DD' (user's local day)
  anchor: number
  anchorSource: string         // 'readiness' | 'sleep' | 'default'
  endValue: number
  dayMin: number
  dayMax: number
  totalCharged: number
  totalDrained: number
  restingHr: number
  hrMax: number
  hrMaxObserved: number | null
  hrSampleCount: number
  modelVersion: string
}

/** The prescription basis for one exercise: its last NON-DELOAD estimate, plus that same
 *  session's target-80 so the displayed target and the weight dial don't read a deload's 0. */
export interface LastRealOneRm {
  estimated1rm: number
  target80: number | null
  /** BF-151: the reps actually performed on the log this 1RM came from. For a bodyweight exercise
   *  the rep max IS this number, and the card had been reconstructing it by inverting the estimate
   *  — lossily, and impossibly for the 5/6 collision where both store the same figure. */
  avgReps: number | null
  /** The log this 1RM came from belongs to a baseline session. A baseline estimate is AMRAP-scaled
   *  from one unprescribed set, so a prescribed run compared against it reads as a gain that did not
   *  happen. This only LABELS the row: which row is the working basis is unchanged. A session with
   *  no `phase_type` (logged before TN-75) is not baseline here, as everywhere else. Optional so a
   *  hand-built map from before it existed still types. */
  fromBaseline?: boolean
}

export interface MeasuredRmrInput {
  measuredOn: string
  rmrKcal: number
  ffmKgAtTest?: number | null
  weightKgAtTest?: number | null
  method?: string | null
  provider?: string | null
  notes?: string | null
}

export interface MeasuredRmrRow extends MeasuredRmrInput {
  ffmKgAtTest: number | null
  weightKgAtTest: number | null
  method: string | null
  provider: string | null
  notes: string | null
}

/**
 * One DEXA scan (BF-41 / BF-2). Every field the Hologic printout carries — see
 * `docs/clinical-baseline-2026-08-27.md`, which is the real report the schema was written from.
 * All optional but the date: a provider may report a subset, and a hand entry usually will.
 *
 * **No patient identity here, by design** — the printout has a name, a date of birth and a patient
 * reference, and none of them has a home in this app.
 */
export interface DexaScanInput {
  scannedOn: string
  manufacturer?: string | null
  model?: string | null
  serialNumber?: string | null
  scanType?: string | null
  analysisVersion?: string | null
  providerScanId?: string | null
  heightCm?: number | null
  weightKg?: number | null
  ageYears?: number | null
  bmi?: number | null
  totalBmd?: number | null
  tScore?: number | null
  zScore?: number | null
  totalBmcG?: number | null
  bmdPrecisionCvPct?: number | null
  fatG?: number | null
  leanG?: number | null
  /** Lean + BMC. The FFM BF-33's Cunningham comparison needs. */
  leanPlusBmcG?: number | null
  totalMassG?: number | null
  /** BF-2 pairs this with the same day's scale reading. */
  pctFat?: number | null
  /** Percentiles, not percentages. */
  pctFatYoungNormal?: number | null
  pctFatAgeMatched?: number | null
  androidPctFat?: number | null
  gynoidPctFat?: number | null
  fatMassHeight2?: number | null
  androidGynoidRatio?: number | null
  pctFatTrunkLegs?: number | null
  trunkLimbFatMassRatio?: number | null
  vatMassG?: number | null
  vatVolumeCm3?: number | null
  vatAreaCm2?: number | null
  leanHeight2?: number | null
  appendicularLeanHeight2?: number | null
  boneReference?: string | null
  bodyCompReference?: string | null
  /** How it got here. Never a model's unconfirmed output — the confirm step makes it 'extracted'. */
  source?: 'manual' | 'extracted'
  notes?: string | null
  /** The per-region rows. Replaced wholesale on a re-save, never merged: a partial region set from a
   *  correction must not leave the previous scan's rows sitting beside it. */
  regions?: DexaScanRegion[]
}

/** One row of the printout's region table. `subtotal` and `total` are AGGREGATES, not body parts. */
export interface DexaScanRegion {
  region: string
  bmd?: number | null
  bmcG?: number | null
  areaCm2?: number | null
}

export interface DexaScanRow extends DexaScanInput {
  id: string
  regions: DexaScanRegion[]
}

/** TN-54. What `PolarStrapService.status()` already carries, minus the fields that describe the
 *  accelerometer spike rather than reachability. */
export interface StrapStatusWrite {
  state: string
  batteryPercent: number | null
  /** The strap's OWN last good sample, device-supplied — the one field here that is not
   *  server-stamped, because it is the number that answers whether a night counted. */
  lastSampleAt: Date | null
  consecutiveFailures: number
  worn: boolean | null
}

/** #2462. The Health Connect movement kinds stored per interval: a step count or active kilocalories
 *  over [startAt, endAt], or a cadence sample in steps/min at startAt (= endAt). */
export type HealthConnectIntervalKind = 'steps' | 'active_kcal' | 'cadence_spm'

/** #2462. One row of `health_connect_intervals`. `recordId` is Health Connect's own record id;
 *  `dataOrigin` the writing app's package, `deviceType` the plugin's TYPE_* string. */
export interface HealthConnectIntervalRow {
  kind: HealthConnectIntervalKind
  recordId: string
  startAt: Date
  endAt: Date
  value: number
  dataOrigin: string | null
  deviceType: string | null
}

/** #2469. `OuraRingService.status()`'s link counters, cumulative since `serviceStartedAt` (they
 *  reset with the service). The one device-supplied instant is `serviceStartedAt`, computed on the
 *  device as now − uptime; it identifies the service instance so a reader can see a reset. */
export interface OuraLinkStatsWrite {
  serviceStartedAt: Date
  serviceUptimeMs: number
  state: string
  connectCount: number
  dropCount: number
  totalConnectedMs: number
  lastTimeToConnectMs: number | null
  consecutiveFailures: number | null
}

/** #2478. One walk auto-detection funnel event (see `detection_events`). `occurredAt` is the
 *  phone's clock; `recorded_at` is stamped by the server. */
export interface DetectionEventWrite {
  detectionId: string
  kind: string
  gate: string
  occurredAt: Date
  triggerSource: string | null
  activityType: string | null
  sessionStartAt: Date | null
  distanceM: number | null
  elapsedSec: number | null
  pointCount: number | null
  avgSpeedMs: number | null
}

export interface StrapStatusRow extends StrapStatusWrite {
  id: number
  recordedAt: Date
}

/** What `getProgramPhaseState` returns: a program's phases and its sessions' completed counts. */
export type ProgramPhaseState = { phases: ProgramPhase[]; sessionCounts: Map<string, number> }

/** `getProgramPhaseState`'s answer for a program that is not automatic: nothing to read, so no statement is run. Never mutated. */
export const NO_PHASE_STATE: ProgramPhaseState = { phases: [], sessionCounts: new Map<string, number>() }

export interface WorkoutRepository {
  applyHealthConnectBatch(userId:string,batch:import('@trainingai/shared/validation/health-connect-import').AcceptedHealthConnectBatch,timezone?:string):Promise<{accepted:number;deleted:number}>;
  /** Every day, from any import source, still owed a re-score (#5235). One day can appear twice. */
  listOwedImportDays(userId: string): Promise<{ day: string; owed: OwedImportDay }[]>
  clearOwedImportDay(userId: string, day: string): Promise<void>
  /** Replaces what a day already owed is owed; null owes nothing. */
  setOwedImportDay(userId: string, day: string, owed: OwedImportDay | null): Promise<void>
  rebuildHealthConnect(userId:string,timezone:string):Promise<{measurements:number;nights:number;days:number;heartRate:number;completedAt:string;hrv:{method:'RMSSD';value:number;at:string;source:string}|null}>;
  applyAppleHealthBatch(userId:string,batch:import('@trainingai/shared/validation/apple-health-import').AppleImportBatch,timezone?:string):Promise<{accepted:number;deleted:number}>;
  rebuildAppleHealth(userId:string,timezone:string):Promise<{measurements:number;nights:number;days:number;heartRate:number;completedAt:string;hrv:{method:'SDNN';value:number;at:string;source:string}|null}>;

  // ── Users ──────────────────────────────────────────────────────────────────
  upsertUser(user: Omit<User, 'id' | 'createdAt' | 'isActive' | 'isAdmin'>, forceActive?: boolean): Promise<User>
  /** #4943: replaces this user's friend code and returns the new one; null when there is no such user. */
  regenerateFriendCode(userId: string): Promise<string | null>
  listUsers(limit?: number, offset?: number): Promise<User[]>
  /** Inactive accounts with no data under them: the console's "Pending approval" group. */
  countPendingApprovalUsers(): Promise<number>
  /** True when a user row matched. RV-48 — false is a no-op the route answers 404 for. */
  activateUser(userId: string): Promise<boolean>
  deactivateUser(userId: string): Promise<boolean>
  /** Make / Remove admin, owner-gated and audited in one transaction (see `slices/admin-grants.ts`). */
  setUserAdmin(args: { actingAdminId: string; targetUserId: string; makeAdmin: boolean; ownerId: string | null }): Promise<SetAdminOutcome>
  getUserById(userId: string): Promise<User | null>
  getUserByOAuthSub(oauthSub: string): Promise<User | null>
  getUserByProvider(provider: AuthProvider, subject: string): Promise<User | null>
  getUserProviders(userId: string): Promise<AuthProvider[]>
  /** #3797: when the newest sign-in method was linked onto the account, or null when none is. */
  getLatestIdentityLinkedAt(userId: string): Promise<Date | null>
  linkIdentity(userId: string, provider: AuthProvider, subject: string, email?: string): Promise<boolean>
  createProviderUser(provider: AuthProvider, subject: string, email: string, name?: string, opts?: { activate?: boolean }): Promise<User>
  createAppleAuthAttempt(nonceHash: string, userId: string | null): Promise<AppleAuthAttempt>
  getAppleAuthAttempt(id: string): Promise<AppleAuthAttempt | null>
  consumeAppleAuthAttempt(id: string): Promise<AppleAuthAttempt | null>
  getUserCredentials(userId: string): Promise<(User & { passwordHash?: string }) | null>
  /** #2120. Deletes the account and everything that cascades from it, in one transaction; the
   *  one path for both self-service and admin deletion. `deleted: false` means no row matched. */
  deleteAccount(
    userId: string,
    opts?: { onlyIfNoData?: boolean; guard?: AdminWipeGuard; audit?: AdminWipeAudit },
  ): Promise<AccountDeletionResult>
  /** #3369: erase everything an account holds and keep the account, its sign-ins and its admin/active flags. */
  resetAccountData(userId: string, opts: { guard: AdminWipeGuard; audit: AdminWipeAudit }): Promise<AccountDeletionResult>
  usersWithData(userIds: readonly string[]): Promise<Set<string>>

  // ── Native app refresh tokens (#2076) ─────────────────────────────────────
  // `native_refresh_tokens`. Only a hash is stored and no method returns one. Every method but the
  // hash lookup is scoped to `userId`.
  /** A sign-in on a device: a new token in a new family. */
  createNativeRefreshToken(input: CreateNativeRefreshTokenInput): Promise<NativeRefreshToken>
  /** The row a presented token's hash names, in any state (rotated, revoked, expired). The one
   *  unscoped lookup: a presented token is how the server learns which user is asking. */
  findNativeRefreshTokenByHash(tokenHash: RefreshTokenHash): Promise<NativeRefreshToken | null>
  /** The caller's row by id, in any state. A native access token names the row it was issued with. */
  findNativeRefreshTokenById(userId: string, id: string): Promise<NativeRefreshToken | null>
  /** Marks a live token rotated and inserts its successor in the same family, atomically. `null`
   *  (nothing written) when it is not the caller's or is already rotated, revoked or expired. */
  rotateNativeRefreshToken(input: RotateNativeRefreshTokenInput): Promise<NativeRefreshToken | null>
  /** Within the grace after a rotation whose successor is untouched: revokes that successor and
   *  issues a new one in its place. `null` (nothing written) otherwise. */
  regrantNativeRefreshToken(input: RegrantNativeRefreshTokenInput): Promise<NativeRefreshToken | null>
  /** True when the caller's token was revoked now; false when not theirs or already revoked. */
  revokeNativeRefreshToken(userId: string, id: string, reason: NativeRefreshTokenRevokedReason): Promise<boolean>
  /** Revokes the caller's not-yet-revoked tokens in one family; returns how many. */
  revokeNativeRefreshTokenFamily(userId: string, familyId: string, reason: NativeRefreshTokenRevokedReason): Promise<number>
  /** The caller's live tokens (one per signed-in device), newest first. */
  listActiveNativeRefreshTokens(userId: string): Promise<NativeRefreshToken[]>
  /** The caller's signed-in devices (#3280): one per live family, with the sign-in date. */
  listNativeDevices(userId: string): Promise<NativeDevice[]>

  // ── Assistant keys (#5019) ────────────────────────────────────────────────
  // `assistant_keys`. Only a hash is stored and no method returns one. Every method but the hash
  // lookup is scoped to `userId`.
  /** A new key; refused (409) at the live-key limit. */
  createAssistantKey(input: CreateAssistantKeyInput): Promise<AssistantKey>
  /** The caller's keys, newest first, revoked and expired ones included. */
  listAssistantKeys(userId: string): Promise<AssistantKey[]>
  /** True when revoked now; false when not the caller's or already revoked. */
  revokeAssistantKey(userId: string, id: string): Promise<boolean>
  /** The key a presented hash names, only if live and its account is switched on; else `null`. */
  findLiveAssistantKeyByHash(keyHash: AssistantKeyHash): Promise<AssistantKey | null>
  /** Sets `lastUsedAt`, at most once a minute. True when it wrote. */
  touchAssistantKeyLastUsed(userId: string, id: string): Promise<boolean>

  // ── Oura Cloud OAuth tokens (#2858) ───────────────────────────────────────
  // `oura_tokens`. Tokens go in and come out encrypted; only `lib/oura/cloud/` opens them.
  getOuraCloudTokens(userId: string): Promise<OuraCloudTokenRow | null>
  /** Inserts or replaces the caller's tokens. Rejects with SQLSTATE 23505 when another user already
   *  holds `ouraUserId`. */
  saveOuraCloudTokens(userId: string, input: SaveOuraCloudTokensInput): Promise<void>
  saveRefreshedOuraCloudTokens(userId: string, input: SaveOuraCloudTokensInput, unchangedSince: Date): Promise<boolean>
  /** #3204: marks the caller's grant as refused by Oura, unless the row was saved after
   *  `unchangedSince`. True when marked (or already marked); false when there is no row or it moved on. */
  markOuraCloudReauthRequired(userId: string, unchangedSince: Date): Promise<boolean>
  /** #2861: stamps the user's last verified webhook event on `oura_tokens`. No row, no-op. */
  touchOuraCloudWebhook(userId: string): Promise<void>
  /** #2861: stamps the last time Oura data was written for the user. No row, no-op. */
  touchOuraCloudData(userId: string): Promise<void>
  /** True when the caller's row existed and is deleted now. */
  deleteOuraCloudTokens(userId: string): Promise<string | null>
  /** #2859: the user an Oura account is connected to, for routing a webhook event. Null if none. */
  getUserIdByOuraUserId(ouraUserId: string): Promise<string | null>
  /** #2985: the local day the user switched to the Oura API, or null without a connection: the day of
   *  their newest raw Bluetooth frame, else the connection's creation. Survives a reconnect. */
  getOuraCloudSwitchDay(userId: string): Promise<string | null>
  /** #3079: users with a live Oura OAuth connection, for the daily reconciliation read. Not user-scoped. */
  listOuraCloudConnectedUserIds(): Promise<string[]>
  getUserByEmail(email: string): Promise<(User & { passwordHash?: string }) | null>
  updateUserProfile(userId: string, profile: Partial<Pick<User, 'displayName' | 'heightCm' | 'dateOfBirth' | 'weightGoalKg' | 'timezone' | 'sex' | 'activityLevel' | 'fitnessGoal'>>): Promise<User>
  touchLastGoalReviewAt(userId: string): Promise<void>
  updateUserAvatar(userId: string, avatar: string): Promise<User>
  /** #3673 item 5: also ends every other sign-in (native families revoked, web sessions up to now refused). */
  updateUserPassword(userId: string, passwordHash: string): Promise<void>
  /** #3854 item 1: refuse every sign-in of the account made up to now (`users.sign_ins_valid_from`,
   *  database clock), serialised against a native refresh in flight. */
  endSignInsBefore(userId: string): Promise<void>
  /** #3949 review N1: the `signedInAt` for a new web sign-in, from the database clock and never below
   *  the account's sign-in cut-off. Throws when it cannot be read. */
  signInStampFor(userId: string): Promise<number>
  /** #3797: a password it clears ends that password's native sign-ins; `activate` for a verified, invited address. */
  linkOAuthAccount(userId: string, oauthSub: string, opts?: { activate?: boolean }): Promise<boolean>
  getTimingBaselineDate(userId: string): Promise<string | null>
  setTimingBaselineDate(userId: string, date: string | null): Promise<void>
  createEmailUser(email: string, passwordHash: string, name?: string, isActive?: boolean): Promise<User>
  giveMissingFriendCode(userId: string): Promise<string | undefined>

  // ── Invites ────────────────────────────────────────────────────────────────
  listInvites(): Promise<string[]>
  addInvite(email: string): Promise<void>
  removeInvite(email: string): Promise<void>
  isInvited(email: string): Promise<boolean>

  // ── Programs ───────────────────────────────────────────────────────────────
  getActiveProgram(userId: string): Promise<Program | null>
  listPrograms(userId: string): Promise<Program[]>
  saveProgram(userId: string, program: Program, opts?: { voidPrescriptions?: boolean; editedFrom?: string }): Promise<Program>
  deleteProgram(userId: string, programId: string): Promise<void>
  /** #4145: undo of `deleteProgram`: clears the tombstone. 404 when the program is not this person's or not deleted. */
  restoreProgram(userId: string, programId: string): Promise<Program>
  // Permanently remove a single session exercise (Workout Review "drop permanently").
  // Ownership is enforced by the query (the row's session must belong to a program the
  // user owns). Returns true if a row was deleted. Program structure is a synced pull
  // domain, so the deletion propagates to offline clients on their next pull.
  removeSessionExercise(userId: string, sessionExerciseId: string): Promise<boolean>

  // ── Scheduling ─────────────────────────────────────────────────────────────
  /** `activeProgram`: the active program, when the caller has already read it. */
  getNextSession(userId: string, timezone?: string, activeProgram?: Program): Promise<NextSessionRecommendation>

  // ── Progression Styles ─────────────────────────────────────────────────────
  listProgressionStyles(userId: string): Promise<ProgressionStyle[]>
  /** True when `id` names a session of one of the caller's own programs. A malformed id is false. */
  programSessionIdOwned(userId: string, id: string): Promise<boolean>
  /**
   * #4581: what a write needs to know about a program session in ONE statement (it replaces the ownership
   * check): the kind of the program the session belongs to, and whether the workout named by
   * `workoutSessionId` already has a stored row for this person. Null when `id` is not a session of one of
   * the caller's own programs (or is malformed), exactly where `programSessionIdOwned` is false.
   * `workoutFinishedInBaseline`: that workout is this session's, already finished and stored as a baseline one.
   */
  getProgramSessionContext(userId: string, id: string, workoutSessionId?: string): Promise<{ programId?: string; phaseMode: 'manual' | 'automatic' | 'ai_dynamic'; workoutSessionExists: boolean; workoutFinishedInBaseline?: boolean } | null>
  /** True when `id` is empty or names one of the caller's own phase sets. A malformed id is false. */
  phaseSetIdOwned(userId: string, id: string | null | undefined): Promise<boolean>
  /** True when every id supplied belongs to `userId` (RV-32). A malformed id is false, not a throw. */
  progressionStyleIdsOwned(userId: string, ids: (string | null | undefined)[]): Promise<boolean>
  saveProgressionStyle(userId: string, style: ProgressionStyle): Promise<ProgressionStyle>
  deleteProgressionStyle(userId: string, styleId: string): Promise<void>

  // ── Block Periodization ────────────────────────────────────────────────────
  listProgramPhases(userId: string, programId: string): Promise<ProgramPhase[]>
  // A program's phases and its sessions' completed counts in ONE query (#4050); the counts are empty when there are no phases.
  getProgramPhaseState(userId: string, programId: string): Promise<ProgramPhaseState>
  listPhaseSets(userId: string): Promise<PhaseSetWithPhases[]>
  createPhaseSet(userId: string, name: string, phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[]): Promise<PhaseSetWithPhases>
  updatePhaseSet(phaseSetId: string, userId: string, name: string, phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[]): Promise<PhaseSetWithPhases>
  deletePhaseSet(phaseSetId: string, userId: string): Promise<void>
  createOwnedPhaseSetClone(userId: string, templateBaseName: string, programName: string, phases: Omit<ProgramPhase, 'id' | 'phaseSetId'>[]): Promise<PhaseSetWithPhases>
  linkPhaseSetOwnership(phaseSetId: string, programId: string, userId: string): Promise<void>
  updateProgramPhaseSettings(programId: string, userId: string, settings: {
    phaseMode?: 'manual' | 'automatic' | 'ai_dynamic'
    startedAt?: string | null
    sessionsPerCycle?: number | null
    phaseSetId?: string | null
  }): Promise<void>
  countSessionsSinceStart(userId: string, programId: string): Promise<number>
  // Map is keyed by program-session id (workout_sessions.session_id), not session name (WK-15).
  countAllSessionsSinceStart(userId: string, programId: string, opts?: { includeDeleted?: boolean; before?: Date }): Promise<Map<string, number>>
  /** #5196: the workouts those counts are made of, each with its current program session and start. */
  listCountedWorkouts(userId: string, programId: string, opts?: { before?: Date }): Promise<{ sessionId: string; startedAt: Date }[]>
  /** #5202: a program by id with its phases, deleted or not, for a log that arrives late. */
  getProgramForLateLog(userId: string, programId: string): Promise<{ program: Program; phases: ProgramPhase[] } | null>
  autoRecalibrateCycleAnchor(userId: string, programId: string): Promise<void>
  getCycleAnchor(userId: string, programId: string): Promise<string | null>
  startNewBlock(userId: string, programId: string, seenAnchor: string | null, at: Date): Promise<boolean>
  getActiveProgramWithPhases(userId: string): Promise<{ program: Program; phases: ProgramPhase[] } | null>
  confirmEarlyDeload(userId: string, programId: string, today: string, timezone?: string): Promise<void>

  // ── Workout Logging ────────────────────────────────────────────────────────
  createWorkoutSession(userId: string, sessionId: string | undefined, sessionName: string, startedAt: Date, phaseId?: string, phaseType?: ProgramPhaseType, isEarlyDeload?: boolean, intensityMode?: 'full' | 'deload' | null, wasOverride?: boolean): Promise<WorkoutSession>
  // Returns true if a new row was inserted, false if a session with this id already existed
  ensureWorkoutSession(userId: string, sessionId: string, programSessionId: string | undefined, sessionName: string, startedAt: Date, phaseId?: string, phaseType?: ProgramPhaseType, isEarlyDeload?: boolean, intensityMode?: 'full' | 'deload' | null, wasOverride?: boolean): Promise<EnsuredWorkoutSession>
  /** Q-473 — true when this call stamped `completed_at`, false when it was already stamped (a
   *  concurrent request or an outbox replay won). Callers derive idempotence from this, never from
   *  a read taken before the write. */
  completeWorkoutSession(workoutSessionId: string, userId: string, completedAt: Date, pausedSec?: number, planPhase?: PeriodizationPhase): Promise<boolean>
  /** Q-460 — true when a row was updated. Zero rows means no such session for this user, which is
   *  an error here (unlike `setWorkoutSessionWarmupEnd`, where zero rows means "already set"). */
  setSessionRpe(userId: string, workoutSessionId: string, rpe: number): Promise<boolean>
  setWorkoutSessionWarmupEnd(userId: string, workoutSessionId: string, warmupEndedAt: Date): Promise<void>
  /**
   * Issue 2721: when `stamp` is a phone's edit time older than the log's last decided edit, touch the
   * log and its sets so the pull brings the newer copy down, and return what the server holds. `null`
   * means the push should be written (not superseded, not stamped, or no such log of this user's yet).
   * Run before anything else the push writes, so a superseded push leaves the session alone too.
   */
  skipSupersededExerciseLogPush(
    userId: string,
    exerciseLogId: string,
    stamp: EditStamp,
  ): Promise<{ workoutSessionId: string; estimated1rm: number; target80: number } | null>
  logExerciseAndSets(
    userId: string,
    log: Omit<ExerciseLog, 'id' | 'sets'> & { exerciseLogId?: string },
    sets: (Omit<SetLog, 'id' | 'exerciseLogId'> & { id?: string })[],
    /** Issue 2721: how this write records when the row was decided; omitted means a live server write. */
    stamp?: EditStamp,
    /** `inserted` (#3896): this write created the log rather than replaying one already stored. */
  ): Promise<{ exerciseLog: ExerciseLog; setLogs: SetLog[]; superseded?: true; inserted?: boolean; deleted?: true }>

  // ── Body & Activity ────────────────────────────────────────────────────────
  upsertBodyMetrics(userId: string, metrics: Omit<BodyMetrics, 'id' | 'userId' | 'createdAt'>[], source: HealthSource): Promise<void>
  listBodyMetrics(userId: string, from: string, to: string): Promise<BodyMetrics[]>
  // `listBodyMetrics` cut to the five columns a day's calorie budget reads (#4480): same rows, same order.
  listBudgetBodyMetrics(userId: string, from: string, to: string): Promise<BudgetBodyMetric[]>
  // Earliest-ever logged weight/body-fat values — "starting point" for long-term goal progress.
  // NOT the current weight: it orders `asc(date)`, so the number it returns is frozen at the first
  // reading ever taken and its error grows with every kilogram since. Anything asking "what does
  // this user weigh?" wants `getMostRecentConfirmedWeightKg` below (Q-330).
  getBodyMetricsBaseline(userId: string): Promise<{ weightKg: number | null; bodyFatPct: number | null }>

  // ── Direct-BLE scale (docs/superpowers/plans/2026-07-27-renpho-ble-direct-scale.md) ────────
  /** Most recent confirmed weight — the anomaly-check baseline for a new scale reading. */
  getMostRecentConfirmedWeightKg(userId: string): Promise<number | null>
  insertScaleRawSample(userId: string, sample: ScaleRawSampleInput): Promise<{ id: number }>
  listPendingScaleSamples(userId: string): Promise<ScalePendingSample[]>
  /**
   * The most recent readings this account declined, newest first (LA-108).
   *
   * A declined reading is un-attributed, not destroyed — `insertScaleRawSample` archives the frame
   * in every branch — but until this there was no way to look at one, so a reading declined by
   * mistake was gone for practical purposes. It matters because the weight band anchors on the last
   * CONFIRMED reading: with nothing to re-anchor it, one wrong decline makes every later reading
   * fall outside the band too.
   */
  listRecentDismissedScaleSamples(userId: string, limit: number): Promise<ScalePendingSample[]>
  /** The scale-set body_metrics weight for a date, or null if no scale reading has set one.
   *  The day's **lowest** confirmed reading wins the trend (Q-69) — clothes only ever add weight,
   *  so a later nude reading coming in lower should replace an earlier clothed one. Callers need
   *  the value, not just its existence, to make that comparison. */
  getConfirmedScaleTrendForDate(userId: string, date: string): Promise<{ weightKg: number } | null>
  /** All of today's confirmed scale readings (full composition), oldest first, for a same-day
   *  "morning / evening" list. The trend is whichever is lowest, NOT the first — match on value. */
  listConfirmedScaleSamplesForDate(userId: string, date: string, tz: string): Promise<ScalePendingSample[]>
  /** Ownership-checked; returns the row (for the caller to run composition + upsertBodyMetrics)
   *  or null if this user has no matching claimable row. **Pending OR dismissed** (LA-108) — a
   *  declined reading has to be reclaimable or nothing re-anchors the weight band. An
   *  already-confirmed row is not claimable, so claiming twice cannot double-apply it. */
  confirmScaleSample(userId: string, id: number): Promise<ScalePendingSample | null>
  /** Ownership-checked; returns whether a matching pending row was found and dismissed. */
  dismissScaleSample(userId: string, id: number): Promise<boolean>
  saveActivityLog(userId: string, log: Omit<ActivityLog, 'id' | 'userId' | 'createdAt'> & { id?: string }, opts?: { overwrite?: boolean; tz?: string; pastTombstone?: boolean }): Promise<ActivityLog>
  listActivityLogs(userId: string, from: string, to: string): Promise<ActivityLog[]>
  /** Ownership-checked single row; the metrics PATCH needs the stored duration to rate-check a patch. */
  getActivityLogById(userId: string, id: string): Promise<ActivityLog | null>
  updateActivityLogMetrics(userId: string, id: string, patch: { distanceKm?: number; caloriesBurned?: number; avgHr?: number; maxHr?: number }): Promise<void>
  /** `false` when the (id, user) pair matched no row — absent or not yours (Q-556). */
  deleteActivityLog(userId: string, id: string): Promise<boolean>
  /** #3044. Insert or update the session Health Connect calls `externalId`; see the adapter. */
  upsertHealthConnectActivityLog(userId: string, externalId: string, log: HealthConnectActivityLogInput, tz?: string): Promise<HealthConnectActivityLogOutcome>
  /** #3044. Tombstone Health Connect sessions by record id, or every one dated `from`–`to` whose id
   *  is not in `keep`. Returns how many rows it tombstoned. */
  tombstoneHealthConnectActivityLogs(userId: string, scope: { ids: readonly string[] } | { from: string; to: string; keep: readonly string[] }, tz?: string): Promise<number>
  saveFitnessTest(userId: string, test: Omit<FitnessTest, 'userId'>): Promise<FitnessTest>
  listFitnessTests(userId: string, from: string, to: string): Promise<FitnessTest[]>
  deleteFitnessTest(userId: string, id: string): Promise<void>
  getActiveRunningPlan(userId: string): Promise<RunningPlan | null>
  saveRunningPlan(userId: string, plan: Omit<RunningPlan, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<RunningPlan>
  /** #3779: replaces the plan's `fitness_snapshot` jsonb (where a walking plan keeps its targets and
   *  judged weeks), scoped to the user. Null when no such plan is theirs. */
  /** With `ifUpdatedAt`, writes only if the row is unchanged since that read; null when it was not written. */
  updateRunningPlanSnapshot(userId: string, planId: string, fitnessSnapshot: Record<string, unknown>, opts?: { ifUpdatedAt?: Date }): Promise<RunningPlan | null>
  getPrescribedRuns(userId: string, from: string, to: string, opts?: { includeDeleted?: boolean }): Promise<PrescribedRun[]>
  upsertPrescribedRun(userId: string, run: Omit<PrescribedRun, 'userId' | 'updatedAt' | 'completedAs'>): Promise<PrescribedRun>
  /** With `onlyIfPending`, changes only a live pending row; null when no row changed. */
  updatePrescribedRun(userId: string, id: string, patch: PrescribedRunUpdate, opts?: { onlyIfPending?: boolean }): Promise<PrescribedRun | null>
  listActivityTypes(): Promise<ActivityType[]>
  createActivityType(data: { label: string; icon: string; isDistanceBased: boolean; sortOrder: number }): Promise<ActivityType>
  updateActivityType(id: string, patch: Partial<{ label: string; icon: string; isDistanceBased: boolean; sortOrder: number }>): Promise<ActivityType>
  /** RV-45: false when nothing matched. Still throws when the type is in use. */
  deleteActivityType(id: string): Promise<boolean>
  /** `source` is required, not optional: it decides the per-field rank merge in `source_map`.
   *  A caller left on a default would silently write rank-0 and win over the ring forever. */
  saveSleepSession(userId: string, session: Omit<SleepSession, 'id' | 'userId' | 'createdAt'>, source: HealthSource): Promise<void>
  /**
   * `options.onSwitchDayUnread` (#4548): called when the switch-day lookup that names the device of a
   * night with no provenance of its own failed. The nights are still returned as before (those rows
   * keep no device, as a lookup answering "no switch" gives), so a screen that only displays them
   * answers as it always did. A caller that STORES a value built on the nights passes it to withhold
   * the write (or throws from it to fail the read): the unnamed nights drop out of the per-device
   * baselines the Sleep Score and the HRV and resting-HR terms use.
   */
  listSleepSessions(userId: string, from: string, to: string, options?: { onSwitchDayUnread?: () => void }): Promise<SleepSession[]>
  /** #2752: every sleep_sessions id the server holds for the user, live or tombstoned, and the server
   *  time the list was read at. Read-only; the device uses it to find rows the server no longer has. */
  listSleepSessionIds(userId: string): Promise<{ asOf: Date; ids: string[] }>

  // TN-81 — the app's announced sleep verdict. `upsertSleepVerdict` is idempotent per
  // (user, date) and deliberately does NOT touch `response_state`: re-announcing the same night
  // must never erase the fact that he already answered it.
  getSleepVerdict(userId: string, date: string): Promise<SleepVerdictRecord | null>
  upsertSleepVerdict(userId: string, record: Omit<SleepVerdictRecord, 'responseState'>): Promise<void>
  setSleepVerdictResponse(userId: string, date: string, state: 'acknowledged' | 'corrected'): Promise<boolean>

  // #2105 — whether a day's readiness score was unusual. Same contract as the sleep verdict:
  // `upsertReadinessVerdict` is idempotent per (user, date) and never touches `response_state`.
  getReadinessVerdict(userId: string, date: string): Promise<ReadinessVerdictRecord | null>
  upsertReadinessVerdict(userId: string, record: Omit<ReadinessVerdictRecord, 'responseState'>): Promise<void>
  /** False only when no verdict was made for that day. A later, weaker answer leaves the row as it is
   *  and still returns true (#3982: rated > dismissed > none). */
  setReadinessVerdictResponse(userId: string, date: string, state: 'rated' | 'dismissed'): Promise<boolean>
  /** #3976: rewrites the day's verdict with a recomputed one ONLY while `response_state = 'none'`,
   *  in one statement. False when there is no row or it was already answered or dismissed. */
  refreshUnansweredReadinessVerdict(userId: string, record: Omit<ReadinessVerdictRecord, 'responseState'>): Promise<boolean>

  // #2377 — the shadow readiness model (`shadow_readiness`), computed beside the live score and
  // shown nowhere. Keyed (user, date, modelVersion): the upsert replaces only that version's own
  // row, so a new model version lands beside the old rows and never over them.
  upsertShadowReadiness(userId: string, record: ShadowReadinessRecord): Promise<void>
  /** Rows with `from <= date <= to` (`YYYY-MM-DD`), oldest first, then by model version; only
   *  `modelVersion` when given. Each carries `computedAt`. */
  getShadowReadiness(
    userId: string, from: string, to: string, modelVersion?: number,
  ): Promise<Array<ShadowReadinessRecord & { computedAt: Date }>>
  /** Q-519 — set (or clear, with `null`) the remembered bedtime on an existing night. Returns false
   *  when no session for that date exists; this never creates one. Read only by the bedtime
   *  estimate — see `docs/reviews/2026-08-26-manual-bedtime-write-audit.md` for why it is its own
   *  column rather than a `manual`-ranked write to `sleep_start`. */
  setManualSleepStart(userId: string, date: string, at: Date | null): Promise<boolean>
  /**
   * #2265 — mark (`at`) or unmark (`null`) the night the row `id` belongs to as partial. Covers every
   * live device row with that wake date. Returns that wake date so the caller can re-score the night
   * wherever it falls, and whether the mark actually changed (a repeat writes nothing and is
   * `changed: false`); `not_found` when `id` is not the caller's live device night.
   */
  setPartialNight(userId: string, id: string, at: Date | null): Promise<{ date: string; changed: boolean } | 'not_found'>
  /**
   * #2338 — store a night the user entered by hand (`manual_entry = true`). The natural key is
   * (user, wake date): a second entry for the same night EDITS the first, never adds a row, so a
   * replayed outbox mutation or a double-tapped save is a no-op. The row id is `night.id` when the
   * row is new (the device's local id, so the mirror stays one row) and the existing id otherwise.
   *
   * `shadowed` is true when a device night already covers it — the entry is kept, but every reader
   * uses the device night (`preferDeviceNights`). `id` is null only when a device row starts at the
   * very same instant: that row IS the night, measured, so nothing is stored. Throws on an id that
   * already belongs to another row.
   *
   * Issue 2606: entering a night again after it was REMOVED revives the removed row (its id kept,
   * `deleted_at` cleared) rather than adding a second one — matched by the payload's id, then by
   * wake date, then by start instant. A removed night is a state of (user, wake date), not a new
   * night, and the `(user_id, sleep_start)` unique key would refuse a fresh row at the same start.
   */
  saveManualSleepNight(userId: string, night: import('@trainingai/shared/health/manual-sleep').ManualSleepNight): Promise<{ id: string | null; shadowed: boolean }>
  /**
   * Issue 2606 — remove a night the user entered by hand: a SOFT delete (`deleted_at = now()`), so
   * the delta pull carries it to a device that has not synced. Only a row that is the caller's and
   * `manual_entry = true` can be removed; a night a device measured never can.
   *
   * - `removed`: this call tombstoned it.
   * - `already_removed`: it was already tombstoned (a replay, a double tap); nothing changed.
   * - `not_manual`: the caller's row, but a device night. Nothing changed.
   * - `not_found`: no such row for this user (another user's id reads the same).
   */
  deleteManualSleepNight(userId: string, id: string): Promise<'removed' | 'already_removed' | 'not_manual' | 'not_found'>
  listMoodLogs(userId: string, from: string, to: string): Promise<MoodLog[]>
  incrementWaterLog(userId: string, date: string, ml: number): Promise<void>
  /** Q-481 — the same increment, applied at most once per outbox mutation id. Returns false when
   *  this id was already applied (an at-least-once replay), which the caller counts as processed:
   *  it WAS processed, on an earlier delivery. */
  incrementWaterLogOnce(userId: string, date: string, ml: number, mutationId: string): Promise<boolean>
  getUserGoals(userId: string): Promise<UserGoals>
  updateUserGoals(userId: string, goals: Partial<UserGoals>): Promise<void>

  /** Q-392 — the server-authoritative preferences bag. Absent keys mean "never set"; the read
   *  sites keep their own defaults. */
  getUserPreferences(userId: string): Promise<UserPreferences>
  /** Merge a patch over the stored bag and return the merged result, so the caller never has to
   *  re-read. An explicit `null` clears a key. Merge, never replace — a device that only knows the
   *  keys it uses must not blank the ones another device set. */
  updateUserPreferences(userId: string, patch: Record<string, unknown>): Promise<UserPreferences>

  // ── Personal Records ───────────────────────────────────────────────────────
  getPersonalRecord(userId: string, exerciseName: string): Promise<{ estimated1rm: number } | null>
  // `upsertPersonalRecord` (unconditional, no IfBetter gate) is deliberately NOT on this
  // interface. It exists only inside the adapter, called by `reconcilePersonalRecord` after
  // it has derived the best value from the logs. Exposing it is what let a route rewrite a
  // personal record with a hand-typed number (Q-5).
  upsertExerciseEstimate(userId: string, exerciseName: string, estimated1rm: number): Promise<void>
  getExerciseEstimates(userId: string): Promise<{ exerciseName: string; estimated1rm: number }[]>
  /** `achievedAt` is when the set was done (the log's `loggedAt`), not when it uploaded (#3671). */
  /** `exerciseLogId` (#4021): the log the figure came from; the record is written under that log's current name, which a rename may have changed since the caller read it. A log that is deleted or not the caller's writes nothing and returns false (#4316). */
  upsertPersonalRecordIfBetter(userId: string, exerciseName: string, estimated1rm: number, achievedAt?: Date, exerciseLogId?: string): Promise<boolean>
  // Recompute the all-time PR for an exercise from surviving exercise_logs (excluding
  // deload sessions) — corrects PRs downward after an edit/delete.
  reconcilePersonalRecord(userId: string, exerciseName: string): Promise<void>
  /**
   * The log `reconcilePersonalRecord` would make the record, without writing it (#3801).
   * `excludeSessionIds` answers as if those sessions were already tombstoned (the #3802 dry run).
   */
  bestQualifyingPersonalRecord(userId: string, exerciseName: string, opts?: { excludeSessionIds?: string[] }): Promise<{ estimated1rm: number; loggedAt: Date } | null>
  listRecentPersonalRecords(userId: string, from: Date, to: Date): Promise<{ exerciseName: string; estimated1rm: number; achievedAt: Date; exerciseType: string | null }[]>
  // All-time best estimated1rm per exercise, keyed by exercise name.
  /** `forPlan` (#5102) leaves out what an empty workout set: every read a planned weight comes from passes it. */
  listPersonalRecords(userId: string, opts?: { forPlan?: boolean; exerciseNames?: readonly string[] }): Promise<Map<string, number>>
  // LB-95: every all-time record WITH the date it was achieved, newest first — for a surface that
  // must say when each value was read. `listPersonalRecords` drops the date and keeps its callers.
  /** The last set of every lift the person has logged, one row per logged name (#5035). */
  listLastSets(userId: string): Promise<{ name: string; loggedAt: Date; weightKg: number; reps: number; exerciseLogId: string; workoutSessionId: string }[]>
  listPersonalRecordsDated(userId: string): Promise<{ exerciseId: string | null; exerciseName: string; estimated1rm: number; achievedAt: Date; libraryEntryIsCustom: boolean }[]>
  // All-time max reps logged per exercise, keyed by exercise name.
  listMaxReps(userId: string): Promise<Map<string, number>>
  // Second-most-recent estimated 1RM per exercise, keyed by exercise name (for trend detection).
  /** The two most recent 1RM estimates per exercise, deloads excluded (PS-26). */
  /** `forPlan` (#5102) skips empty workouts. */
  listRecent1rm(userId: string, opts?: { forPlan?: boolean }): Promise<Map<string, { latest: number; previous?: number }>>
  listPrevious1rm(userId: string): Promise<Map<string, number>>

  // ── Data Tools ─────────────────────────────────────────────────────────────
  // Distinct exercise names the user has ever logged a set for.
  listLoggedExerciseNames(userId: string): Promise<string[]>
  // Distinct exercise names logged in workouts started at or after `from`, in the order the lifts
  // first appear (workout start, then logged order): `getWorkoutSessionsFrom`'s names without its rows (#4450).
  listExerciseNamesFrom(userId: string, from: Date): Promise<string[]>
  // Converts set weights mistakenly logged as lbs-but-labelled-kg back to true kg,
  // for every exercise_log strictly before `beforeDate` (in `tz`). Recalculates
  // estimated1rm/target80/volume/intensity per affected log and the per-exercise
  // personal record. `previewLbsToKgFix` computes the change without writing;
  // `applyLbsToKgFix` persists it inside a single transaction.
  previewLbsToKgFix(userId: string, exerciseNames: string[], beforeDate: string, tz?: string): Promise<UnitFixResult>
  applyLbsToKgFix(userId: string, exerciseNames: string[], beforeDate: string, tz?: string): Promise<UnitFixResult>

  // ── Queries ────────────────────────────────────────────────────────────────
  getFirstWorkoutDateForProgram(userId: string, programSessionIds: string[]): Promise<Date | null>
  getCalendarData(userId: string, year: number, month: number, timezone?: string): Promise<{ trainedDays: Record<string, string[]>; completedDays: Record<string, string[]>; activityDays: Record<string, string[]>; emptyOnlyDays?: Record<string, string[]>; emptyOnlyCompletedDays?: Record<string, string[]> }>
  // Rolling-window trained-day map (not month-aligned) for streak/week-strip
  // widgets that must not lose data at calendar-month boundaries.
  getRecentTrainedDays(userId: string, days: number, timezone?: string): Promise<{ trainedDays: Record<string, string[]>; emptyOnlyDays?: Record<string, string[]> }>
  /** Every local day the user trained, all history, `YYYY-MM-DD` ascending. Distinct days only —
   *  the collection fold (LB-60) spawns once per day and does not care which session it was, and a
   *  windowed read would replay a partial history into a wrong answer. */
  listTrainedDayKeys(userId: string, timezone?: string): Promise<string[]>
  /** `timezone` defaults to DEFAULT_TZ, which is right for the owner and wrong for anyone else —
   *  pass `session.user?.timezone` (LA-19). */
  getDayLog(userId: string, date: string, timezone?: string): Promise<WorkoutSession[]>
  // Lightweight alternative to getDayLog for "already logged today" checks —
  // single join, no nested exercises/sets.
  getDayExerciseNames(userId: string, date: string, timezone?: string): Promise<{ sessionId?: string; exerciseName: string }[]>
  // Lightweight alternative to getDayLog for the HR-chart "Workout" overlay band —
  // session-columns-only, no nested exercise/set trees. Excludes sessions with zero
  // logged exercises (abandoned starts) via an EXISTS check, matching getDayLog's
  // existing consumer-side filter.
  getDaySessionSummaries(userId: string, date: string, timezone?: string): Promise<{ sessionId?: string; sessionName: string; startedAt: Date; completedAt?: Date }[]>
  /** `to` is exclusive. */
  getWorkoutSessionsFrom(userId: string, from: Date, to?: Date): Promise<WorkoutSession[]>
  /** #4796. The caller's own finished workouts since `from`, each with its program's id (owner checked on both tables; deleted rows left out; ids and times only). Newest first, at most 500. */
  listFinishedSessionsByProgram(userId: string, from: Date): Promise<{ programId: string; programSessionId: string; completedAt: Date }[]>
  /** #4835. Library exercise ids (null for a custom or unlinked exercise) of one of the caller's own programs, by session and exercise position; null when it is not theirs. */
  programExerciseIds(userId: string, programId: string): Promise<{ sessions: { position: number; exercises: { position: number; exerciseId: string | null }[] }[] } | null>
  // Lightweight alternative to getWorkoutSessionsFrom for training-load aggregates —
  // sums exercise_logs.volume in SQL instead of hydrating full exercise/set_log trees.
  getSessionLoadsFrom(userId: string, from: Date, to?: Date): Promise<SessionLoad[]>
  // Each workout's id, times and total volume (#4338): `getWorkoutSessionsFrom`'s sessions without
  // the exercise and set rows, the volume summed in SQL in logged order so it equals the in-memory sum.
  getSessionVolumesFrom(userId: string, from: Date): Promise<SessionVolume[]>
  // The workouts' own columns the calorie budget reads and nothing under them (#4480): the rows
  // `getWorkoutSessionsFrom` returns for the same window, without the exercise and set tables.
  getBudgetWorkoutsFrom(userId: string, from: Date): Promise<BudgetWorkout[]>
  // Year-in-review aggregates — session/set/volume/minute totals and top-5
  // exercises by set count, each one grouped SQL query (no full-tree hydration).
  // `to` is optional and exclusive (the local midnight after the last day): a month window (#4625).
  getYearReviewTotals(userId: string, from: Date, to?: Date): Promise<YearReviewTotals>
  getYearReviewTopExercises(userId: string, from: Date, limit: number, to?: Date): Promise<YearReviewTopExercise[]>
  // programId optionally scopes to sessions belonging to that program only — used by the
  // ai_dynamic baseline auto-heal so a shared exercise name from a *different* program's
  // history can't skip a fresh cycle's AMRAP baseline week.
  getPrescriptionBasisBefore(userId: string, exerciseName: string, before: Date, excludeLogId?: string): Promise<number | null>
  /** `forPlan` (#5102) skips empty workouts: what a plan is built from, as against what was done last. */
  getLastExerciseLogsBatch(userId: string, exerciseNames: string[], programId?: string, opts?: { forPlan?: boolean }): Promise<Map<string, ExerciseLog>>
  /** Last non-deload 1RM per exercise — the prescription basis (Q-202). Distinct from the
   *  method above, which still returns the genuinely most recent log for display. */
  getLastRealOneRmBatch(userId: string, exerciseNames: string[], programId?: string): Promise<Map<string, LastRealOneRm>>
  /** Issue 2200: the same last non-deload 1RM, as it stood before `before` — the basis a past
   *  log's prescribed bars were computed from, for the server paths that are not sent it (a
   *  stranded replay, an edit). `excludeLogId` keeps a log from being its own basis. Null when
   *  no earlier real log exists. */
  getPrescriptionBasisBefore(userId: string, exerciseName: string, before: Date, excludeLogId?: string): Promise<number | null>
  getExerciseSummary(userId: string): Promise<ExerciseLog[]>
  // Exercise-history sheet: the last `limit` logs for one exercise, filtered in SQL
  // against idx_el_name_date_ws instead of hydrating N days of full session trees.
  getExerciseHistoryRows(userId: string, exerciseName: string, limit: number): Promise<ExerciseHistoryLogRow[]>

  // ── Exercise Library ───────────────────────────────────────────────────────
  listExerciseLibrary(): Promise<ExerciseLibraryEntry[]>
  // Lightweight projection for muscle-recovery, which only ever reads name/muscles.
  listExerciseMuscleMap(): Promise<Pick<ExerciseLibraryEntry, 'name' | 'muscles'>[]>
  // Lightweight projection for readers that key the catalogue by name to get its exercise type.
  listExerciseNameTypes(): Promise<Pick<ExerciseLibraryEntry, 'name' | 'exerciseType'>[]>
  /** Name and equipment only, in `listExerciseLibrary`'s order: the program-structure read of the Workouts tab needs nothing else. */
  listExerciseEquipment(): Promise<Pick<ExerciseLibraryEntry, 'name' | 'equipment'>[]>
  getExerciseType(exerciseName: string): Promise<ExerciseType>
  upsertExercise(entry: Omit<ExerciseLibraryEntry, 'id'> & { id?: string }): Promise<ExerciseLibraryEntry>
  /** True when a library entry with this name was removed. */
  deleteExercise(name: string): Promise<boolean>
  createExercise(entry: { name: string; muscles: MuscleAssignment[]; equipment: string[]; instructions?: string; createdBy: string; exerciseType?: ExerciseType }): Promise<ExerciseLibraryEntry>
  renameExercise(userId: string, id: string, newName: string): Promise<ExerciseLibraryEntry>
  // Admin-only edit that may rename the exercise (any library entry, regardless of
  // who created it). If `name` differs from the current name, cascades the rename
  // across session_exercises, exercise_logs, personal_records and exercise_gif_cache
  // (all keyed by exercise name) in the same transaction, so program references and
  // historical PRs/1RM history follow the exercise under its new name. Throws if
  // `name` collides with a different existing library entry.
  adminUpdateExercise(entry: { id: string; name: string; muscles: MuscleAssignment[]; equipment: string[]; instructions?: string; exerciseType?: ExerciseType }): Promise<ExerciseLibraryEntry>
  getExerciseMuscleAssignments(names: string[]): Promise<Record<string, MuscleAssignment[]>>
  getExerciseEquipment(names: string[]): Promise<Record<string, string[]>>
  /** name -> exercise_type, so a prompt can render a bodyweight 1RM as reps rather than kg (Q-19b). */
  getExerciseTypes(names: string[]): Promise<Record<string, string>>
  getTimingAuditData(userId: string, sinceDays: number): Promise<{
    sets: import('@trainingai/shared/workout/time-audit').TimingSetRow[]
    exercises: import('@trainingai/shared/workout/time-audit').TimingExerciseRow[]
    sessions: import('@trainingai/shared/workout/time-audit').TimingSessionRow[]
  }>

  // ── Mood ──────────────────────────────────────────────────────────────────
  getMoodLog(userId: string, date: string): Promise<import('@trainingai/shared/types/mood').MoodLog | null>
  /** `timezone` anchors the soreness-provenance window at local midnight (RV-62); callers pass the session tz. */
  saveMoodLog(userId: string, log: Omit<import('@trainingai/shared/types/mood').MoodLog, 'id' | 'userId' | 'createdAt'>, timezone?: string): Promise<import('@trainingai/shared/types/mood').MoodLog>

  // ── Day check-in (End of Day review) ────────────────────────────────────────
  getDayCheckin(userId: string, logDate: string, phase: string): Promise<import('@trainingai/shared/types/day-checkin').DayCheckin | null>
  listDayCheckins(userId: string, from: string, to: string, phase: string): Promise<import('@trainingai/shared/types/day-checkin').DayCheckin[]>
  /** Q-387 — `foodLoggingCompletedAt` is optional and LEFT ALONE when omitted: finishing a food log
   *  and filling in the evening check-in are separate acts on the same row, and this upsert
   *  overwrites every column it names. Pass `null` to undo; omit to preserve. */
  saveDayCheckin(userId: string, checkin: Omit<import('@trainingai/shared/types/day-checkin').DayCheckin, 'id' | 'userId' | 'createdAt' | 'updatedAt' | 'foodLoggingCompletedAt'> & { foodLoggingCompletedAt?: Date | null }, notGiven?: readonly import('@trainingai/shared/validation/day-checkin').DayCheckinColumn[]): Promise<import('@trainingai/shared/types/day-checkin').DayCheckin>

  // ── Blood panels ───────────────────────────────────────────────────────────
  /**
   * Save a panel and its results in one transaction (BF-1). Re-saving the same
   * `(user_id, collected_on, lab_name)` replaces its analytes rather than appending, so the
   * correct-then-save flow does not leave the pre-correction rows behind.
   */
  saveBloodPanel(userId: string, panel: BloodPanelInput): Promise<BloodPanel>
  /** Panels newest first, each with its analytes. */
  listBloodPanels(userId: string, limit?: number): Promise<BloodPanel[]>
  /** Soft-delete a panel. Scoped to the user; returns false when it is not theirs. */
  deleteBloodPanel(userId: string, panelId: string): Promise<boolean>

  // ── Rest days ──────────────────────────────────────────────────────────────
  /**
   * A rest day the user chose, as a stored fact rather than an inference from a gap (BF-84).
   *
   * `setRestDay(..., false)` tombstones rather than deleting — un-choosing is the undo for a
   * mistap that is now durable, and re-choosing resurrects the same row.
   */
  setRestDay(userId: string, date: string, resting: boolean): Promise<void>
  /** Whether this user chose to rest on this date. */
  isRestDayChosen(userId: string, date: string): Promise<boolean>
  /** RV-63 — dates with a recorded sleep duration. Narrow on purpose: a date, not the full-width row. */
  listSleepDayKeys(userId: string, from: string, to: string): Promise<string[]>
  /** PS-49 — the collection v2 faucets. Narrow on purpose (RV-63): a date, and steps where needed. */
  listStepTotals(userId: string, from: string, to: string): Promise<{ date: string; steps: number }[]>
  listFoodLogDayKeys(userId: string, from: string, to: string): Promise<string[]>
  listWeightDayKeys(userId: string, from: string, to: string): Promise<string[]>
  /** #2085 — live activity logs of the given types, counted per day, for the Rogue's bank. */
  listCardioSessionCounts(userId: string, from: string, to: string, activityTypes: readonly string[]): Promise<{ date: string; sessions: number }[]>
  /** The chosen rest days in `[from, to]`, ascending — dates only, `YYYY-MM-DD`. */
  listRestDays(userId: string, from: string, to: string): Promise<string[]>

  countWorkoutSessions(userId: string): Promise<number>

  // ── Nutrition ──────────────────────────────────────────────────────────────
  listMealTypes(userId: string): Promise<MealType[]>
    listMealLoggingStatuses(userId: string, date: string): Promise<{ mealTypeId: string; skipped: boolean; decisionId: string; explicit?: boolean }[]>
    /** `listMealLoggingStatuses` over `from`..`to` in one read, each row tagged with its `date`. */
    listMealLoggingStatusesRange(userId: string, from: string, to: string): Promise<{ date: string; mealTypeId: string; skipped: boolean; decisionId: string; explicit?: boolean }[]>
    ensureMealLoggingDay(userId: string, date: string): Promise<void>
    setMealLoggingStatus(userId: string, date: string, mealTypeId: string, skipped: boolean, decisionId: string): Promise<void>
    listMealLoggingCompleteness?(userId: string, from: string, to: string): Promise<{ date: string; complete: boolean; zeroIntake?: boolean; explicit?: boolean }[]>
  createMealType(userId: string, data: Omit<MealType, 'id' | 'userId' | 'createdAt'>): Promise<MealType>
  updateMealType(id: string, userId: string, data: Partial<Omit<MealType, 'id' | 'userId' | 'createdAt'>>): Promise<MealType>
  /** RV-45: false when nothing matched. Still throws MealTypeHasLogsError when logs reference it. */
  deleteMealType(id: string, userId: string): Promise<boolean>
  /** Live (non-soft-deleted) food logs pointing at a meal type — what the delete refusal reports (Q-412). */
  countLiveFoodLogsForMealType(userId: string, mealTypeId: string): Promise<number>
  /** Move every live log onto `toId`, re-stamping each one's eaten-at against the new window, then soft-delete `fromId`. One transaction (Q-412). */
  reassignAndDeleteMealType(userId: string, fromId: string, toId: string): Promise<{ moved: number }>
  /** True when every id was one of the user's live meal types and the order was applied. False
   *  applies nothing at all — see the implementation for why it is not best-effort. */
  reorderMealTypes(userId: string, orderedIds: string[]): Promise<boolean>
  seedDefaultMealTypes(userId: string): Promise<void>

  /** `reuseExisting` (BF-38) returns the user's existing identical row instead of writing a
   *  second one. Off by default because the default caller is the offline push, whose
   *  client-minted id is already referenced by a queued food_log — see the slice. */
  createFoodItem(userId: string, data: Omit<FoodItem, 'id' | 'userId' | 'createdAt'> & { id?: string }, opts?: { reuseExisting?: boolean }): Promise<FoodItem>
  searchFoodItems(userId: string, query: string): Promise<FoodItem[]>
  /** #3651. The live food with this exact barcode, newest first; at most one. */
  findFoodItemsByBarcode(userId: string, barcode: string): Promise<FoodItem[]>
  /** #3749. Live foods whose case- and whitespace-folded name is one of `names`, any source. */
  listFoodItemsByNames(userId: string, names: readonly string[]): Promise<FoodItem[]>
  /** One owned food item, or null for an unknown id and another user's id alike. */
  getFoodItemById(userId: string, id: string): Promise<FoodItem | null>
  listFoodItemPhotos(userId: string, ids: readonly string[]): Promise<{ id: string; imageDataUri: string | null }[]>
  /** #3476. Foods the look-alike merge retired since `since`, and fresh copies of their keepers. */
  listRetiredFoodItems(userId: string, since: Date): Promise<{ retired: { id: string; deletedAt: string }[]; keepers: FoodItem[] }>

  listFoodLogs(userId: string, date: string): Promise<FoodLogWithItem[]>
  listFoodLogsSummary(userId: string, from: string, to: string): Promise<{ date: string; calories: number; proteinG: number; carbsG: number; fatG: number }[]>
  listLatestMealTimes(userId: string, from: string, to: string): Promise<{ date: string; latestLoggedAt: Date }[]>
  /** #4738. Per window, the latest live food log eaten inside it (by `logged_at`), or null. Max 62 windows. */
  latestMealInWindows(userId: string, windows: { from: Date; to: Date }[]): Promise<(Date | null)[]>
  /** #4767. Per diary day, the first and last eaten time, the live meals and how many were backfilled (eaten time or write on another local day than the diary day). */
  foodAroundSessions(userId: string, spans: { startedAt: Date; endedAt: Date }[], tz: string, lookMs: number, proteinMs: number): Promise<{ minutesSinceFood: number | null; minutesToFood: number | null; proteinAfterG: number; foodsAfter: number; backfilled: number }[]>
  foodsBeforeSessions(userId: string, programSessionId: string, since: Date, count: number, tz: string, nearMs: number, farMs: number): Promise<{ workouts: number; logs: { workout: number; minutesBefore: number; quantity: number; backfilled: boolean; name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number }[] }>
  eatingWindowDays(userId: string, from: string, to: string, tz: string): Promise<{ date: string; firstAt: Date; lastAt: Date; meals: number; backfilled: number }[]>
  /** #4782. Per food item logged in the window: identity fields, fibre, summed quantity multiplier and live log count; plus the days with a live log. */
  /** #4913. Per local day the fibre, sugar, sodium and saturated-fat sums (NULL when no log had a value) with their value counts, and per day and meal slot the calories. Live logs of this user only. */
  nutrientDaysAndSlots(userId: string, from: string, to: string): Promise<{ days: DayNutrientRow[]; slots: SlotDayRow[] }>
  /** #5287. The newest server `updated_at` of the user's food logs for `date`, deleted ones included; null when it never had one. */
  getLatestFoodLogChange(userId: string, date: string): Promise<Date | null>
  foodItemTotals(userId: string, from: string, to: string, onlyDates?: readonly string[]): Promise<{ days: number; items: { name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number | null; quantity: number; logs: number }[] }>
  usualFoodLogs(userId: string, from: string, to: string, limit?: number): Promise<{ foods: { name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number; quantities: number[] }[]; meals: { name: string; proteins: number[] }[] }>
  // Per-day count of distinct *required* meal types logged, for the nutrition
  // adherence metric — pairs with computeAdherenceRatio in lib/nutrition/adherence.ts.
  getRequiredMealTypeLogDays(userId: string, from: string, to: string): Promise<{ requiredMealTypeCount: number; loggedByDay: { date: string; requiredMealTypesLogged: number }[] }>
  listRecentFoodItemsForMealType(userId: string, mealTypeId: string, limit: number): Promise<FoodItem[]>
  /** LB-18 — the same list without the meal-bucket filter. The owner asked for "all recently
   *  entered foods/meals" rather than what fits the current bracket. */
  listRecentFoodItems(userId: string, limit: number): Promise<FoodItem[]>
  createFoodLog(userId: string, data: Pick<FoodLog, 'date' | 'mealTypeId' | 'foodItemId' | 'quantityMultiplier'>
    & { id?: string; loggedAt?: Date; savedMealId?: string | null; mealGroupId?: string | null; mealGroupName?: string | null }): Promise<FoodLog>
  /** BF-39: `savedMealId` is optional and ownership-checked when present — a client-supplied row
   *  id gets the same treatment as the other two. */
  foodLogRefsValid(userId: string, mealTypeId: string, foodItemId: string, savedMealId?: string | null): Promise<boolean>
  updateFoodLog(id: string, userId: string, quantityMultiplier: number): Promise<FoodLog>
  /** RV-45: false when nothing matched. */
  deleteFoodLog(id: string, userId: string): Promise<boolean>

  listSavedMeals(userId: string): Promise<SavedMeal[]>
  /**
   * `imageDataUri`: omit to leave a stored thumbnail alone, `null` to remove it. Capped (Q-396).
   * `mealTypeIds` undefined = leave stored tags alone; `[]` = clear them (BF-11e).
   * Throws `SavedMealDeletedError` for an id the user has deleted (#4312).
   */
  createSavedMeal(userId: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], id?: string, servings?: number, imageDataUri?: string | null, mealTypeIds?: string[]): Promise<SavedMeal>
  updateSavedMeal(id: string, userId: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], servings?: number, imageDataUri?: string | null, mealTypeIds?: string[]): Promise<SavedMeal>
  /** RV-45: false when nothing matched. */
  deleteSavedMeal(id: string, userId: string): Promise<boolean>

  // ── Meal Plan (Q-186) ────────────────────────────────────────────────────────
  // Variants and meals carry no user_id; every write below proves ownership by joining back to
  // meal_plans (two levels deep for a meal) rather than trusting the id from the request.
  listMealPlans(userId: string): Promise<MealPlan[]>
  getMealPlan(id: string, userId: string): Promise<MealPlan | null>
  getActiveMealPlan(userId: string): Promise<MealPlan | null>
  createMealPlan(userId: string, input: CreateMealPlanInput): Promise<MealPlan>
  updateMealPlan(id: string, userId: string, input: UpdateMealPlanInput): Promise<MealPlan | null>
  setMealPlanActive(id: string, userId: string, active: boolean): Promise<MealPlan | null>
  /** Soft delete — a hard DELETE never reaches a device that has not synced. */
  deleteMealPlan(id: string, userId: string): Promise<boolean>
  getMealPlanMeal(mealId: string, userId: string): Promise<MealPlanMeal | null>
  updateMealPlanMeal(mealId: string, userId: string, input: UpdateMealInput): Promise<MealPlanMeal | null>
  /** Rebuild a plan's variants and meals after a meal-count or training-time change. */
  replaceMealPlanStructure(id: string, userId: string, input: ReplaceStructureInput): Promise<MealPlan | null>
  markMealPlanReviewed(id: string, userId: string): Promise<boolean>
  mealPlanNeedsReview(userId: string, days: number): Promise<boolean>
  /**
   * Record that a planned meal was NOT eaten on a day (Q-187 phase 2).
   *
   * Only declines are stored — "I ate it" is derivable from the food log, and storing both would be
   * two sources of truth for one fact. Returns null when the plan meal is not the caller's, which
   * the route answers as a 404 rather than revealing whether the id exists.
   */
  savePlanMealAnswer(userId: string, input: { id?: string; planMealId: string; logDate: string }): Promise<PlanMealAnswer | null>
  /** Undo a decline. Soft, so the reversal reaches a device that has not synced. */
  deletePlanMealAnswer(userId: string, planMealId: string, logDate: string): Promise<boolean>
  listPlanMealAnswers(userId: string, logDate: string): Promise<PlanMealAnswer[]>
  /** `listPlanMealAnswers` over `from`..`to` in one read; each answer carries its `logDate`. */
  listPlanMealAnswersRange(userId: string, from: string, to: string): Promise<PlanMealAnswer[]>
  /** BF-203a. Store estimates for one local day, never over an existing live answer. Returns how many were new. */
  upsertEstimatedAnswers(userId: string, logDate: string, estimates: readonly EstimateToStore[], basis: string): Promise<number>
  listDietaryRestrictions(): Promise<DietaryRestriction[]>
  listUserDietaryRestrictions(userId: string): Promise<UserDietaryRestriction[]>
  replaceUserDietaryRestrictions(userId: string, entries: { restrictionId: string; severity: DietarySeverity }[]): Promise<UserDietaryRestriction[]>

  getNutritionTargets(userId: string): Promise<NutritionTargets | null>
  upsertNutritionTargets(userId: string, data: NutritionTargetsInput): Promise<NutritionTargets>

  // ── Goal Recommendations ───────────────────────────────────────────────────
  createGoalRecommendation(userId: string, data: Omit<GoalRecommendation, 'id' | 'userId' | 'createdAt' | 'status' | 'appliedAt' | 'dismissedAt'>): Promise<GoalRecommendation>
  getGoalRecommendation(userId: string, id: string): Promise<GoalRecommendation | null>
  updateGoalRecommendationStatus(userId: string, id: string, status: 'applied' | 'dismissed'): Promise<void>

  // ── Friends ────────────────────────────────────────────────────────────────
  listFriendships(userId: string): Promise<Friendship[]>
  sendFriendRequest(requesterId: string, emailOrCode: string): Promise<Friendship>
  acceptFriendRequest(friendshipId: string, userId: string): Promise<Friendship>
  declineFriendRequest(friendshipId: string, userId: string): Promise<void>
  removeFriend(friendshipId: string, userId: string): Promise<void>
  getFriendIds(userId: string): Promise<string[]>
  /** #4680: react to a friend's record or finished session; 404 for anything the feed would not show. */
  addFriendReaction(viewerId: string, body: AddReactionBody): Promise<{ created: boolean; reaction: { id: string; eventKind: ReactionEventKind; eventId: string; kind: ReactionKind; createdAt: string } }>
  /** Take back your own reaction (a tombstone); 404 when it is not yours or already gone. */
  removeFriendReaction(viewerId: string, reactionId: string): Promise<void>
  /** Reactions the caller gave and received between current friends, optionally after `since`. */
  listFriendReactions(viewerId: string, since: string | null): Promise<FriendReactionList>
  /** Reactions on the caller's own events made after `since` (all when null). */
  countUnseenFriendReactions(viewerId: string, since: string | null): Promise<{ count: number; asOf: string }>
  /** #4694: start a 7-day challenge and invite accepted friends; 404 when any invitee is not one. */
  createFriendChallenge(creatorId: string, body: CreateChallengeBody): Promise<{ id: string }>
  /** Answer or leave a challenge; 404 for anything that is not the caller's to answer. */
  acceptFriendChallenge(viewerId: string, challengeId: string): Promise<void>
  declineFriendChallenge(viewerId: string, challengeId: string): Promise<void>
  leaveFriendChallenge(viewerId: string, challengeId: string): Promise<void>
  cancelFriendChallenge(viewerId: string, challengeId: string): Promise<void>
  /** Invites, running and recently ended challenges the caller is in. */
  listFriendChallenges(viewerId: string): Promise<FriendChallengeList>
  /** One challenge's scoreboard, for an accepted member; 404 for anyone else. */
  getFriendChallengeScoreboard(viewerId: string, challengeId: string): Promise<FriendChallengeScoreboard | TeamWeekScoreboard>
  /**
   * The saved meals of the other end of `friendshipId`, or `null` — one answer for every refusal
   * (no such friendship, not mine, still pending, friend has not opted in), so a caller cannot tell
   * them apart.
   */
  listFriendSavedMeals(friendshipId: string, viewerId: string): Promise<SavedMeal[] | null>
  updateEquippedTitle(userId: string, titleId: string | null): Promise<void>
  /** The pinned trophy ids saved on the account; null when nothing is pinned. */
  getTrophyPins(userId: string): Promise<string[] | null>
  /** Save the pinned trophy ids (null clears them). False when the user row does not exist. */
  updateTrophyPins(userId: string, pins: string[] | null): Promise<boolean>

  // ── Trainer role (#2300) ───────────────────────────────────────────────────
  requestTrainee(trainerId: string, emailOrCode: string): Promise<void>
  acceptTrainer(relationshipId: string, traineeId: string): Promise<TrainerRelationship>
  revokeTrainerRelationship(relationshipId: string, userId: string): Promise<TrainerRelationship>
  listTrainerRelationships(userId: string): Promise<TrainerRelationships>
  /** #4943: per id, whether a relationship the viewer's phone holds notes for is still on. */
  heldRelationshipStates(userId: string, held: HeldRelationship[]): Promise<HeldRelationshipState[]>
  /** Id of the ACCEPTED relationship in which `trainerId` trains `traineeId`, else null. Read from the table every call. */
  acceptedTrainerRelationshipId(trainerId: string, traineeId: string): Promise<string | null>
  /** #4877: the link that lets `senderId` send `receiverId` a program (a trainer link, else a programs link between friends), else null. */
  programSendLink(senderId: string, receiverId: string): Promise<{ id: string; kind: LinkKind } | null>
  requestProgramLink(senderId: string, friendId: string): Promise<void>
  acceptProgramLink(linkId: string, userId: string): Promise<ProgramLink>
  revokeProgramLink(linkId: string, userId: string): Promise<ProgramLink>
  listProgramLinks(userId: string): Promise<ProgramLinks>
  listProgramsSentByFriends(userId: string): Promise<FriendProgramAssignment[]>
  assignProgramToTrainee(trainerId: string, traineeId: string, program: AssignProgramBody['program']): Promise<{ assignmentId: string; program: Program; via: LinkKind }>
  listProgramsAssignedBy(trainerId: string, traineeId: string): Promise<AssignedProgramSummary[]>
  listProgramsAssignedTo(traineeId: string): Promise<ReceivedProgramAssignment[]>

  // ── Seasons ────────────────────────────────────────────────────────────────
  listSeasonsWithResults(userId: string): Promise<Season[]>

  /** BF-41 / BF-2: a DEXA scan. Upserts on `(userId, scannedOn)` — the same day is a correction,
   *  not a second scan — and replaces the region rows wholesale in the same transaction. */
  saveDexaScan(userId: string, input: DexaScanInput): Promise<void>
  getLatestDexaScan(userId: string): Promise<DexaScanRow | null>
  listDexaScans(userId: string): Promise<DexaScanRow[]>
  /** The body-fat correction for one instrument, DERIVED from the rows that already hold both
   *  halves — `dexa_scans` and `body_metrics` — rather than from a stored pair table. A stored pair
   *  would be a stored counter, and it would drift the moment either side were re-entered. `null`
   *  when the instrument has no pair, which reads as "uncorrected", never as a zero offset. */
  getBodyFatCalibration(userId: string, source?: string): Promise<BodyFatCalibration | null>

  /** BF-33: clinically measured RMR. `saveMeasuredRmr` upserts on (user, date) so re-entering a
   *  test corrects it, while a later test is a new row beside the first. */
  saveMeasuredRmr(userId: string, input: MeasuredRmrInput): Promise<void>
  getLatestMeasuredRmr(userId: string): Promise<MeasuredRmrRow | null>
  listMeasuredRmr(userId: string): Promise<MeasuredRmrRow[]>

  // ── Sync ───────────────────────────────────────────────────────────────────
  // windowDays: number = recent floor (default 90); null = full history (restore path), honouring `since`.
  getSyncDelta(userId: string, since: Date, windowDays?: number | null, pageLimit?: number): Promise<SyncDelta>;
  pushMutations(userId: string, mutations: IncomingMutation[]): Promise<PushResult>;

  // ── Feedback ───────────────────────────────────────────────────────────────
  createFeedback(userId: string, data: { type: string; title: string; description?: string | null; screenshotData?: string | null }): Promise<void>
  listFeedback(): Promise<{ id: string; type: string; title: string; description: string | null; screenshotData: string | null; createdAt: string; userEmail: string; userName: string | null }[]>
  deleteFeedback(id: string): Promise<void>
  countFeedback(): Promise<number>

  // ── Error events ─────────────────────────────────────────────────────────────
  /** BF-19 — one row per page load, written best-effort from `POST /api/app-load`. Prunes at 14
   *  days on write: this is the highest-volume observability table in the app. */
  insertAppLoadMetric(m: {
    userId: string; route: string; totalMs: number; cold: boolean
    responseStartMs?: number | null; domContentMs?: number | null; buildId?: string | null
  }): Promise<void>
  insertErrorEvent(event: { userId: string | null; source: 'client' | 'server'; message: string; stack?: string | null; url?: string | null; userAgent?: string | null }): Promise<void>
  listErrorEvents(limit: number): Promise<{ id: string; source: string; message: string; stack: string | null; url: string | null; userAgent: string | null; createdAt: string; userEmail: string | null }[]>

  // ── AI call observability (ai_call_log) ──────────────────────────────────────
  insertAiCallLog(row: AiCallLogInput): Promise<void>
  getAiCallUsageSummary(sinceHours: number, windowSeconds: number, bucketHours: number): Promise<AiCallUsageSummary>

  // ── Direct-BLE raw ring samples (Phase 3+4) ──────────────────────────────────
  insertOuraRawSamples(userId: string, rows: OuraRawSampleInput[]): Promise<number>
  getOuraRawSampleSummary(userId: string): Promise<OuraRawSampleSummary>
  /** Recent raw rows for the given event tags, newest-first by ring clock — the
   *  frame-dump diagnostic for cracking undecoded tags (all frames, not the
   *  inspector's newest-per-tag). Empty tags returns []. */
  getOuraRawSamplesByTags(userId: string, tags: number[], limit: number): Promise<OuraRawSampleRow[]>
  /** Decoded raw samples for the given tags over the last `days`, ordered by measured_at ASC.
   *  Windowed on the ingest-stamped measured_at (no anchor math) — feeds the admin device-metrics
   *  compute-on-read route. Rows with a null decoded/measured_at are excluded. */
  /** `caller` is named in the slow raw-read log (#2247). */
  getOuraRawSamplesForTags(userId: string, tags: number[], days: number, caller?: string): Promise<OuraRawSampleRow[]>
  /** TN-56: raw frames by tag and ring-clock range, across both tiers (hot and packed). Read-only,
   *  for the admin replay; the rollup reads through its own IO. */
  readOuraRawFrames(userId: string, q: import('./postgres/slices/oura-raw-frames').RawFrameQuery): Promise<import('./postgres/slices/oura-raw-frames').RawFrameRow[]>
  /** oura_heartrate rows in a wall-clock window, filtered by source ('ble' = ring, 'chest_strap' =
   *  Polar H10, 'oura_cloud'). The still-period resting-HR read (#3302) uses it for 'oura_cloud'. */
  getOuraHeartrateBySource(userId: string, source: string, from: Date, to: Date): Promise<{ timestamp: Date; bpm: number }[]>
  /** Stored daytime-stress buckets, for the body-battery stress-day route (PS-15). */
  getOuraDaytimeStressBuckets(userId: string, from: Date, to: Date): Promise<{ bucketMid: Date; level: number }[]>
  /** Daytime skin-temperature (0x46/0x69 → temps_c) and MET (0x50 → met) samples in a wall-clock
   *  window, for the daytime-stress engine. Empty when the ring has no clock anchor. */
  getOuraDaytimeSignals(userId: string, from: Date, to: Date): Promise<{
    temp: { tsMs: number; valueC: number }[]
    met: { tsMs: number; value: number }[]
    /** #2115 v4: wall-clock instants of the ring's `0x72` sleep-motion frames (rung 2b of `MET/min`). */
    still: number[]
    /** #2781: the ring's `0x47` motion events, each with its low-intensity value (rung 2a of `MET/min`). */
    motion: { tsMs: number; lowIntensity: number }[]
  }>
  /** Persist one live keepalive battery poll (migration 133) — fine-grained drain telemetry
   *  captured only while the app holds the BLE link. measured_at is server-stamped. */
  insertOuraBatteryPoll(userId: string, percent: number, charging: boolean | null): Promise<void>
  getOuraBatteryPolls(userId: string, from: Date, to: Date): Promise<Array<{ tsMs: number; percent: number; charging: boolean | null }>>
  /** #2469. One row of the ring link's connect/drop/connected-time counters. `recorded_at` is
   *  server-stamped. Read through `claude_ro.oura_ble_link_stats`; nothing in the app reads it. */
  insertOuraLinkStats(userId: string, stats: OuraLinkStatsWrite): Promise<void>
  /** #2478. Insert walk-detection funnel events for `userId`, ignoring any (detection, kind) the
   *  user already has, so a retried batch is a no-op. Returns how many rows were new. Read through
   *  `claude_ro.detection_events`; nothing in the app reads it. */
  insertDetectionEvents(userId: string, events: DetectionEventWrite[]): Promise<number>
  /** TN-54. One row per chest-strap connection attempt or state change (migration 278). The
   *  service knew all of this already and kept it in memory, so a strap that died was
   *  indistinguishable from one that was not worn. `recordedAt` is server-stamped. */
  insertStrapStatus(userId: string, status: StrapStatusWrite): Promise<void>
  /** The newest row, which is the one that answers "was the strap reachable last night". Null
   *  when the device has never reported — which is itself the pre-TN-54 state, not an error. */
  getLatestStrapStatus(userId: string): Promise<StrapStatusRow | null>
  /** The recent series behind that latest row, newest first. */
  listStrapStatus(userId: string, since: Date, limit: number): Promise<StrapStatusRow[]>
  /** Re-run the event decoders over stored body_hex (new/fixed decoders backfill
   *  retroactively without re-syncing the ring). Returns scan/update counts. */
  /** `restamped` counts rows whose `measured_at` actually CHANGED. It must fall to ~0 on a second
   *  pass — a non-zero count on an unchanged anchor means the write guard has regressed, and this
   *  table's indexes bloat by ~4 entries per needless row (Q-46). */
  redecodeOuraRawSamples(userId: string): Promise<{ scanned: number; updated: number; restamped: number }>
  /** Roll decoded raw samples up into body_metrics + sleep_sessions for the
   *  ring-clock window [sinceDs, +∞) (pass 0 to aggregate everything). */
  /** `sinceDs`: narrow the read window to the span an ingest touched. Omit to re-derive the whole
   *  35-day window — the caller must do that at least once per process before it starts narrowing,
   *  or a batch ingested before this process started could never be rolled up (Q-213). */
  aggregateOuraRawSamples(userId: string, timezone: string, opts?: { debugDate?: string; disableNeuralStager?: boolean; fullHistory?: boolean; dumpOnly?: boolean; sinceDs?: number }): Promise<OuraRawAggregateResult>
  /** Issue 2236: add the daytime-stress buckets that history never got. Add-only (never deletes or
   *  changes a bucket, skips days that already have buckets), one transaction that rolls back unless
   *  rows written equal rows planned. `dryRun: true` computes and returns the plan, writing nothing. */
  backfillDaytimeStressBuckets(userId: string, timezone: string, opts: { dryRun: boolean }): Promise<import('@/lib/oura-ble/stress-backfill').StressBackfillReport>
  /** Latest ring-clock anchor for the user (one row per epoch; newest wins). Used to
   *  convert wall-clock time to ring deciseconds for callers with no ring ds of their
   *  own (e.g. the accel-only live step tester). */
  getOuraClockAnchor(userId: string): Promise<{ id: number; anchorDs: number; anchorUtc: Date } | null>
  /** Every clock-anchor observation, oldest ds first (migration 161). A ds resolves against
   *  the observation nearest *it*, which bounds the lag to one drain interval instead of
   *  "time since the last sync" — see `resolveDsToMs` in lib/oura-ble/clock.ts. */
  getOuraClockAnchors(userId: string): Promise<import('@/lib/oura-ble/clock').ClockAnchor[]>
  /** Each epoch's robust clock offset, aggregated in the database — what a caller needs when it
   *  only converts timestamps, rather than the whole anchor log (RV-182 ②). */
  getOuraClockOffsets(userId: string): Promise<import('@/lib/oura-ble/clock').ClockOffsets>
  /** How far in wall-clock time the BLE rollup's derivation has reached — the rollup watermark
   *  resolved through the clock anchors, or null when no watermark applies to the current epoch.
   *  A night ending within `PROVISIONAL_COVERAGE_MARGIN_MS` of this can still grow (BF-83); see
   *  lib/sleep/provisional.ts for why this is the rollup's reach and not the raw table's. */
  getSleepCoverageEnd(userId: string): Promise<Date | null>
  /** The BLE rollup's persisted watermark, epoch included. Q-91-followup: a client that has just
   *  seen a drain finish polls this to learn the rollup actually ran before invalidating caches. */
  getOuraRollupState(userId: string): Promise<{ lastRolledDs: number; epoch: number } | null>
  /** Store (or idempotently re-confirm) a live-counted step window — Tier 2 of the step
   *  orchestration plan. ON CONFLICT (user_id, start_ds) DO UPDATE, so a client retry of
   *  the same window is a no-op rather than a duplicate. */
  upsertStepLiveWindow(userId: string, window: { startDs: number; endDs: number; steps: number; source?: string }): Promise<StepLiveWindow>
  /** Store a raw accel-magnitude chunk from the continuous daytime capture (already
   *  gait-counted by the caller). ON CONFLICT (user_id, started_at) DO NOTHING —
   *  `inserted: false` means a client retry of an already-stored chunk. Also prunes the
   *  user's chunks older than 7 days (no cron layer; ingest-time housekeeping). */
  insertOuraAccelChunk(userId: string, chunk: { startedAt: Date; sampleRate: number; magnitudes: number[]; steps: number }): Promise<{ inserted: boolean }>

  // ── Injuries ───────────────────────────────────────────────────────────────
  listInjuries(userId: string): Promise<import('@trainingai/shared/types/injury').Injury[]>
  createInjury(userId: string, data: Omit<import('@trainingai/shared/types/injury').Injury, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<import('@trainingai/shared/types/injury').Injury>
  /** #4426: the Coach's rule for an area that already has an active injury; see the adapter. */
  logActiveInjury(userId: string, data: { muscleName: string; severity: import('@trainingai/shared/types/injury').Injury['severity']; notes?: string | null; startedDate: string }): Promise<{ injury: import('@trainingai/shared/types/injury').Injury; created: boolean }>
  updateInjuryOneActivePerArea(id: string, userId: string, data: Partial<Omit<import('@trainingai/shared/types/injury').Injury, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>): Promise<{ ok: true; injury: import('@trainingai/shared/types/injury').Injury } | { ok: false; conflictingId: string; conflictingArea: string }>
  updateInjury(id: string, userId: string, data: Partial<Omit<import('@trainingai/shared/types/injury').Injury, 'id' | 'userId' | 'createdAt' | 'updatedAt'>>): Promise<import('@trainingai/shared/types/injury').Injury>
  /** RV-45: false when nothing matched. */
  deleteInjury(id: string, userId: string): Promise<boolean>
  /** #4426: whether an injury with this id exists under an account other than `userId` (a sync push's refusal). */
  injuryOwnedByAnotherAccount(id: string, userId: string): Promise<boolean>

  // ── Supplements ────────────────────────────────────────────────────────────
  listSupplements(userId: string, date: string): Promise<import('@trainingai/shared/types/supplement').SupplementWithStatus[]>
  createSupplement(userId: string, data: Omit<import('@trainingai/shared/types/supplement').Supplement, 'id' | 'userId' | 'createdAt'> & { id?: string }): Promise<import('@trainingai/shared/types/supplement').Supplement>
  updateSupplement(id: string, userId: string, data: Partial<Omit<import('@trainingai/shared/types/supplement').Supplement, 'id' | 'userId' | 'createdAt'>>): Promise<import('@trainingai/shared/types/supplement').Supplement>
  /** RV-45: false when nothing matched, so the route can 404 rather than confirm a no-op delete. */
  deleteSupplement(id: string, userId: string): Promise<boolean>
  /** `dose` is what was actually taken (BF-3). Omit it and the definition's CURRENT dose is
   *  stamped — right for the web route, wrong for a mutation queued offline and drained after a
   *  titration, which is why the sync engine fills it from the local row. */
  logSupplement(supplementId: string, userId: string, date: string, dose?: Partial<import('@trainingai/shared/types/supplement').SupplementDose>): Promise<void>

  // ── Supplement vials (OR-102a) ─────────────────────────────────────────────
  /** Every vial for one supplement, newest first. */
  listSupplementVials(userId: string, supplementId: string): Promise<import('@trainingai/shared/types/supplement').SupplementVial[]>
  /** The sticky default the log screen offers — the newest un-deleted vial, or null. */
  currentSupplementVial(userId: string, supplementId: string): Promise<import('@trainingai/shared/types/supplement').SupplementVial | null>
  createSupplementVial(userId: string, data: Omit<import('@trainingai/shared/types/supplement').SupplementVial, 'id' | 'userId' | 'createdAt'>): Promise<import('@trainingai/shared/types/supplement').SupplementVial>
  updateSupplementVial(id: string, userId: string, patch: Partial<Omit<import('@trainingai/shared/types/supplement').SupplementVial, 'id' | 'userId' | 'supplementId' | 'createdAt'>>): Promise<import('@trainingai/shared/types/supplement').SupplementVial>
  /** True when a vial was removed. Editing or deleting a vial never touches logs stamped from it. */
  deleteSupplementVial(id: string, userId: string): Promise<boolean>
  /** One supplement's live contributions on one local date, manual split from food-derived.
   *  Throws NotFoundError when the supplement is not the user's. */
  getSupplementDayLog(userId: string, supplementId: string, date: string): Promise<import('@trainingai/shared/types/supplement').SupplementDayLog>
  listSupplementLogsInRange(userId: string, supplementId: string, from: string, to: string): Promise<import('@trainingai/shared/types/supplement').SupplementLogReadbackRow[]>
  /** #4648: each supplement-day with a live dose in [from, to], whatever state the supplement is in now. */
  listSupplementDaysTakenInRange(userId: string, from: string, to: string): Promise<Array<{ supplementId: string; logDate: string }>>
  /** #4766: local days in [from, to] with a rated set / a tapped answer, as counts. Owner-scoped, deleted rows left out. */
  countRatedSetAndFeltDays(userId: string, from: string, to: string, tz: string): Promise<{ ratedSetDays: number; feltDays: number }>
  /** RV-45: false when nothing matched. */
  unlogSupplement(supplementId: string, userId: string, date: string): Promise<boolean>
  /** TN-46: administered doses of VIAL-DOSED supplements in [from, to]. The dose is the log's own
   *  `amount`/`unit`, never `supplements.dose` (the vial). Vial-dosed only, so a daily oral
   *  supplement does not annotate every day. */
  listDoseEvents(userId: string, from: string, to: string): Promise<import('@trainingai/shared/health/dose-context').DoseEvent[]>
  /** #2185: live manual ticks in [from, to] with a `takenAt` (ISO) and an amount — the candidates
   *  for the dose rows on Home's timeline. */
  listTimedDoses(userId: string, from: string, to: string): Promise<{
    supplementId: string; date: string; amount: number; unit: string | null; takenAt: string
  }[]>
  /** #2184: every live dose log of ANY supplement in [from, to] (null amounts kept), and the
   *  definitions whose `stoppedOn` falls in it — the inputs to the maintenance dose-change caveat. */
  listDoseHistory(userId: string, from: string, to: string): Promise<{
    /** `takenAt` (issue 2152) is an ISO instant, or null for a dose logged before the column existed. */
    logs: (import('@trainingai/shared/health/dose-change-caveat').DoseLogEntry & { takenAt: string | null })[]
    courses: import('@trainingai/shared/health/dose-change-caveat').SupplementCourse[]
  }>

  // ── AI Periodization ───────────────────────────────────────────────────────
  getSessionPeriodization(userId: string, programSessionId: string): Promise<SessionPeriodization | null>
  // Creates the row if it doesn't exist yet; otherwise returns the existing row unchanged.
  /** `read: true` from a READ path: the insert waits at most the read wait for a conflicting uncommitted insert. */
  ensureSessionPeriodization(userId: string, programSessionId: string, mode?: { read?: boolean }): Promise<SessionPeriodization>
  setBaselineComplete(userId: string, programSessionId: string, baseline1rm: Record<string, Baseline1rmEntry>, mode?: { read?: boolean }): Promise<SessionPeriodization>
  /** BF-131 — the per-exercise 1RM a completed session already wrote, for the baseline hop. */
  getSessionExercise1rms(userId: string, workoutSessionId: string): Promise<{ exerciseName: string; estimated1rm: number }[]>
  /** BF-131 — merge measured anchors in, completing the phase only when every exercise has one. */
  recordBaselineAnchors(userId: string, programSessionId: string, anchors: Record<string, Baseline1rmEntry>, complete: boolean, keepStored?: boolean): Promise<SessionPeriodization | null>
  /** BF-143: undo a baseline auto-completed from personal records. Null when nothing matched. */
  revertAutoAdoptedBaseline(userId: string, programSessionId: string): Promise<SessionPeriodization | null>
  advancePhase(userId: string, programSessionId: string, newPhase: PeriodizationPhase): Promise<SessionPeriodization>
  /** #3876: end a finished deload, only while the row is still the deload that started at
   *  `deloadStartedAt`; leaves the slot 'consumed'. False when another call moved it first. */
  exitDeload(userId: string, programSessionId: string, newPhase: PeriodizationPhase, deloadStartedAt: Date): Promise<boolean>
  /** #3766: move the whole program the session belongs to (every session type, one start). */
  /** With `expected`, a program that has moved since the caller read it is left as it is. With `expected.finishMarker`
   *  (#4137), also when a workout of this session type finished after it. */
  advanceProgramPhase(userId: string, programSessionId: string, newPhase: PeriodizationPhase, expected?: { phase: PeriodizationPhase; phaseStartedAt: Date; finishMarker?: string | null }): Promise<SessionPeriodization>
  /** #3766: put every phased row of the program on one phase and start (the switch-over, and moves).
   *  False when `opts.expect` no longer held and nothing was written. */
  setProgramPhase(userId: string, programId: string, phase: PeriodizationPhase, startedAt: Date, pendingTransition: PendingTransition | null, opts?: import('@trainingai/shared/ai-periodization/program-phase').ProgramMoveOptions): Promise<boolean>
  /** #3766: write on every phased row the scheduled move `decide` works out from the locked rows
   *  (the program's mark, or the switch-over's wait); null writes nothing. */
  setProgramPendingTransition(userId: string, programId: string, decide: import('@trainingai/shared/ai-periodization/program-phase').DecidePending, mode?: { read?: boolean }): Promise<void>
  /** #3766: re-align a program on one phase whose rows have come to disagree, to the target `decide`
   *  works out from the locked rows. */
  realignProgramPhase(userId: string, programId: string, decide: import('@trainingai/shared/ai-periodization/program-phase').DecideTarget, mode?: { read?: boolean }): Promise<void>
  /** #3766: completed sessions of the program since `since`, the input to training weeks. */
  listProgramCompletions(userId: string, programId: string, since: Date): Promise<import('@trainingai/shared/ai-periodization/program-phase').ProgramCompletion[]>
  /** #3766: every raw model phase answer of these session types since `since`, with when it was given. */
  listModelPhaseAnswers(userId: string, programSessionIds: string[], since: Date): Promise<import('@trainingai/shared/ai-periodization/program-phase').PhaseAnswer[]>
  /** `status` is written atomically with the prescription — see the slice for why (Q-54). With
   *  `generatedFor`, stored only while the slot is still in that phase and start (#3766), and while
   *  the session's structure stamp still matches when one is given (#3895); false if not. */
  storePrescription(userId: string, programSessionId: string, prescription: AiPrescription, expiresAt: Date, status?: PrescriptionStatus, generatedFor?: import('@trainingai/shared/types/ai-periodization').PrescriptionGeneratedFor, mode?: { read?: boolean }): Promise<boolean>
  /** #4007: `storePrescription` that stores the plan for the lift preferences in force when it commits. Under the per-user
   *  lift-write lock, in one transaction, the lifts' preferences and check-in holds are read again and compared with
   *  `guard.stamp` (`liftPreferencesStamp`); when they moved, `guard.restate` (no model call) gives the plan restated for them,
   *  and that plan is stored before the lock is released. Answers whether the row was stored and the plan it holds. A failed
   *  re-read or a wait past the lock's bound throws (`BusyError`) with nothing written. Optional: a repository without it stores as before. */
  storePrescriptionForCurrentPreferences?(userId: string, programSessionId: string, prescription: AiPrescription, expiresAt: Date, status: PrescriptionStatus, generatedFor: import('@trainingai/shared/types/ai-periodization').PrescriptionGeneratedFor | undefined, guard: {
    names: string[]; weekStart: string; stamp: string
    /** What is stored for a plan (the generation's derived extras added); the answer is the plan without them. */
    finalize: (plan: AiPrescription) => AiPrescription
    restate: (current: { prefs: Map<string, import('@trainingai/shared/ai-periodization/lift-preference').LiftPreference>; held: string[] }) => AiPrescription
  }): Promise<{ stored: boolean; prescription: AiPrescription }>
  /** #3895: a stamp of what the session's plan is made from (budget and live exercises), read at a
   *  generation's start and re-checked by `storePrescription`. Null when the session is not the user's. */
  getSessionStructureStamp(userId: string, programSessionId: string): Promise<string | null>
  /** #3927: the active program and the session's structure stamp, read from one snapshot. A plan built
   *  from this program is then stored only while the session is still the one it was built from; read
   *  apart, a change and its undo landing between the two reads stored a plan made for the changed session. */
  getActiveProgramWithStructureStamp(userId: string, programSessionId: string): Promise<{ program: Program | null; structure: string | null
    /** #4113: the session type's latest finished workout's server `updated_at`, from the program's and the structure stamp's snapshot; the signals the model reads come afterwards (`PrescriptionGeneratedFor.finishMarker`). Absent: not read. */
    finishMarker?: string | null }>
  /** BF-199 Phase 1. Evidence only: nothing reads it to decide anything. */
  recordPrescriptionShadow(userId: string, programSessionId: string, shadow: import('@trainingai/shared/ai-periodization/prescription-shadow').PrescriptionShadow): Promise<void>
  clearProgramPrescriptions(userId: string, programId: string): Promise<void>
  updatePrescriptionStatus(userId: string, programSessionId: string, status: PrescriptionStatus): Promise<void>
  /** #3900 review (C): the session types with a workout under way (started since `since`, not finished,
   *  a set logged), whatever its local date. Optional: without it generation treats none as under way. */
  listUnfinishedLoggedSessions?(userId: string, lastSetSince: Date): Promise<string[]>
  /** #3900 review (H): bring a plan stored `pending` before #3900 under the AI plan's rule, only while it
   *  is still that plan (`pending`, generated at `generatedAt`). True when it wrote. */
  adoptPendingPrescription?(userId: string, programSessionId: string, generatedAt: Date, status: PrescriptionStatus, expiresAt: Date): Promise<boolean>
  /** #3766: void one session's stored plan so the next open regenerates it. */
  voidSessionPrescription(userId: string, programSessionId: string, mode?: { read?: boolean }): Promise<void>
  updatePrescriptionExercisesCache(userId: string, programSessionId: string, prescription: AiPrescription): Promise<void>
  /** #3890: replace the stored plan only while it is still exactly `before`. True when it wrote.
   *  Optional: a repository without it serves stored plans as they are (no check-in hold). */
  replacePrescriptionIfUnchanged?(userId: string, programSessionId: string, before: AiPrescription, after: AiPrescription): Promise<boolean>
  storePendingTransition(userId: string, programSessionId: string, transition: PendingTransition | null): Promise<void>
  /** The finish's increment: reads the workout as stored and counts it by the one rule (see `reconcileSessionsInPhase`). */
  incrementSessionsInPhase(userId: string, programSessionId: string, workoutSessionId: string): Promise<void>
  setLastSessionRanPrescription(userId: string, programSessionId: string, ranPrescription: boolean, startedAt?: Date): Promise<void>

  // `program_volume_targets` has no user_id column, so these take the userId and scope through
  // `programs` themselves rather than trusting the caller to have checked (Q-174).
  listVolumeTargets(userId: string, programId: string): Promise<ProgramVolumeTarget[]>
  replaceVolumeTargets(userId: string, programId: string, targets: { muscleGroup: string; targetSetsPerWeek: number }[]): Promise<void>

  getWorkoutSessionProgramSessionId(userId: string, workoutSessionId: string): Promise<string | null>
  /** BF-144: has this program session been trained since `since`? Keyed on the id link, not names. */
  wasProgramSessionTrainedSince(userId: string, programSessionId: string, since: Date): Promise<boolean>
  getRecentSessionsOfType(userId: string, programSessionId: string, limit: number): Promise<Array<{
    id: string; startedAt: Date; completedAt: Date | null; sessionName: string; pausedSec?: number | null
  }>>
  /** #4597: the newest completed (live) workout's completion time per program session; a session with none is absent. */
  getLastCompletedWorkoutBySession(userId: string, programSessionIds: string[]): Promise<Map<string, Date>>
  getSetLogsForSessions(workoutSessionIds: string[]): Promise<Array<{
    workoutSessionId: string; exerciseName: string; setNumber: number;
    rpe: number | null; reps: number; intensityPct: number | null; setTimeSec: number | null
    /** #3800: the reps the app asked for on this set, written when it was logged. Null on a freeform
     *  or extra set, and on rows logged before the column existed. */
    plannedReps?: number | null
    /** #2253: `rated` or the untouched pre-fill (`expected`); null before #2450 and with no RPE. */
    rpeSource?: import('@trainingai/shared/workout/rpe-source').RpeSource | null
  }>>
  /** #4061: for each of these lifts (keyed by the name passed), the stored "How did it feel?" answer on its
   *  latest log among these workout sessions; id match first, then the name. A lift with no log is absent.
   *  Owner-scoped, read only. Optional: a repository without it reads as no answer. */
  getLatestExerciseEfforts?(userId: string, workoutSessionIds: string[], exerciseNames: string[]): Promise<Map<string, import('@trainingai/shared/ai-periodization/autoregulation').LatestEffortAnswer>>
  /** #3893: the session read's inputs for the user's workouts started in `[from, to)`, oldest first. Read only. */
  getSessionReadLogs(userId: string, from: Date, to: Date): Promise<import('@trainingai/shared/ai-periodization/session-read').SessionReadLog[]>
  /** #3890: of these session lifts, the ones the saved weekly check-in for the week starting `weekStart`
   *  (its `applies_week_start`) answered "Heavy" for. Optional: a repository without it holds nothing. */
  listCheckinHeldLifts?(userId: string, weekStart: string, exerciseNames: string[]): Promise<Set<string>>
  /** #3890: the shorter session (minutes) the saved weekly check-in for the week starting `weekStart`
   *  asked for, or null. Optional: a repository without it changes no budget. */
  getCheckinSessionBudgetMin?(userId: string, weekStart: string): Promise<number | null>
  /** #3896: the user's live lift preferences for these lifts, keyed by the name passed; id match first,
   *  then the name. One query, owner-scoped. Clears an expired one-shot (`ONE_SHOT_TTL_DAYS`) as it reads.
   *  #3890: with `checkinWeekStart`, a lift the saved weekly check-in for that week answered "Heavy" for
   *  is returned with `checkinHeld: true` (a row of its own, if it has no preference), in the same query. */
  listExercisePreferences(userId: string, exerciseNames: string[], opts?: { checkinWeekStart?: string }): Promise<Map<string, import('@trainingai/shared/ai-periodization/lift-preference').LiftPreferenceRow>>
  /** #3896: consume a lift's one-shot in one conditional write, only while the row's `one_shot_set_at`
   *  is the value the log's plan carried (`servedSetAt`). True only for the call that cleared it. */
  consumeLiftOneShot(userId: string, exerciseName: string, servedSetAt: Date): Promise<boolean>
  getSetTimingRows(userId: string, exerciseNames: string[], opts?: { sinceDays?: number }): Promise<import('@trainingai/shared/workout/time-profile').TimingRow[]>
  getExercise1rmHistory(userId: string, exerciseNames: string[], tz: string, windowDays?: number, opts?: { forPlan?: boolean }): Promise<Record<string, { date: string; rm: number }[]>>
  getWeeklySetsByMuscleGroup(userId: string, programId: string, weekStart: string, weekEnd: string, tz: string): Promise<Record<string, number>>
  /** Weighted sets per muscle over an arbitrary span, across every programme (LB-111). `to` is inclusive. */
  getSetsByMuscleInWindow(userId: string, from: string, to: string, tz: string): Promise<Record<string, number>>
  getFinishedSetsByMusclePeriod(userId: string, from: string, to: string, tz: string, group: 'week' | 'month'): Promise<{ muscle: string; periodStart: string; sets: number }[]>
  /** Tonnage per canonical muscle per 7-day week anchored on `from`, by local `logged_at` date (#2420). `to` is inclusive. */
  getMuscleTonnageByWeek(userId: string, from: string, to: string, tz: string): Promise<{ muscle: string; weekStart: string; tonnageKg: number }[]>
  listSessionPeriodizationForProgram(userId: string, programId: string): Promise<SessionPeriodization[]>
  reconcileSessionsInPhase(userId: string, programId: string): Promise<void>
  reconcileUserStats(userId: string): Promise<void>

  // ── Oura Ring ──────────────────────────────────────────────────────────────
  upsertOuraDaily(userId: string, rows: OuraDailyRow[], source: HealthSource): Promise<void>
  getOuraDaily(userId: string, startDate: string, endDate: string): Promise<OuraDailyRow[]>
  /** The app's own derived scores for one local day (`oura_daily_derived`), or null if never
   *  scored. Never reads `oura_daily`'s frozen Cloud columns. One query — safe on a per-day screen. */
  getDerivedScoresForDay(userId: string, day: string): Promise<{ sleepScore: number | null; readinessScore: number | null; activityScore: number | null } | null>
  getLatestOuraCloudVitals(userId: string): Promise<{ date: string; vo2Max: number | null; vo2MaxDate: string | null; vascularAge: number | null; vascularAgeDate: string | null } | null>
  /** Newest `measured_at` across the user's BLE raw samples — the ring's freshness truth. */
  getLatestOuraBleMeasuredAt(userId: string): Promise<Date | null>
  /** Has the ring ever reported? Answers "is it connected" without needing a resolvable clock
   *  anchor — see the note on the implementation for why those are different questions. */
  hasOuraBleSamples(userId: string): Promise<boolean>
  /** Issue 2613. Whether the user has strap or Health Connect data since `since`; one EXISTS each. */
  getRecentSourceFacts(userId: string, since: Date): Promise<{ strapHeartRate: boolean; healthConnectHeartRate: boolean; healthConnectIntervals: boolean }>
  /** Q-314 — the owner declares a deliberate ring re-key; the next ingest batch opens the epoch.
   *  Idempotent: declaring twice returns the pending one rather than queueing a second. */
  declareOuraRekey(userId: string, note: string | null): Promise<{ id: number; declaredAt: Date; alreadyPending: boolean }>
  getPendingRekeyDeclaration(userId: string): Promise<{ id: number; declaredAt: Date } | null>
  consumeRekeyDeclaration(id: number, epoch: number): Promise<void>
  cancelPendingRekeyDeclaration(userId: string): Promise<boolean>

  /** Q-535 — a redecode runs off the request. One in-flight job per user; `startRedecodeJob`
   *  returns the running one rather than starting a second, with `refused: true` when that run
   *  would not write what `opts` asks for (issue 2383: a run never follows one that would not write what it asks for, as a stress backfill never follows a plain redecode). */
  startRedecodeJob(userId: string, opts: Record<string, unknown>): Promise<{ job: import('./postgres/slices/oura').RedecodeJob; alreadyRunning: boolean; refused: boolean }>
  getRedecodeJob(userId: string, id: number): Promise<import('./postgres/slices/oura').RedecodeJob | null>
  getLatestRedecodeJob(userId: string): Promise<import('./postgres/slices/oura').RedecodeJob | null>
  finishRedecodeJob(id: number, result: Record<string, unknown> | null, error: string | null): Promise<void>
  /** Closes a job whose process died mid-run — otherwise the one-at-a-time index blocks every
   *  future redecode forever. */
  reapStaleRedecodeJobs(userId: string): Promise<number>

  // #2381 — the agent action log (`agent_action_log`). Append-only: a run is started, finished once,
  // and read. There is no update or delete, and the table's trigger refuses both. Not user-scoped:
  // `targetUserId` is the account a job ran on (null = global), set by admin-only routes.
  /** Records a run as `running`. `parameters` is redacted (`redactActionParameters`) on the way in. */
  startAgentAction(input: import('./postgres/slices/agent-actions').StartAgentActionInput): Promise<import('./postgres/slices/agent-actions').AgentActionRecord>
  /** Finishes a running run. Null when no such row exists or it has already finished; a finished
   *  row never changes again. */
  finishAgentAction(id: string, result: import('./postgres/slices/agent-actions').FinishAgentActionInput): Promise<import('./postgres/slices/agent-actions').AgentActionRecord | null>
  getAgentAction(id: string): Promise<import('./postgres/slices/agent-actions').AgentActionRecord | null>
  /** Newest first; default 50 rows, at most 500. */
  listAgentActions(filter?: import('./postgres/slices/agent-actions').ListAgentActionsFilter): Promise<import('./postgres/slices/agent-actions').AgentActionRecord[]>
  /** #3077: Oura's sessions on local days `[startDay, endDay]` (`oura_sessions`). */
  listOuraSessions(userId: string, startDay: string, endDay: string): Promise<{ ouraId: string; sessionType: string | null; mood: string | null; startDatetime: Date | null; endDatetime: Date | null }[]>

  // ── Body Battery (daily snapshots for model tuning) ──────────────────────────
  // ── Colmi R09 ring, LEARNING MODE (PS-8) ────────────────────────────────────────────────
  // Separate from every scoring input by construction. See migration 231's header: ranking a
  // source protects writes, and every scoring read is source-blind, so isolation has to come from
  // the data never entering those tables.
  insertColmiReadings(userId: string, rows: import('./postgres/slices/colmi').ColmiReadingInput[]): Promise<number>
  /** The archival write — raw frames before decoding. Never pruned; see the table's comment. */
  insertColmiRawFrames(userId: string, rows: import('./postgres/slices/colmi').ColmiRawFrameInput[]): Promise<number>
  insertColmiSleepSegments(userId: string, rows: import('./postgres/slices/colmi').ColmiSleepSegmentInput[]): Promise<number>
  getColmiReadings(userId: string, kinds: import('./postgres/slices/colmi').ColmiReadingKind[], from: Date, to: Date): Promise<{ kind: string; measuredAt: Date; localDate: string; value: number; valueHigh: number | null }[]>
  getColmiSleepSegments(userId: string, fromDate: string, toDate: string): Promise<{ localDate: string; startedAt: Date; endedAt: Date; stage: number; minutes: number }[]>
  getColmiLatestReadingAt(userId: string): Promise<Date | null>

  /** `false` when the TN-20 guard kept the stored day instead. */
  /** `asOf` is when the row's inputs were read; a write older than the stored row's is refused (#3925). */
  upsertBodyBatteryDaily(userId: string, row: BodyBatteryDailyRow, asOf?: Date): Promise<boolean>
  markBodyBatterySettled(userId: string, date: string, asOf: Date): Promise<void>
  listBodyBatteryDaysToSettle(userId: string, tz: string, from: string, before: string, recheckBefore: Date): Promise<string[]>
  getBodyBatteryHistory(userId: string, startDate: string, endDate: string): Promise<BodyBatteryDailyRow[]>
  /** #3079: a `readiness` anchor goes back to provisional, so the next read re-chooses it. */
  releaseBodyBatteryAnchor(userId: string, date: string): Promise<boolean>
  upsertOuraSleep(userId: string, sessions: OuraSleepUpsertRow[], source: HealthSource): Promise<void>
  /** #2859: Oura Cloud sleep periods (`oura_cloud`), keyed by Oura's id; a period another row already
   *  covers is skipped, never duplicated. */
  upsertOuraCloudSleep(userId: string, sessions: OuraSleepUpsertRow[]): Promise<{ written: number; skippedOverlap: number; yielded?: number; movedFrom?: string[] }>
  /** #2859: tombstones Cloud sleep periods Oura reports deleted. Never a manual or ring night. */
  tombstoneOuraCloudSleep(userId: string, ouraIds: string[], opts?: { keepPeriodType?: boolean }): Promise<number>
  /** #3080: sets each touched day's HRV and resting HR from its main Oura period, or clears Oura's. */
  /** `overnightHrv: false` (#3374) stores no new overnight figure on the touched days: a figure that still
   *  matches its series stays, a stale one goes, and a recent day left without one may be owed a Sleep Score (`markOvernightHrvOwed`). */
  syncOuraMainSleepBodyMetrics(userId: string, touched: { days: string[]; ouraIds: string[] }, opts?: { overnightHrv?: boolean }): Promise<{ written: number; cleared: number }>
  /** #3374: stores our overnight HRV for every past night that has a series and none yet, before a sync
   *  writes or scores a night, then scores the days an earlier failure left owed. The caller holds
   *  `withOuraSleepWriteLock`. False when the fill failed: the sync then stores no new figure. */
  fillOvernightHrv(userId: string): Promise<boolean>
  /** #3099: wake dates that hold a tombstoned Oura Cloud night (a night window in `tz`, never a nap). */
  listDeletedOuraCloudSleepDates(userId: string, from: string, to: string, tz: string): Promise<string[]>
  /** #3079: runs `run` as the only Oura sleep write (and its night re-score) for this user, across
   *  requests and replicas. */
  withOuraSleepWriteLock<T>(userId: string, run: () => Promise<T>): Promise<T>
  /** #2859: Oura Cloud workouts, keyed by Oura's id; `reviewed` is kept. Returns rows written. */
  upsertOuraWorkouts(userId: string, rows: import('./postgres/slices/oura').OuraWorkoutUpsertRow[]): Promise<number>
  /** #3087: tombstones workouts deleted in the Oura app; never a hard delete. Returns rows newly tombstoned. */
  tombstoneOuraWorkouts(userId: string, ids: string[]): Promise<number>
  /** #3087: tombstones the workouts on `from`..`to` that Oura's full list for those days no longer has. */
  tombstoneOuraWorkoutsAbsent(userId: string, range: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date }): Promise<number>
  /** #2859: Oura Cloud's HR series (`oura_cloud`). Never displaces or duplicates a ring or strap row. */
  upsertOuraCloudHeartrate(userId: string, rows: { timestamp: Date; bpm: number; context?: string | null }[], tz: string): Promise<OuraCloudHeartrateWrite>
  /** #2982: Oura's sleep periods as sent (series, hypnograms, flags); read by no screen. Returns rows written. */
  upsertOuraCloudSleepPeriods(userId: string, rows: import('./postgres/slices/oura').OuraCloudSleepPeriodRow[]): Promise<number>
  /** #2982: Oura's per-day series, goals, contributors and stress label; sets only the fields each row carries. */
  upsertOuraCloudDaily(userId: string, rows: import('./postgres/slices/oura').OuraCloudDailyRow[]): Promise<number>
  /** #3905: Oura's stored readiness contributors per day in `[from, to]`, for the webhook's duplicate check. */
  getOuraCloudReadinessContributors(userId: string, from: string, to: string): Promise<{ date: string; readinessContributors: Record<string, number | null> | null }[]>
  /** #2985: Oura's stored MET series and 5-minute activity class per day, for the MET cascade. */
  getOuraCloudActivitySeries(userId: string, from: string, to: string): Promise<import('./postgres/slices/oura').OuraCloudActivitySeries[]>
  /** #3597: every per-minute movement series for the days in `[from, to]`, from each connector that
   *  declares `perMinuteMovement`, already in the generic shape. A source's day may start before
   *  local midnight, so a caller wanting a local day asks from the day before. */
  getPerMinuteMovementSeries(userId: string, from: string, to: string): Promise<import('@trainingai/shared/health/per-minute-movement').MovementIntervalSeries[]>
  /** #3875: every connector's activity sessions filed under a day in `[from, to]`, in the generic shape (connector guide §3d), newest day first. */
  getSourceActivitySessions(userId: string, range: { from: string; to: string }): Promise<import('@trainingai/shared/health/activity-sessions').SourceActivitySession[]>
  /** #3079: when each day's Oura MET series last changed; days without MET are left out. */
  getOuraCloudMetChangedAt(userId: string, from: string, to: string): Promise<{ date: string; changedAt: Date }[]>
  /** #2982: Oura's sessions (breathing, meditation …) with their series and mood. */
  upsertOuraSessions(userId: string, rows: import('./postgres/slices/oura').OuraSessionRow[]): Promise<number>
  /** #3153: tombstones sessions deleted in the Oura app; never a hard delete. Returns rows newly tombstoned. */
  tombstoneOuraSessions(userId: string, ids: string[]): Promise<number>
  /** #3153: tombstones the sessions on `from`..`to` that Oura's full list for those days no longer has. */
  tombstoneOuraSessionsAbsent(userId: string, range: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date }): Promise<number>
  /** #3898: a source's day tags (connector guide §3i); a tag deleted at the source and sent again is live again.
   *  A writer of a list read earlier passes `readStartedAt`: a row deleted since stays deleted. */
  upsertSourceDayTags(userId: string, source: string, rows: import('./postgres/slices/source-notes').SourceDayTagRow[], generations: import('./postgres/slices/source-notes').TagGenerations, readStartedAt?: Date): Promise<number>
  /** #3898: a source's rest periods (connector guide §3h). */
  upsertSourceRestPeriods(userId: string, source: string, rows: import('./postgres/slices/source-notes').SourceRestPeriodRow[], readStartedAt?: Date): Promise<number>
  /** #3898: tombstones tags the source deleted; never a hard delete. */
  tombstoneSourceDayTags(userId: string, source: string, sourceRecordIds: string[]): Promise<number>
  /** #3898: tombstones rest periods the source deleted; never a hard delete. */
  tombstoneSourceRestPeriods(userId: string, source: string, sourceRecordIds: string[]): Promise<number>
  /** #3898: tombstones tags the source's full list for those days no longer has. */
  tombstoneSourceDayTagsAbsent(userId: string, source: string, range: import('./postgres/slices/source-notes').AbsentSourceRecords): Promise<number>
  /** #3898: the same for rest periods. */
  tombstoneSourceRestPeriodsAbsent(userId: string, source: string, range: import('./postgres/slices/source-notes').AbsentSourceRecords): Promise<number>
  /** #2895: the newest `oura_cloud` HR point at or after `since`; where the next Cloud HR read starts. */
  getLatestOuraCloudHeartrateAt(userId: string, since: Date): Promise<Date | null>
  /** #3069: the newest `oura_cloud` ring-battery reading at or after `since`; where the next Cloud read starts. */
  getLatestOuraCloudBatteryAt(userId: string, since: Date): Promise<Date | null>
  /** #3069: Oura Cloud battery readings into `oura_ble_battery_poll` as source `oura_cloud`; a stored instant is skipped. Returns rows inserted. */
  insertOuraCloudBatteryReadings(userId: string, readings: { measuredAt: Date; percent: number; charging: boolean | null }[]): Promise<number>
  /** #3069: every ring-battery reading in a window, Bluetooth and Oura Cloud together, oldest first. */
  getRingBatteryReadings(userId: string, from: Date, to: Date): Promise<Array<{ tsMs: number; percent: number; charging: boolean | null }>>
  upsertOuraHeartrate(userId: string, rows: { timestamp: Date; bpm: number; source: string | null }[]): Promise<void>
  /** A platform aggregator's (Health Connect's) HR series into the shared HR table. Never displaces
   *  a device row at the same timestamp; device rows win at read time (#2168). `tz` dates the
   *  zone-minutes cache invalidation. */
  upsertAggregatorHeartrate(userId: string, rows: { timestamp: Date; bpm: number }[], source: HealthSource, tz: string): Promise<void>
  /** Drops the cached `daily_zone_minutes` rows on or after `fromDay` ('YYYY-MM-DD', the user's day),
   *  so they are recomputed on the next read. A heart-rate writer that rewrites or adds rows for a
   *  PAST day calls this, because a day cached before that data arrived keeps its old split for good
   *  (#2439). The rollup and the aggregator upsert do it inline; the chest-strap route uses this.
   *  Never drops a day past HR retention in `tz`: it can't be recomputed (#2828 N1). */
  dropZoneMinutesFrom(userId: string, fromDay: string, tz: string): Promise<void>
  /** #3850. Drops the cached zone-minutes days a workout session's windows fall on, read as stored
   *  now (tombstones included), plus any `spans` the session had before a write moved its times. Call
   *  after a write commits. Never past HR retention. */
  dropZoneMinutesForWorkoutSessions(userId: string, sessionIds: readonly string[], spans?: readonly { startedAt: Date; completedAt: Date | null }[], tz?: string): Promise<void>
  /** #3850. Drops the cached zone-minutes days an activity log dated on each of `dates` is read for
   *  (its day and the next). Pass the dates the row had before and after the write. Both take the
   *  user's `tz` where the caller has it, saving a read (#3862). "Drop" marks the day stale; the row
   *  stays, so a read racing the write can't cache the old split back. */
  dropZoneMinutesForActivityDates(userId: string, dates: readonly (string | null | undefined)[], tz?: string): Promise<void>
  /** #2462. Health Connect steps / active kcal per record and cadence per sample, upserted by
   *  `(kind, recordId, startAt)` so a re-read window is idempotent. Returns rows written after the
   *  in-batch collapse. Overlap between apps is kept and resolved by the reader. */
  upsertHealthConnectIntervals(userId: string, rows: readonly HealthConnectIntervalRow[]): Promise<number>
  /** #2462. One kind's rows starting in [from, to), oldest first, overlap NOT resolved. */
  getHealthConnectIntervals(userId: string, kind: HealthConnectIntervalKind, from: Date, to: Date): Promise<HealthConnectIntervalRow[]>
  getNativeMovementIntervals?(userId: string, kind: 'steps' | 'active_kcal', from: Date, to: Date): Promise<HealthConnectIntervalRow[]>
  /** issue 2169. The oldest local calendar day the user's "Import more history" run has reached
   *  (YYYY-MM-DD), or null when they have never run it. */
  getHealthConnectHistoryOldest(userId: string): Promise<string | null>
  /** issue 2169. Record that history is imported back to `date`. Only ever moves the stored day
   *  OLDER: a repeated or late call with a newer day leaves it alone. Returns the day now stored. */
  advanceHealthConnectHistoryOldest(userId: string, date: string): Promise<string>
  getHrForWindow(userId: string, from: Date, to: Date): Promise<{ timestamp: Date; bpm: number; source: string | null }[]>
  /** The corroboration-gated observed HR profile for a window, aggregated in the database — the
   *  same answer as `computeObservedHr` over `getHrForWindow`'s rows, without materialising them
   *  (RV-181). With `tz`, the same answer with the part of the window before the user's local
   *  midnight worked out once a day rather than on every call (#3774); pass it whenever the window
   *  ends at "now" or is fixed for the day.
   *  With `expectedMax`, `max` follows the two-day rule instead (#5236): readings above it count only
   *  when two local days in the window each have enough of them (`observedHrFromCounts`). */
  getObservedHrProfile(userId: string, from: Date, to: Date, tz?: string, expectedMax?: number): Promise<ObservedHrProfile>
  /** Each finished local day's fifth-highest reading from `fromDay` up to, not including,
   *  `beforeDay`, over the merged series `getObservedHrProfile` reads (#5279). No entry for a day
   *  with no heart rate. */
  getDailyHrPeaks(userId: string, fromDay: string, beforeDay: string, tz: string): Promise<{ date: string; peak: number | null }[]>
  /** Per-day time-in-HR-zone (seconds per zone) over a local-date range, reconcile-on-read cached
   *  in daily_zone_minutes. `today` is always recomputed (partial day). Server-derived, not synced. */
  getZoneMinutesRange(
    userId: string, fromDay: string, toDay: string, tz: string,
    profile: { maxHr: number; restingHr: number },
  ): Promise<{ day: string; seconds: [number, number, number, number, number] }[]>
  insertRrIntervals(userId: string, rows: { at: Date; rrMs: number }[]): Promise<void>
  getRrForWindow(userId: string, from: Date, to: Date): Promise<{ at: Date; rrMs: number }[]>
  /** D5 — own daytime-HRV: the user's fitted per-user regression, or null before the first
   *  successful refit (cold start — caller falls back to no daytime-stress contribution). */
  getDaytimeHrvModel(userId: string): Promise<DaytimeHrvModelRow | null>
  upsertDaytimeHrvModel(userId: string, model: {
    intercept: number; hrCoef: number; tempCoef: number; residualStd: number; nSamples: number
  }): Promise<void>
  // Per-workout HR summary snapshot (H-3 / Lever W) — durable Tier-2 record that outlives the
  // 180d oura_heartrate / 90d rr_intervals prunes.
  upsertWorkoutHrStats(userId: string, sessionId: string, stats: WorkoutHrStatsInput): Promise<void>
  getWorkoutHrStats(userId: string, sessionId: string): Promise<WorkoutHrStatsRow | null>
  /** #3775: `workout_hr_stats.hr_dense` when stored, else the live verdict; null with nothing to judge. */
  getWorkoutHrDensity(userId: string, sessionId: string): Promise<boolean | null>
  /** `sessionId → avgBpm` for the sessions that have one (Q-421). Absent = no usable HR. */
  getAvgBpmBySession(userId: string, sessionIds: string[]): Promise<Map<string, number>>
  listSessionsMissingHrStats(userId: string, since: Date, limit: number): Promise<{ id: string; startedAt: Date; completedAt: Date | null }[]>
  /** Completed sessions whose HR window overlaps `[from, to]`, oldest first (#3078: re-attribute after late HR). */
  listCompletedSessionsOverlapping(userId: string, from: Date, to: Date, limit: number): Promise<{ id: string; startedAt: Date; completedAt: Date | null }[]>
  // Per-SET HR metric snapshot (migration 139) — durable per-set record for per-exercise HR trends,
  // sibling of workout_hr_stats. getSetDetailsForSession feeds the formula; the rest persist/read it.
  getSetDetailsForSession(userId: string, workoutSessionId: string): Promise<import('@trainingai/shared/workout/set-hr-stats').RichSetMarker[]>
  upsertSetHrStats(userId: string, workoutSessionId: string, rows: import('@trainingai/shared/workout/set-hr-stats').SetHrRow[]): Promise<void>
  getSetHrStatsForSession(userId: string, workoutSessionId: string): Promise<SetHrStatsRow[]>
  getSetHrStatsForExercise(userId: string, opts: { exerciseId?: string | null; exerciseName?: string; since: Date }): Promise<SetHrStatsRow[]>
  getSetHrStatsSince(userId: string, since: Date, limit?: number): Promise<SetHrStatsRow[]>
  listSessionsMissingSetHrStats(userId: string, since: Date, limit: number): Promise<{ id: string; startedAt: Date; completedAt: Date | null }[]>
  /** #2457 backfill work-list: every stored per-set row's HRR60 inputs, oldest first. */
  listSetHrStatsForHrr1Backfill(userId: string): Promise<{ setLogId: string; workoutSessionId: string; loggedAt: Date | null; setEndMs: number | null; hrr1Bpm: number | null; restAdequate: boolean | null; drop30s: number | null; drop60s: number | null; drop90s: number | null; drop120s: number | null }[]>
  /** #2457: set `hrr1_bpm` / `rest_adequate` as given (null clears); all-or-nothing, throws on a count mismatch. */
  writeSetHrr1(userId: string, updates: readonly { setLogId: string; hrr1Bpm: number | null; restAdequate: boolean | null; drop30s: number | null; drop60s: number | null; drop90s: number | null; drop120s: number | null }[]): Promise<number>
  getOuraWorkouts(userId: string, opts: { unreviewed?: boolean; from?: string; to?: string; timezone?: string }): Promise<{
    id: string; day: string; activity: string; startDatetime: Date; endDatetime: Date;
    calories: number | null; distanceM: number | null; intensity: string | null;
    source: string | null; reviewed: boolean;
  }[]>
  getSetTimestampsForSession(userId: string, workoutSessionId: string): Promise<{ exerciseName: string; setNumber: number; setStartMs: number | null; setEndMs: number | null; loggedAt: Date | null }[]>
  markHrSynced(userId: string, workoutSessionId: string): Promise<void>
  getUnsyncedHrSessionsForDay(userId: string, day: string, timezone?: string): Promise<{ id: string; startedAt: Date; completedAt: Date | null }[]>
  getUnsyncedHrSessions(userId: string, from: Date, to: Date): Promise<{ id: string; startedAt: Date; completedAt: Date | null }[]>
  getWorkoutSessionById(userId: string, id: string): Promise<{ id: string; startedAt: Date; completedAt: Date | null } | null>
  /** #5206: true for this user's workout that is deleted and was never finished. */
  isDeletedUnfinishedWorkout(userId: string, id: string): Promise<boolean>
  // Full session detail (exercises + sets) for a single workout session — used by the
  // post-session recap, which needs the same hydrated shape as getWorkoutSessionsFrom
  // but scoped to one id instead of a whole window.
  getWorkoutSessionDetail(userId: string, id: string): Promise<WorkoutSession | null>

  // ── Oura BLE Phase 5 — per-night daily summary + rolling personal baselines ───
  // Full replace per user: the baseline EMAs are replayed sequentially from all
  // available nights on every rollup pass (same derive-don't-drift pattern as the
  // sleep/HR-series rollup steps), so the whole table is deleted and reinserted.
  replaceOuraDailySummary(userId: string, rows: OuraDailySummaryRow[]): Promise<void>
  // Window-scoped single-row upsert (Phase-2 A1): the offline-sync push path writes one pushed
  // night in place without the full delete+reinsert (which would wipe history on every push).
  upsertOuraDailySummary(userId: string, rows: OuraDailySummaryRow[]): Promise<void>
  getOuraDailySummary(userId: string, from: string, to: string): Promise<OuraDailySummaryRow[]>
  /**
   * #3075 stage 2, #3610: recovery-index hours per wake date, computed from each connector's overnight
   * heart-rate series (for Oura, the main period's 5-minute series), each labelled with its source.
   */
  getOvernightRecoveryHours(userId: string, dates: string[], tz: string): Promise<import('@trainingai/shared/health/readiness-signals').OvernightRecoveryHours[]>
  /**
   * #2984, #3610. Each connector's own 0–100 recovery sub-score per day, oldest first, each labelled
   * with its source (for Oura, the `recovery_index` readiness contributor). Read for the one readiness
   * input with no underlying value (rule 4 on #2860). Never a source's readiness score itself: that
   * is the tuning reference, not an input.
   */
  getRecoveryContributors(userId: string, from: string, to: string): Promise<import('@trainingai/shared/health/readiness-signals').RecoveryContributor[]>

  // Completed-form derived metrics (Oura on-device-models program, Sub-plan A). Idempotent
  // per-day upsert: only the fields present in `patch` are written, via COALESCE so a partial
  // recompute never nulls an existing good value. Read by range for the readiness/health routes.
  upsertOuraDailyDerived(userId: string, day: string, patch: OuraDailyDerivedPatch): Promise<void>
  /** #3079: nulls a day's stored sleep and/or readiness scores when their night changed or went. */
  clearNightDerivedScores(userId: string, day: string, pillars: { sleep: boolean; readiness: boolean; activity?: boolean }): Promise<boolean>
  getOuraStorageStats(): Promise<OuraStorageStats>
  vacuumOuraRawSamples(): Promise<{ beforeBytes: number; afterBytes: number; reclaimedBytes: number; ms: number }>
  /** Q-315 — `VACUUM FULL` on an allowlisted table. The name is interpolated into the statement
   *  (VACUUM takes no bind parameter), so the allowlist is the safety boundary, not validation. */
  vacuumTableFull(table: import('./postgres/slices/oura').VacuumFullTable): Promise<{
    table: string; liveRows: number; beforeBytes: number; afterBytes: number; reclaimedBytes: number; ms: number
  }>
  /** Q-541 Task 4 — move sealed buckets of raw frames into `oura_raw_packed`. Bounded per call,
   *  idempotent, resumable; deletes a hot row only after re-reading its blob and proving the frames
   *  equal. Admin-triggered only — never runs on deploy. */
  packOuraRawBuckets(userId: string, maxBuckets?: number): Promise<import('./postgres/slices/oura-raw-pack').PackRunResult>
  countPackableBuckets(userId: string): Promise<{ buckets: number; sealBelowDs: number | null }>
  /**
   * Track-B dedicated timeseries pull (B2). Serves `oura_heartrate` + coarse `oura_bucket`
   * on a SINGLE pooled connection (never the shared getSyncDelta fan-out) with an exact
   * keyset `(updated_at, id)` cursor per domain. Bounded per-domain page (TIMESERIES_ROW_BUDGET);
   * `hasMore` drives the restore drain loop. HR is a rolling 180-day window; coarse buckets forever.
   */
  getOuraTimeseriesDelta(
    userId: string,
    opts: { heartrate?: TimeseriesCursor | null; bucket?: TimeseriesCursor | null; budget?: number },
  ): Promise<{ heartrate: TimeseriesPage<OuraHrDeltaRow>; bucket: TimeseriesPage<OuraBucketDeltaRow> }>
  getOuraDailyDerived(userId: string, from: string, to: string): Promise<OuraDailyDerivedRow[]>
  /** Derive + persist body-composition snapshots from every logged weight+body-fat row. Returns count written. */
  persistBodyCompFromMetrics(userId: string): Promise<number>
}

// ── Oura shared types ─────────────────────────────────────────────────────────

export interface OuraDailyRow {
  date: string  // YYYY-MM-DD
  readinessScore?: number | null
  temperatureDeviation?: number | null
  temperatureTrendDeviation?: number | null
  readinessContributors?: Record<string, number | null> | null
  sleepScore?: number | null
  sleepContributors?: Record<string, number | null> | null
  activityScore?: number | null
  activeCalories?: number | null
  totalCalories?: number | null
  equivalentWalkingDistance?: number | null
  highActivityTimeSec?: number | null
  mediumActivityTimeSec?: number | null
  lowActivityTimeSec?: number | null
  sedentaryTimeSec?: number | null
  nonWearTimeSec?: number | null
  activityContributors?: Record<string, number | null> | null
  stressHigh?: number | null
  recoveryHigh?: number | null
  daySummary?: string | null
  vo2Max?: number | null
  vascularAge?: number | null
  pulseWaveVelocity?: number | null
  resilienceLevel?: string | null
  resilienceContributors?: Record<string, number | null> | null
  // sleep_time endpoint (migration 090)
  recommendedBedtimeStart?: number | null   // minutes from the day's local midnight (negative before it)
  recommendedBedtimeEnd?: number | null     // minutes from the day's local midnight
  sleepTimeStatus?: string | null
  sleepTimeRecommendation?: string | null
  breathingDisturbanceIndex?: number | null
  // migration 112
  restingTimeSec?: number | null
  avgMetMinutes?: number | null
  highActivityMetMinutes?: number | null
  mediumActivityMetMinutes?: number | null
  lowActivityMetMinutes?: number | null
}

export interface OuraSleepUpsertRow {
  /** The vendor's own row id, when the write came from a source that has one. Absent for
   *  Health Connect / manual writes, which dedup on (user_id, sleep_start) like every other
   *  source. */
  ouraId?: string | null
  date: string            // YYYY-MM-DD of wake-up
  sleepStart: Date
  sleepEnd: Date
  durationHours?: number | null
  deepSleepHours?: number | null
  remSleepHours?: number | null
  lightSleepHours?: number | null
  awakHours?: number | null
  efficiency?: number | null
  onsetLatencySec?: number | null
  averageHrvMs?: number | null
  avgHeartRate?: number | null
  lowestHeartRate?: number | null
  restlessPeriods?: number | null
  sleepScore?: number | null
  respiratoryRate?: number | null
  sleepPhase5Min?: string | null
  timeInBedHours?: number | null
}

// A metric's rolling personal baseline, ×8 fixed-point (see lib/health/personal-baseline.ts).
export interface BaselineStateRow {
  meanX8: number
  devX8: number
}

export interface OuraDailySummaryRow {
  date: string // wake day, YYYY-MM-DD
  sleepDurationHours: number | null
  sleepEfficiency: number | null
  deepSleepHours: number | null
  remSleepHours: number | null
  restlessPeriods: number | null
  sleepLatencySec: number | null
  hrvAvgMs: number | null
  rhrLowBpm: number | null
  rhrAvgBpm: number | null
  recoveryIndexHours: number | null
  tempMeanC: number | null
  tempDevC: number | null
  metAvg: number | null
  breathAvgRpm: number | null
  hrvBaseline: BaselineStateRow | null
  rhrBaseline: BaselineStateRow | null
  tempBaseline: BaselineStateRow | null
  sleepBaseline: BaselineStateRow | null
  metBaseline: BaselineStateRow | null
  breathBaseline: BaselineStateRow | null
  nHistory: number
}

// Completed-form derived metrics — one row per user per local day (Oura on-device-models
// program, Sub-plan A). Every field nullable; a metric absent for a day is null. `day` is the
// local day (YYYY-MM-DD). JSONB payloads are typed `unknown` at the repo boundary — callers
// narrow them.
export interface OuraDailyDerivedRow {
  day: string
  source: string | null
  modelVersions: unknown | null
  sleepScore: number | null
  sleepContributors: unknown | null
  readinessScore: number | null
  readinessContributors: unknown | null
  readinessSource: string | null
  activityScore: number | null
  activityContributors: unknown | null
  trainingLoadOts: number | null
  trainingLoadHigh: boolean | null
  /** TN-64: acute:chronic workload ratio, the half of the early-deload gate nothing recorded. */
  acwr: number | null
  // Q-270. NULL = the training-stress route never ran for this day; 'ok' = it scored; anything
  // else is the gate that refused. `string | null` matches its siblings (`illnessFlag`,
  // `readinessSource`) rather than importing the health package's union into the data layer.
  trainingLoadGate: string | null
  /** LA-161: the MET grid length and valid-minute count the gate above was decided from. */
  trainingLoadGridLen: number | null
  trainingLoadValidMin: number | null
  /** LA-170: when the training-load verdict was computed. Server-only, like `acwr`. */
  trainingLoadEvaluatedAt: Date | null
  recoveryIndexHours: number | null
  nightHrvBaselineMs: number | null
  illnessFlag: string | null
  illnessScore: number | null
  illnessBiomarkers: unknown | null
  daytimeStressScaled: number | null
  stressHighMinutes: number | null
  recoveryHighMinutes: number | null
  chronicStressScore: number | null
  chronicStressContributors: unknown | null
  resilienceLevel: number | null
  resilienceDailyStress: number | null
  resilienceDailyRestorativeTime: number | null
  resilienceDailySleepRecovery: number | null
  resilienceGranular: number | null
  resilienceConfidence: number | null
  /** Q-510. NULL = not evaluated (a contributor was missing), never zero coverage. */
  daytimeStressCoverageMin: number | null
  chronicStressGranularNights: number | null
  /** #2634. Median HR of the day's still daytime minutes, and the minutes behind it. NULL = not
   *  computed or too thin, never zero. Server-only: absent from the device mirror. */
  stillRhrBpm: number | null
  stillRhrCoverageMin: number | null
  bdiDerived: number | null
  bodyComp: unknown | null
}

/** Partial write for {@link OuraDailyDerivedRow} — only present fields are upserted (COALESCE). */
export type OuraDailyDerivedPatch = Partial<Omit<OuraDailyDerivedRow, 'day'>>

/** Per-workout HR summary snapshot (H-3 / Lever W). Scalars recomputed live from oura_heartrate +
 *  rr_intervals on every recap today; persisted here so old recaps survive the 180d/90d prunes. */
/** What one Oura Cloud heart-rate write did (#3078): points offered after the device-row cover
 *  filter, and how many of them were actually inserted or changed, with their span. */
export interface OuraCloudHeartrateWrite {
  offered: number
  changed: number
  changedFrom: Date | null
  changedTo: Date | null
}

export interface WorkoutHrStatsInput {
  avgBpm: number | null
  peakBpm: number | null
  hrr1Best: number | null
  workoutHrvMs: number | null
  readingsCount: number
  source: string | null
}
export interface WorkoutHrStatsRow extends WorkoutHrStatsInput {
  computedAt: Date
}

// D5 — own daytime-HRV (migration 145). See lib/health/daytime-hrv-model.ts for the fit/evaluate math.
export interface DaytimeHrvModelRow {
  intercept: number
  hrCoef: number
  tempCoef: number
  residualStd: number
  nSamples: number
  fittedAt: Date
}

// Per-SET HR metric snapshot (migration 139). The row shapes live with the formula in
// lib/workout/set-hr-stats.ts (SetHrRow = the computed/persisted row; RichSetMarker = the set-detail
// query result the formula consumes). Re-exported here as the repository's currency.
export type { SetHrRow, RichSetMarker }
export interface SetHrStatsRow extends SetHrRow {
  workoutSessionId: string
  computedAt: Date
}

/** DB-footprint readout for the admin console (Sub-plan G-2). Table sizes are planner estimates;
 *  the raw-sample split is exact. `decodedBytes` is the reclaimable-going-forward figure (Lever 1),
 *  `bodyHexBytes` the archival cost (Lever 5). */
export interface OuraStorageStats {
  tables: { table: string; rows: number; bytes: number }[]
  rawSamples: { totalRows: number; decodedRows: number; decodedBytes: number; bodyHexBytes: number }
}

// ── AI call observability ──────────────────────────────────────────────────────
export interface AiCallLogInput {
  userId?: string | null
  section: string
  model: string
  inputTokens?: number | null
  outputTokens?: number | null
  totalTokens?: number | null
  latencyMs?: number | null
  ok: boolean
  /** #4474. How the call ended; `ok` above is false only for `failed`. */
  outcome: 'ok' | 'failed' | 'stopped'
  fingerprint?: string | null
  /** BF-4: the request payload this call carried, where the shape has one. */
  payloadBytes?: number | null
  /** Q-295: input tokens the provider served from its own cache. NULL where it reported nothing;
   *  0 is a reported miss and is a different fact. */
  cachedInputTokens?: number | null
}
export interface AiCallSectionStat {
  section: string
  /** Calls that were not stopped: tokens and latency below are over these only. */
  calls: number
  errors: number
  /** #4474. Calls the person left: counted, not in the figures below (they report few or no tokens). */
  stoppedCalls: number
  /** What tokens the stopped calls did report (usually few or none). In the grand total, not in `totalTokens` below. */
  stoppedTotalTokens: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  avgLatencyMs: number
}
export interface AiCallTimeBucket { bucket: string; calls: number; totalTokens: number }
export interface AiDoubleTrip { section: string; redundantCalls: number; affectedFingerprints: number }
export interface AiCallUsageSummary {
  sinceHours: number
  windowSeconds: number
  /** Every call, stopped ones included. */
  totalCalls: number
  totalErrors: number
  totalStoppedCalls: number
  /** Every token reported, the stopped calls' included. */
  totalTokens: number
  sections: AiCallSectionStat[]
  timeline: AiCallTimeBucket[]
  doubleTrips: AiDoubleTrip[]
}
