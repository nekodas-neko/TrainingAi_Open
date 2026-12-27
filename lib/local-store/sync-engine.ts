import { getLocalStore, getUngatedLocalStore, type LocalStore } from './index';
import { reconcileDeadLetters } from './dead-letter-signal';
import { verifyDataEpoch } from './data-epoch';
import { freshnessFor, everyRowIsFresh } from './pull-freshness';
import { resolveFailedOutboxIds, serverBackoffMs, buildWorkoutLogPayload } from './sync-helpers';
import type { SyncDelta } from '@/lib/data/repository';
import { UNCLASSIFIED_EXERCISE_ROLE } from '@trainingai/shared/workout/exercise-role';
import { asRpeSource } from '@trainingai/shared/workout/rpe-source';
import { SUPERSEDED_WARNING } from '@trainingai/shared/sync/edited-at';
import { ACTIVITY_DELETED_WARNING, SLEEP_NIGHT_REMOVED_WARNING, FOOD_LOG_DELETED_WARNING, SUPPLEMENT_DELETED_WARNING } from '@trainingai/shared/errors';
import { pendingDeletedIds } from '@trainingai/shared/sync/pending-deletes';
import { announceDroppedActivities, announceRemovedNight, announceDroppedFoodLogs, announceDroppedSupplements } from './deleted-elsewhere-signal';
import type {
  LocalBodyMetric, LocalMoodLog, LocalSleepSession,
  LocalWorkoutSession, LocalActivityLog, LocalFitnessTest, LocalPrescribedRun, LocalProgram, LocalProgressionStyle,
  LocalFoodLog, LocalFoodItem, LocalDayCheckin, LocalSupplement, LocalSupplementLog, LocalInjury,
  LocalMealPlan, LocalMealPlanVariant, LocalMealPlanMeal, LocalPlanMealAnswer,
  LocalExerciseLog, LocalSetLog, LocalPersonalRecord, LocalOuraDaily,
  LocalOuraDailySummary, LocalOuraDailyDerived,
  LocalProgramSession, LocalSessionExercise, LocalSchedule, LocalScheduleDay,
  LocalStyleSet,
} from './types';
import { logError } from '@/lib/observability/log-error'

const MIN_SYNC_INTERVAL_MS = 5 * 60 * 1000;

// Module-level cache of last sync time to avoid an async Dexie read on the
// hot path (connectivity restore, mount).
let lastSyncMs = 0;

// After a 5xx from /api/sync/push, hold the whole queue back briefly instead
// of re-hitting a struggling server on every sync trigger. Per-item failures
// are handled separately (recordMutationFailures); this is transport-level.
let push5xxUntil = 0;
let consecutive5xx = 0;

// Mirrors push5xxUntil for the pull side: a dead network otherwise gets retried
// on every mount trigger (every screen that calls pullDelta(force=true)) with no
// gate at all, since force bypasses MIN_SYNC_INTERVAL_MS.
let pullBackoffUntil = 0;
let consecutivePullFailures = 0;

// True while a prior failure's backoff window is still open. A pull-to-sync during that window
// returns null WITHOUT attempting anything — reporting that as "Sync failed" is wrong and trains
// the owner to distrust a message that is usually about a transient earlier problem.
export function isSyncBackedOff(): boolean {
  return Date.now() < pullBackoffUntil || Date.now() < push5xxUntil;
}

function toIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

export type SyncedDomains = {
  biometrics:  boolean
  programs:    boolean
  workouts:    boolean
  nutrition:   boolean
  supplements: boolean
  activity:    boolean
  fitnessTests: boolean
  running:     boolean
  injuries:    boolean
  ouraDaily:   boolean
  // No cache-groups entry — the day-checkin UI reads the local store/API directly,
  // never through the sqlite-cache layer, so there's nothing to invalidate.
  dayCheckins: boolean
  mealPlans:   boolean
}

function noSyncedDomains(): SyncedDomains {
  return {
    biometrics: false, programs: false, workouts: false, nutrition: false,
    supplements: false, activity: false, fitnessTests: false, running: false, injuries: false, ouraDaily: false, dayCheckins: false,
    mealPlans: false,
  };
}

// Every flag, not a line per flag: the per-flag list had none for `mealPlans`, so a pulled plan
// never reached the outer result and its cache was never invalidated (#2543).
function mergeSyncedDomains(into: SyncedDomains, from: SyncedDomains): void {
  for (const flag of Object.keys(into) as (keyof SyncedDomains)[]) {
    into[flag] ||= from[flag];
  }
}

// Overlapping pulls fetch concurrently but apply one at a time (#3484). Unserialised, a stale pull's
// shorter post-apply chain could write the cursor before a newer pull's longer one, leaving the
// cursor at the newer time with the stale rows on top: a retired food searchable again, and no
// later pull re-delivering its tombstone. The tail is released in a `finally` and never rejects, so
// a failed pull cannot block the next.
let applyTail: Promise<void> = Promise.resolve();
async function withApplyLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = applyTail;
  let release!: () => void;
  applyTail = new Promise<void>(resolve => { release = resolve; });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

// `fullResync` re-pulls from epoch (since=0) instead of the incremental cursor. The delta
// cursor is monotonic, so once `lastSyncAt` passes a change it is never re-carried — which
// leaves the on-device program mirror holding stale session ids after an edit that a later
// incremental pull can't fix. A full re-pull rebuilds the mirror from server truth (id-based;
// applyDelta still gates on sync_status='synced', so pending local edits are preserved).
export async function pullDelta(userId: string, force = false, fullResync = false, restore = false): Promise<{ synced: number; domains: SyncedDomains; hasMore: boolean } | null> {
  const store = getLocalStore(userId);
  if (!store) return null;

  // A dead network otherwise gets one pull attempt per mount (every mount trigger
  // calls this with force=true, bypassing the interval throttle below).
  if (Date.now() < pullBackoffUntil) return null;

  // #3369: a pull would write the server's (reset) state under local rows that predate the reset,
  // and the push below would send those rows back. Settle whether this device is behind a reset
  // first; if it is, it wipes and reloads, and neither happens.
  if (await verifyDataEpoch(userId) !== 'ok') return null;

  // Throttle to once every 5 minutes (bypassed when force = true)
  if (!force && Date.now() - lastSyncMs < MIN_SYNC_INTERVAL_MS) return null;

  // Fall back to Dexie for the authoritative timestamp (survives page refresh)
  const lastSync = fullResync ? new Date(0) : await store.getLastSyncAt();

  // Set when the store was cleared (sign-out) while this pull waited for the apply lock. Not a network
  // failure, so it must not start a backoff for whoever signs in next.
  let abandoned = false;

  async function pullPage(sinceIso: string): Promise<{
    count: number; domains: SyncedDomains; syncedAt: string; hasMore: boolean;
  } | null> {
  let raw: SyncDelta;
  try {
    const res = await fetch(`/api/sync/pull?since=${sinceIso}${restore ? '&mode=restore' : ''}`);
    if (!res.ok) return null;
    raw = (await res.json()) as SyncDelta;
  } catch {
    return null;
  }

  const bodyMetrics = (raw.bodyMetrics as Record<string, unknown>[]).map(r => ({
    date:             String(r.date),
    weightKg:         (r.weightKg as number) ?? null,
    bodyFatPct:       (r.bodyFatPct as number) ?? null,
    steps:            (r.steps as number) ?? null,
    calories:         (r.calories as number) ?? null,
    proteinG:         (r.proteinG as number) ?? null,
    carbsG:           (r.carbsG as number) ?? null,
    fatG:             (r.fatG as number) ?? null,
    waterMl:          (r.waterMl as number) ?? null,
    restingHeartRate: (r.restingHeartRate as number) ?? null,
    hrvMs:            (r.hrvMs as number) ?? null,
    spo2Pct:          (r.spo2Pct as number) ?? null,
    distanceKm:       (r.distanceKm as number) ?? null,
    waistCm:          (r.waistCm as number) ?? null,
    chestCm:          (r.chestCm as number) ?? null,
    armCm:            (r.armCm as number) ?? null,
    thighCm:          (r.thighCm as number) ?? null,
    hipCm:            (r.hipCm as number) ?? null,
    neckCm:           (r.neckCm as number) ?? null,
    skeletalMusclePct:  (r.skeletalMusclePct as number) ?? null,
    fatFreeMassKg:      (r.fatFreeMassKg as number) ?? null,
    subcutaneousFatPct: (r.subcutaneousFatPct as number) ?? null,
    visceralFatIndex:   (r.visceralFatIndex as number) ?? null,
    bodyWaterPct:       (r.bodyWaterPct as number) ?? null,
    muscleMassKg:       (r.muscleMassKg as number) ?? null,
    boneMassKg:         (r.boneMassKg as number) ?? null,
    proteinPct:         (r.proteinPct as number) ?? null,
    bmrKcal:            (r.bmrKcal as number) ?? null,
    metabolicAge:       (r.metabolicAge as number) ?? null,
    updatedAt:        toIso(r.updatedAt),
    deletedAt:        r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:       'synced' as const,
  } satisfies LocalBodyMetric));

  const moodLogs = (raw.moodLogs as Record<string, unknown>[]).map(r => ({
    logDate:      String(r.logDate),
    energyLevel:  String(r.energyLevel),
    sleepQuality: String(r.sleepQuality),
    bodyState:    (r.bodyState as string[]) ?? [],
    soreMuscles:  (r.soreMuscles as string[]) ?? [],
    // #3764: kept on pull, or the upsert's `suggested_sore_muscles=excluded…` nulls the phone's copy.
    suggestedSoreMuscles: (r.suggestedSoreMuscles as string[] | null | undefined) ?? null,
    updatedAt:    toIso(r.updatedAt),
    deletedAt:    r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:   'synced' as const,
  } satisfies LocalMoodLog));

  const sleepSessions = (raw.sleepSessions as Record<string, unknown>[]).map(r => ({
    id:              String(r.id),
    date:            String(r.date),
    durationHours:   (r.durationHours as number) ?? null,
    deepSleepHours:  (r.deepSleepHours as number) ?? null,
    remSleepHours:   (r.remSleepHours as number) ?? null,
    lightSleepHours: (r.lightSleepHours as number) ?? null,
    // #2414: the delta's select() has always carried these (Drizzle keys, so `awakHours`); the
    // device dropped them, which left a cold-open hypnogram with no window to draw against.
    sleepStart:      r.sleepStart ? toIso(r.sleepStart) : null,
    sleepEnd:        r.sleepEnd ? toIso(r.sleepEnd) : null,
    awakHours:       (r.awakHours as number) ?? null,
    // R6: carry the full Oura column set through pull/restore (HRV/RHR/stages), not just
    // stage hours. Server select() emits these camelCase keys; a pulled row is synced.
    ouraId:          (r.ouraId as string) ?? null,
    efficiency:      (r.efficiency as number) ?? null,
    onsetLatencySec: (r.onsetLatencySec as number) ?? null,
    averageHrvMs:    (r.averageHrvMs as number) ?? null,
    avgHeartRate:    (r.avgHeartRate as number) ?? null,
    lowestHeartRate: (r.lowestHeartRate as number) ?? null,
    restlessPeriods: (r.restlessPeriods as number) ?? null,
    sleepScore:      (r.sleepScore as number) ?? null,
    respiratoryRate: (r.respiratoryRate as number) ?? null,
    sleepPhase5Min:  (r.sleepPhase5Min as string) ?? null,
    timeInBedHours:  (r.timeInBedHours as number) ?? null,
    // Q-519 — carried through the pull so a device shows the bedtime the user recorded from
    // anywhere. It is a plain value here, not a merge input: nothing on the device derives a
    // window, duration or efficiency from it.
    manualSleepStart: r.manualSleepStart ? toIso(r.manualSleepStart) : null,
    // #2338 — a night the user entered. Carried so the device ranks it below a device night, as the
    // server does; absent from an older server's reply, which had no manual nights to send.
    manualEntry:     r.manualEntry === true,
    // Issue 2606 — the tombstone of a manual night the user removed. The delta is unfiltered on it
    // (the tombstone channel); absent from an older server's reply, which had no removals to send.
    deletedAt:       r.deletedAt ? toIso(r.deletedAt) : null,
    // #3060 — Oura's period type (`long_sleep`, `sleep`, `late_nap`, `rest`), so the device seed
    // applies the same nap rule as the server's card. Null for any other source, and from an older
    // server's reply, which reads as the rule's "type unknown".
    ouraSleepType:   (r.ouraSleepType as string) ?? null,
    // #3582 — the server's derived onset, final wake and awakenings; absent from an older server's reply.
    onsetAt:         r.onsetAt ? toIso(r.onsetAt) : null,
    finalWakeAt:     r.finalWakeAt ? toIso(r.finalWakeAt) : null,
    computedAwakenings: typeof r.computedAwakenings === 'number' ? r.computedAwakenings : null,
    // #3600 — the generic recording fields; absent from an older server's reply and from a source that sent none.
    restlessMin:     typeof r.restlessMin === 'number' ? r.restlessMin : null,
    movementMeasuredMin: typeof r.movementMeasuredMin === 'number' ? r.movementMeasuredMin : null,
    recordingIncomplete: r.recordingIncomplete === true ? true : null,
    sourceAlgorithmVersion: typeof r.sourceAlgorithmVersion === 'string' ? r.sourceAlgorithmVersion : null,
    syncStatus:      'synced' as const,
    updatedAt:       toIso(r.updatedAt),
  } satisfies LocalSleepSession));

  const workoutSessions = (raw.workoutSessions as Record<string, unknown>[]).map(r => ({
    id:          String(r.id),
    sessionName: String(r.sessionName ?? r.name ?? ''),
    startedAt:   toIso(r.startedAt),
    completedAt: r.completedAt ? toIso(r.completedAt) : null,
    sessionRpe:  (r.sessionRpe as number) ?? null,
    updatedAt:   toIso(r.updatedAt),
    deletedAt:   r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:  'synced' as const,
    // Q-131: present on both ends' schemas but dropped here, so a restored device replayed its
    // outbox with no program-session link and fell back to matching by name.
    // LA-137: the server's `session_id` column is the Drizzle property `programSessionId`, so that is
    // the key the pull JSON carries. Reading `r.sessionId` alone bound NULL over the link on every pull.
    sessionId:      (r.programSessionId ?? r.sessionId) ? String(r.programSessionId ?? r.sessionId) : null,
    intensityMode:  r.intensityMode ? String(r.intensityMode) : null,
    wasOverride:    Boolean(r.wasOverride),
  } satisfies LocalWorkoutSession));

  const exerciseLogs = ((raw.exerciseLogs ?? []) as Record<string, unknown>[]).map(r => ({
    id:                   String(r.id),
    workoutSessionId:     String(r.workoutSessionId),
    exerciseName:         String(r.exerciseName),
    styleId:              r.styleId ? String(r.styleId) : null,
    styleName:            r.styleName ? String(r.styleName) : null,
    estimated1rm:         (r.estimated1rm as number) ?? null,
    target80:             (r.target80 as number) ?? null,
    volume:               (r.volume as number) ?? null,
    avgReps:              (r.avgReps as number) ?? null,
    timeToComplete:       (r.timeToComplete as number) ?? null,
    muscleGroups:         (r.muscleGroups as string[]) ?? [],
    loggedAt:             toIso(r.loggedAt),
    interExerciseRestSec: (r.interExerciseRestSec as number) ?? null,
    updatedAt:            toIso(r.updatedAt),
    deletedAt:            r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:           'synced' as const,
    // Q-131: on both ends' schemas, dropped here — a replayed deloaded set otherwise comes back
    // as a full-intensity one.
    exerciseDeloaded:     Boolean(r.exerciseDeloaded),
  } satisfies LocalExerciseLog));

  const setLogs = ((raw.setLogs ?? []) as Record<string, unknown>[]).map(r => ({
    id:            String(r.id),
    exerciseLogId: String(r.exerciseLogId),
    setNumber:     Number(r.setNumber),
    weightKg:      Number(r.weightKg),
    reps:          Number(r.reps),
    setTimeSec:    (r.setTimeSec as number) ?? null,
    restTimeSec:   (r.restTimeSec as number) ?? null,
    intensityPct:  (r.intensityPct as number) ?? null,
    useFor1rm:     Boolean(r.useFor1rm),
    setStartMs:    (r.setStartMs as number) ?? null,
    setEndMs:      (r.setEndMs as number) ?? null,
    rpe:           (r.rpe as number) ?? null,
    plannedPct:    (r.plannedPct as number) ?? null,
    plannedReps:   (r.plannedReps as number) ?? null,
    plannedRestSec: (r.plannedRestSec as number) ?? null,
    plannedWeightKg: (r.plannedWeightKg as number) ?? null,
    rpeSource:     asRpeSource(r.rpeSource),
    updatedAt:     toIso(r.updatedAt),
    deletedAt:     r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:    'synced' as const,
  } satisfies LocalSetLog));

  const serverBests = ((raw.personalRecords ?? []) as Record<string, unknown>[]).map(r => ({
    exerciseName: String(r.exerciseName),
    exerciseId:   r.exerciseId ? String(r.exerciseId) : null,
    estimated1rm: Number(r.estimated1rm),
    achievedAt:   r.achievedAt ? toIso(r.achievedAt) : null,
    updatedAt:    r.updatedAt ? toIso(r.updatedAt) : toIso(r.achievedAt),
    syncStatus:   'synced' as const,
  } satisfies LocalPersonalRecord));

  // Issue 2763: the server sends every best (the table has no `updated_at` to cursor on), so only
  // the ones that differ from the local copy count as changes, or every pull would read as news.
  // `personalRecordsComplete` also means a best missing from the set is gone on the server.
  // A reply that carries the flag but no array is malformed, and must not read as "the server has none".
  // The diff against the local copy is read inside the apply lock (below), not here: read before it, a
  // stale pull queued behind a newer one would diff against bests the newer pull has not yet written.
  const bestsComplete = raw.personalRecordsComplete === true && Array.isArray(raw.personalRecords);
  let personalRecords = serverBests;

  const ouraDaily = ((raw.ouraDaily ?? []) as Record<string, unknown>[]).map(r => ({
    day:                  String(r.day),
    readinessScore:       (r.readinessScore as number) ?? null,
    sleepScore:           (r.sleepScore as number) ?? null,
    activityScore:        (r.activityScore as number) ?? null,
    temperatureDeviation: (r.temperatureDeviation as number) ?? null,
    activeCalories:       (r.activeCalories as number) ?? null,
    contributors:         r.contributors
      ? (typeof r.contributors === 'string' ? JSON.parse(r.contributors) : r.contributors as Record<string, unknown>)
      : null,
    syncStatus:           'synced' as const,
    updatedAt:            toIso(r.updatedAt),
  } satisfies LocalOuraDaily));

  // Device-computed daily summary (all scalar) — restored locally so finished-form
  // physiology + EMA baselines survive a wipe. A pulled row is synced.
  const ouraDailySummary = ((raw.ouraDailySummary ?? []) as Record<string, unknown>[]).map(r => ({
    day:                  String(r.day),
    sleepDurationHours:   (r.sleepDurationHours as number) ?? null,
    sleepEfficiency:      (r.sleepEfficiency as number) ?? null,
    deepSleepHours:       (r.deepSleepHours as number) ?? null,
    remSleepHours:        (r.remSleepHours as number) ?? null,
    restlessPeriods:      (r.restlessPeriods as number) ?? null,
    sleepLatencySec:      (r.sleepLatencySec as number) ?? null,
    hrvAvgMs:             (r.hrvAvgMs as number) ?? null,
    rhrLowBpm:            (r.rhrLowBpm as number) ?? null,
    rhrAvgBpm:            (r.rhrAvgBpm as number) ?? null,
    recoveryIndexHours:   (r.recoveryIndexHours as number) ?? null,
    tempMeanC:            (r.tempMeanC as number) ?? null,
    tempDevC:             (r.tempDevC as number) ?? null,
    metAvg:               (r.metAvg as number) ?? null,
    breathAvgRpm:         (r.breathAvgRpm as number) ?? null,
    hrvBaselineMeanX8:    (r.hrvBaselineMeanX8 as number) ?? null,
    hrvBaselineDevX8:     (r.hrvBaselineDevX8 as number) ?? null,
    rhrBaselineMeanX8:    (r.rhrBaselineMeanX8 as number) ?? null,
    rhrBaselineDevX8:     (r.rhrBaselineDevX8 as number) ?? null,
    tempBaselineMeanX8:   (r.tempBaselineMeanX8 as number) ?? null,
    tempBaselineDevX8:    (r.tempBaselineDevX8 as number) ?? null,
    sleepBaselineMeanX8:  (r.sleepBaselineMeanX8 as number) ?? null,
    sleepBaselineDevX8:   (r.sleepBaselineDevX8 as number) ?? null,
    metBaselineMeanX8:    (r.metBaselineMeanX8 as number) ?? null,
    metBaselineDevX8:     (r.metBaselineDevX8 as number) ?? null,
    breathBaselineMeanX8: (r.breathBaselineMeanX8 as number) ?? null,
    breathBaselineDevX8:  (r.breathBaselineDevX8 as number) ?? null,
    nHistory:             (r.nHistory as number) ?? null,
    syncStatus:           'synced' as const,
    updatedAt:            toIso(r.updatedAt),
  } satisfies LocalOuraDailySummary));

  // Device-computed derived metrics. The 7 JSON columns arrive stringified on the wire —
  // parse back to objects here (applyDelta re-stringifies for the TEXT columns).
  const asJson = (v: unknown): Record<string, unknown> | null =>
    v == null ? null : (typeof v === 'string' ? JSON.parse(v) as Record<string, unknown> : v as Record<string, unknown>);
  const ouraDailyDerived = ((raw.ouraDailyDerived ?? []) as Record<string, unknown>[]).map(r => ({
    day:                            String(r.day),
    source:                         (r.source as string) ?? null,
    modelVersions:                  asJson(r.modelVersions),
    sleepScore:                     (r.sleepScore as number) ?? null,
    sleepContributors:              asJson(r.sleepContributors),
    readinessScore:                 (r.readinessScore as number) ?? null,
    readinessContributors:          asJson(r.readinessContributors),
    readinessSource:                (r.readinessSource as string) ?? null,
    activityScore:                  (r.activityScore as number) ?? null,
    activityContributors:           asJson(r.activityContributors),
    trainingLoadOts:                (r.trainingLoadOts as number) ?? null,
    trainingLoadGate:               (r.trainingLoadGate as string) ?? null,
    trainingLoadGridLen:            (r.trainingLoadGridLen as number) ?? null,
    trainingLoadValidMin:           (r.trainingLoadValidMin as number) ?? null,
    trainingLoadHigh:               (r.trainingLoadHigh as boolean) ?? null,
    recoveryIndexHours:             (r.recoveryIndexHours as number) ?? null,
    nightHrvBaselineMs:             (r.nightHrvBaselineMs as number) ?? null,
    illnessFlag:                    (r.illnessFlag as string) ?? null,
    illnessScore:                   (r.illnessScore as number) ?? null,
    illnessBiomarkers:              asJson(r.illnessBiomarkers),
    daytimeStressScaled:            (r.daytimeStressScaled as number) ?? null,
    stressHighMinutes:              (r.stressHighMinutes as number) ?? null,
    recoveryHighMinutes:            (r.recoveryHighMinutes as number) ?? null,
    chronicStressScore:             (r.chronicStressScore as number) ?? null,
    chronicStressContributors:      asJson(r.chronicStressContributors),
    resilienceLevel:                (r.resilienceLevel as number) ?? null,
    resilienceDailyStress:          (r.resilienceDailyStress as number) ?? null,
    resilienceDailyRestorativeTime: (r.resilienceDailyRestorativeTime as number) ?? null,
    resilienceDailySleepRecovery:   (r.resilienceDailySleepRecovery as number) ?? null,
    resilienceGranular:             (r.resilienceGranular as number) ?? null,
    resilienceConfidence:           (r.resilienceConfidence as number) ?? null,
    daytimeStressCoverageMin:       (r.daytimeStressCoverageMin as number) ?? null,
    chronicStressGranularNights:    (r.chronicStressGranularNights as number) ?? null,
    bdiDerived:                     (r.bdiDerived as number) ?? null,
    bodyComp:                       asJson(r.bodyComp),
    syncStatus:                     'synced' as const,
    updatedAt:                      toIso(r.updatedAt),
  } satisfies LocalOuraDailyDerived));

  const activityLogs = (raw.activityLogs as Record<string, unknown>[]).map(r => ({
    id:           String(r.id),
    date:         String(r.date),
    activityType: String(r.activityType),
    title:        String(r.title),
    durationMin:  (r.durationMin as number) ?? null,
    distanceKm:   (r.distanceKm as number) ?? null,
    steps:        (r.steps as number) ?? null,
    avgHr:        (r.avgHr as number) ?? null,
    maxHr:        (r.maxHr as number) ?? null,
    caloriesBurned: (r.caloriesBurned as number) ?? null,
    startTime:      r.startTime != null ? String(r.startTime) : null,
    endTime:        r.endTime != null ? String(r.endTime) : null,
    notes:          r.notes != null ? String(r.notes) : null,
    routePolyline:  r.routePolyline != null ? String(r.routePolyline) : null,
    splits:         (r.splits as { km: number; paceSec: number }[] | null) ?? null,
    bestEfforts:    (r.bestEfforts as Record<string, number> | null) ?? null,
    paceSeries:     (r.paceSeries as { tSec: number; paceSec: number }[] | null) ?? null,
    avgPaceSecPerKm: (r.avgPaceSecPerKm as number) ?? null,
    elevationGainM:  (r.elevationGainM as number) ?? null,
    elevationLossM:  (r.elevationLossM as number) ?? null,
    elevationProfile: (r.elevationProfile as { distKm: number; eleM: number }[] | null) ?? null,
    cadenceSpm:      (r.cadenceSpm as number) ?? null,
    cadenceSeries:   (r.cadenceSeries as { tSec: number; spm: number }[] | null) ?? null,
    cadenceSource:   (r.cadenceSource as 'ring' | 'strap' | null) ?? null,
    segments:        (r.segments as LocalActivityLog['segments']) ?? null,
    updatedAt:    toIso(r.updatedAt),
    deletedAt:    r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:   'synced' as const,
  } satisfies LocalActivityLog));

  const fitnessTests = ((raw.fitnessTests ?? []) as Record<string, unknown>[]).map(r => ({
    id:          String(r.id),
    testType:    String(r.testType),
    date:        String(r.date),
    durationSec: (r.durationSec as number) ?? null,
    distanceM:   (r.distanceM as number) ?? null,
    avgHr:       (r.avgHr as number) ?? null,
    maxHr:       (r.maxHr as number) ?? null,
    restingHr:   (r.restingHr as number) ?? null,
    hrr1Bpm:     (r.hrr1Bpm as number) ?? null,
    vo2maxEst:   (r.vo2maxEst as number) ?? null,
    method:      r.method != null ? String(r.method) : null,
    notes:       r.notes != null ? String(r.notes) : null,
    updatedAt:   toIso(r.updatedAt),
    deletedAt:   r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:  'synced' as const,
  } satisfies LocalFitnessTest));

  const prescribedRuns = ((raw.prescribedRuns ?? []) as Record<string, unknown>[]).map(r => ({
    id:            String(r.id),
    planId:        r.planId != null ? String(r.planId) : '',
    date:          String(r.date),
    runType:       String(r.runType),
    durationMin:   (r.durationMin as number) ?? null,
    distanceKm:    (r.distanceKm as number) ?? null,
    targetHrLow:   (r.targetHrLow as number) ?? null,
    targetHrHigh:  (r.targetHrHigh as number) ?? null,
    targetZoneIds: Array.isArray(r.targetZoneIds) ? (r.targetZoneIds as number[]) : [],
    rationale:     r.rationale != null ? String(r.rationale) : '',
    gateAction:    r.gateAction != null ? String(r.gateAction) : 'proceed',
    status:        (r.status as LocalPrescribedRun['status']) ?? 'pending',
    activityLogId: r.activityLogId != null ? String(r.activityLogId) : null,
    completedAs:   r.completedAs === 'run' || r.completedAs === 'walk' ? r.completedAs : null,
    updatedAt:     toIso(r.updatedAt),
    deletedAt:     r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:    'synced' as const,
  } satisfies LocalPrescribedRun));

  // #4145: a deleted program rides the delta with `deletedAt` set. The device mirror holds no tombstone
  // (and so needs no schema change): the program is left out here and the roster prune below removes
  // the copy it already holds, children and all. An undo sends it again with `deletedAt` null.
  const programs = (raw.programs as Record<string, unknown>[]).filter(r => !r.deletedAt).map(r => ({
    id:                     String(r.id),
    name:                   String(r.name),
    isActive:               Boolean(r.isActive),
    phaseMode:              String(r.phaseMode ?? 'manual'),
    trainingGoal:           String(r.trainingGoal ?? 'strength'),
    startedAt:              r.startedAt ? String(r.startedAt) : null,
    sessionsPerCycle:       (r.sessionsPerCycle as number) ?? null,
    totalWeeks:             (r.totalWeeks as number) ?? null,
    autoApplyPrescriptions: Boolean(r.autoApplyPrescriptions),
    createdAt:              r.createdAt ? toIso(r.createdAt) : null,
    updatedAt:              toIso(r.updatedAt),
  } satisfies LocalProgram));

  const programSessions = ((raw.programSessions ?? []) as Record<string, unknown>[]).map(r => ({
    id:                String(r.id),
    programId:         String(r.programId),
    name:              String(r.name),
    position:          Number(r.position),
    icon:              r.icon ? String(r.icon) : null,
    timeBudgetMinutes: Number(r.timeBudgetMinutes ?? 60),
  } satisfies LocalProgramSession));

  const sessionExercises = ((raw.sessionExercises ?? []) as Record<string, unknown>[]).map(r => ({
    id:           String(r.id),
    sessionId:    String(r.sessionId),
    exerciseName: String(r.exerciseName),
    styleId:      r.styleId ? String(r.styleId) : null,
    muscleGroups: (r.muscleGroups as string[]) ?? [],
    position:     Number(r.position),
    exerciseRole: String(r.exerciseRole ?? UNCLASSIFIED_EXERCISE_ROLE),
    supersetGroup: r.supersetGroup != null ? Number(r.supersetGroup) : null,
  } satisfies LocalSessionExercise));

  const schedules = ((raw.schedules ?? []) as Record<string, unknown>[]).map(r => ({
    id:              String(r.id),
    programId:       String(r.programId),
    type:            String(r.type),
    restAfterN:      (r.restAfterN as number) ?? null,
    reminderEnabled: Boolean(r.reminderEnabled),
    reminderTime:    r.reminderTime ? String(r.reminderTime) : null,
  } satisfies LocalSchedule));

  const scheduleDays = ((raw.scheduleDays ?? []) as Record<string, unknown>[]).map(r => ({
    scheduleId: String(r.scheduleId),
    dayOfWeek:  Number(r.dayOfWeek),
    sessionId:  r.sessionId ? String(r.sessionId) : null,
  } satisfies LocalScheduleDay));

  const progressionStyles = (raw.progressionStyles as Record<string, unknown>[]).map(r => ({
    id:        String(r.id),
    name:      String(r.name),
    updatedAt: toIso(r.updatedAt),
  } satisfies LocalProgressionStyle));

  const styleSets = ((raw.styleSets ?? []) as Record<string, unknown>[]).map(r => ({
    id:        String(r.id),
    styleId:   String(r.styleId),
    setNumber: Number(r.setNumber),
    pct:       Number(r.pct),
    reps:      Number(r.reps),
    restSec:   Number(r.restSec),
    useFor1rm: Boolean(r.useFor1rm),
  } satisfies LocalStyleSet));

  const foodItems = ((raw.foodItems ?? []) as Record<string, unknown>[]).map(r => ({
    id:           String(r.id),
    name:         String(r.name),
    brand:        r.brand ? String(r.brand) : null,
    servingSizeG: Number(r.servingSizeG),
    calories:     Number(r.calories),
    proteinG:     Number(r.proteinG),
    carbsG:       Number(r.carbsG),
    fatG:         Number(r.fatG),
    fiberG:       (r.fiberG as number) ?? null,
    sugarG:       (r.sugarG as number) ?? null,
    sodiumMg:     (r.sodiumMg as number) ?? null,
    satFatG:      (r.satFatG as number) ?? null,
    source:       r.source ? String(r.source) : null,
    barcode:      r.barcode ? String(r.barcode) : null,
    imageDataUri: r.imageDataUri ? String(r.imageDataUri) : null,
    // RV-172 — read from `createdAt`, because `food_items` HAS no `updated_at` server-side. This
    // read `toIso(r.updatedAt)`, and `toIso` is `String(v)` for a non-Date, so it stored the
    // literal string "undefined" — which sorts ABOVE every ISO date under `updated_at DESC` and
    // pinned those rows to the top of offline recent-foods.
    //
    // A food item's definition is near-immutable, so its creation time is the honest ordering key.
    // Giving the server a real `updated_at` is a migration, and a migration ships alone.
    updatedAt:    toIso(r.createdAt),
    deletedAt:    r.deletedAt ? toIso(r.deletedAt) : null,
  } satisfies LocalFoodItem));

  const foodLogs = ((raw.foodLogs ?? []) as Record<string, unknown>[]).map(r => ({
    id:                 String(r.id),
    date:               String(r.date),
    mealTypeId:         String(r.mealTypeId),
    foodItemId:         String(r.foodItemId),
    // BF-39. Mapped rather than dropped: the delta carries the grouping, and a device that lost it
    // here would re-render a logged meal as loose ingredients after every pull.
    savedMealId:        r.savedMealId ? String(r.savedMealId) : null,
    mealGroupId:        r.mealGroupId ? String(r.mealGroupId) : null,
    mealGroupName:      r.mealGroupName ? String(r.mealGroupName) : null,
    quantityMultiplier: Number(r.quantityMultiplier),
    loggedAt:           toIso(r.loggedAt),
    updatedAt:          toIso(r.updatedAt),
    deletedAt:          r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:         'synced' as const,
  } satisfies LocalFoodLog));

  const supplements = ((raw.supplements ?? []) as Record<string, unknown>[]).map(r => ({
    id:              String(r.id),
    name:            String(r.name),
    dose:            r.dose ? String(r.dose) : null,
    defaultAmount:   typeof r.defaultAmount === 'number' ? r.defaultAmount : null,
    unit:            r.unit ? String(r.unit) : null,
    startedOn:       r.startedOn ? String(r.startedOn) : null,
    stoppedOn:       r.stoppedOn ? String(r.stoppedOn) : null,
    dosePrompt:      Boolean(r.dosePrompt),
    reminderEnabled: Boolean(r.reminderEnabled),
    reminderTime:    r.reminderTime ? String(r.reminderTime) : null,
    sortOrder:       Number(r.sortOrder),
    active:          Boolean(r.active),
    updatedAt:       toIso(r.updatedAt),
    deletedAt:       r.deletedAt ? toIso(r.deletedAt) : null,
  } satisfies LocalSupplement));

  const supplementLogs = ((raw.supplementLogs ?? []) as Record<string, unknown>[]).map(r => ({
    id:           String(r.id),
    supplementId: String(r.supplementId),
    logDate:      String(r.logDate),
    // BF-3 — the pull carries the stamped dose. Dropping it here is the "chain half-done" shape:
    // the columns exist server-side and locally, and a fresh device would still show every past log
    // at the definition's current dose, which is the bug the columns were added to stop.
    amount:       typeof r.amount === 'number' ? r.amount : null,
    unit:         r.unit ? String(r.unit) : null,
    doseText:     r.doseText ? String(r.doseText) : null,
    // BF-69 — which act of taking it this row is. Dropping it here would collapse every meal
    // contribution into the manual one on the same day, since that is the branch applyDelta takes
    // when `source` is absent.
    source:       r.source === 'meal' ? ('meal' as const) : ('manual' as const),
    sourceRef:    r.sourceRef ? String(r.sourceRef) : null,
    // RV-172 — WHEN it was taken, and the vial it was measured against. `applyDelta` writes both
    // from `excluded` unconditionally, so leaving them out of the pull wrote NULL over the local
    // values on every sync rather than leaving them alone. The vial triple is the FROZEN dose:
    // `frozenReconstitution` returns null unless all three are present, and falling back to the
    // current vial is the retroactive rewrite the freeze exists to prevent.
    takenAt:      r.takenAt ? toIso(r.takenAt) : null,
    vialStrengthMg:  typeof r.vialStrengthMg === 'number' ? r.vialStrengthMg : null,
    vialWaterMl:     typeof r.vialWaterMl === 'number' ? r.vialWaterMl : null,
    vialUnitsPerMl:  typeof r.vialUnitsPerMl === 'number' ? r.vialUnitsPerMl : null,
    updatedAt:    toIso(r.updatedAt),
    deletedAt:    r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:   'synced' as const,
  } satisfies LocalSupplementLog));

  const injuries = ((raw.injuries ?? []) as Record<string, unknown>[]).map(r => ({
    id:           String(r.id),
    muscleName:   String(r.muscleName),
    notes:        r.notes ? String(r.notes) : null,
    severity:     String(r.severity) as LocalInjury['severity'],
    startedDate:  String(r.startedDate),
    resolvedDate: r.resolvedDate ? String(r.resolvedDate) : null,
    createdAt:    toIso(r.createdAt),
    updatedAt:    toIso(r.updatedAt),
    deletedAt:    r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:   'synced' as const,
  } satisfies LocalInjury));

  const dayCheckins = ((raw.dayCheckins ?? []) as Record<string, unknown>[]).map(r => ({
    logDate:           String(r.logDate),
    phase:             String(r.phase ?? 'evening'),
    physicalTiredness: (r.physicalTiredness as number) ?? null,
    mentalDrain:       (r.mentalDrain as number) ?? null,
    barelyMoved:       (r.barelyMoved as number) ?? null,
    hydration:         (r.hydration as number) ?? null,
    lateHeavyMeal:     (r.lateHeavyMeal as number) ?? null,
    wakeMood:          (r.wakeMood as number) ?? null,
    perceivedRecovery: (r.perceivedRecovery as number) ?? null,
    motivation:        (r.motivation as number) ?? null,
    sleepQualityFeel:  (r.sleepQualityFeel as number) ?? null,
    restingSoreness:   (r.restingSoreness as number) ?? null,
    illnessContext:            (r.illnessContext as LocalDayCheckin['illnessContext']) ?? null,
    perceivedRecoveryTouched:  Boolean(r.perceivedRecoveryTouched),
    sleepQualityFeelTouched:   Boolean(r.sleepQualityFeelTouched),
    vsNormal:       (r.vsNormal as import('@trainingai/shared/types/day-checkin').VsNormal) ?? null,
    vsQuestion:     (r.vsQuestion as import('@trainingai/shared/types/day-checkin').VsQuestion) ?? null,
    vsNormalTouched: r.vsNormalTouched == null ? null : Boolean(r.vsNormalTouched),
    soreMuscles:       (r.soreMuscles as string[]) ?? [],
    journal:           r.journal ? String(r.journal) : null,
    // LA-137: selected by the server and never mapped, so a completion made on another device never
    // arrived (applyDelta COALESCEs this column, so the local value survived; the remote one did not).
    foodLoggingCompletedAt: r.foodLoggingCompletedAt ? toIso(r.foodLoggingCompletedAt) : null,
    updatedAt:         toIso(r.updatedAt),
    deletedAt:         r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:        'synced' as const,
  } satisfies LocalDayCheckin));

  // Meal Plan (Q-186). Variants and meals ride the same page as their plan, so they are mapped
  // together — a plan whose meals arrive on a later page would render as an empty plan.
  const mealPlans = ((raw.mealPlans ?? []) as Record<string, unknown>[]).map(r => ({
    id:              String(r.id),
    name:            String(r.name),
    isActive:        Boolean(r.isActive),
    mealsPerDay:     Number(r.mealsPerDay),
    targetCalories:  Number(r.targetCalories),
    targetProteinG:  Number(r.targetProteinG),
    targetCarbsG:    Number(r.targetCarbsG),
    targetFatG:      Number(r.targetFatG),
    trainingTime:    r.trainingTime ? String(r.trainingTime) : null,
    generatedAt:     toIso(r.generatedAt),
    lastReviewedAt:  r.lastReviewedAt ? toIso(r.lastReviewedAt) : null,
    updatedAt:       toIso(r.updatedAt),
    deletedAt:       r.deletedAt ? toIso(r.deletedAt) : null,
    syncStatus:      'synced' as const,
  } satisfies LocalMealPlan));

  const mealPlanVariants = ((raw.mealPlanVariants ?? []) as Record<string, unknown>[]).map(r => ({
    id:             String(r.id),
    mealPlanId:     String(r.mealPlanId),
    dayType:        String(r.dayType),
    targetCalories: Number(r.targetCalories),
    targetProteinG: Number(r.targetProteinG),
    targetCarbsG:   Number(r.targetCarbsG),
    targetFatG:     Number(r.targetFatG),
  } satisfies LocalMealPlanVariant));

  const mealPlanMeals = ((raw.mealPlanMeals ?? []) as Record<string, unknown>[]).map(r => ({
    id:             String(r.id),
    variantId:      String(r.variantId),
    position:       Number(r.position),
    name:           String(r.name),
    notes:          r.notes ? String(r.notes) : null,
    targetCalories: Number(r.targetCalories),
    targetProteinG: Number(r.targetProteinG),
    targetCarbsG:   Number(r.targetCarbsG),
    targetFatG:     Number(r.targetFatG),
    // Passed through unparsed: the backend stringifies for its TEXT column, and re-serialising
    // here would just be a second place for the two shapes to disagree.
    ingredients:    r.ingredients ?? [],
    suggestedTime:  r.suggestedTime ? String(r.suggestedTime) : null,
  } satisfies LocalMealPlanMeal));

  const planMealAnswers = ((raw.planMealAnswers ?? []) as Record<string, unknown>[]).map(r => ({
    id:          String(r.id),
    planMealId:  String(r.planMealId),
    logDate:     String(r.logDate),
    answer:      r.answer ? String(r.answer) : 'no',
    answeredAt:  r.answeredAt ? String(r.answeredAt) : null,
    updatedAt:   r.updatedAt ? String(r.updatedAt) : null,
    deletedAt:   r.deletedAt ? String(r.deletedAt) : null,
    estCalories: r.estCalories == null ? null : Number(r.estCalories),
    estProteinG: r.estProteinG == null ? null : Number(r.estProteinG),
    estCarbsG:   r.estCarbsG == null ? null : Number(r.estCarbsG),
    estFatG:     r.estFatG == null ? null : Number(r.estFatG),
    estBiasKcal: r.estBiasKcal == null ? null : Number(r.estBiasKcal),
    estBasis:    r.estBasis == null ? null : String(r.estBasis),
  } satisfies LocalPlanMealAnswer));

  // Everything this page writes, named once. `count` is summed from the same object `applyDelta`
  // is handed, so a table cannot be written without being counted (#2543): the hand-written sum
  // this replaced left out `supplements`, and a page whose only change was a supplement definition
  // reported `synced: 0` — which callers read as "nothing changed" and skipped invalidating.
  const delta = { bodyMetrics, moodLogs, sleepSessions,
    workoutSessions, activityLogs, fitnessTests, prescribedRuns, programs, programSessions, sessionExercises,
    schedules, scheduleDays, progressionStyles, styleSets,
    foodItems, foodLogs, supplements, supplementLogs, injuries,
    exerciseLogs, setLogs, personalRecords: serverBests, ouraDaily, ouraDailySummary, ouraDailyDerived, dayCheckins,
    mealPlans, mealPlanVariants, mealPlanMeals, planMealAnswers };

  let prunedPrograms = 0;
  let prunedBests = 0;
  let bestsReadFailed = false;
  // #3654: which domains this page changes on the device, read before it is applied (see
  // `pull-freshness.ts`). An incremental pull re-sends the server's overlap; a full re-pull or a
  // restore counts every row, as before.
  const isFresh = fullResync || restore ? everyRowIsFresh : freshnessFor(store!);
  const byId = (r: { id: string }) => r.id;
  let fresh = noSyncedDomains();
  try {
    await withApplyLock(async () => {
      // Waiting for the lock can outlast a sign-out: `clearLocalStoreData` empties the tables and
      // drops the cached store, so this pull would write the old account's rows back under the wipe.
      if (getLocalStore(userId) !== store) { abandoned = true; return; }
      if (bestsComplete) {
        try {
          const local = new Map((await store!.getPersonalRecords()).map(b => [b.exerciseName, b]));
          personalRecords = serverBests.filter(b => {
            const have = local.get(b.exerciseName);
            return !have || have.estimated1rm !== b.estimated1rm || have.achievedAt !== b.achievedAt || have.exerciseId !== b.exerciseId;
          });
          delta.personalRecords = personalRecords;
        } catch (err) {
          // Same as the applyDelta failure below: a broken local schema throws here, so report a failed page.
          logError('[pullDelta] reading local bests failed — local store may be out of schema:', err);
          bestsReadFailed = true;
          return;
        }
      }
      try {
        fresh = {
          biometrics: await isFresh('body_metrics', bodyMetrics, r => r.date) ||
                      await isFresh('mood_logs', moodLogs, r => r.logDate) ||
                      await isFresh('sleep_sessions', sleepSessions, byId),
          // A program's or a style's children ride only with a changed parent (LB-66), so the parents decide.
          programs:   await isFresh('local_programs', programs, byId) ||
                      await isFresh('local_progression_styles', progressionStyles, byId),
          workouts:   await isFresh('workout_sessions', workoutSessions, byId) ||
                      await isFresh('exercise_logs', exerciseLogs, byId) ||
                      await isFresh('set_logs', setLogs, byId),
          // `food_items` has no server `updated_at`, so a held food cannot be told unchanged from
          // changed: a food this device lacks counts, and so does any tombstone, since a merge's keeper
          // rides with one (#3476). A food re-sent beside a re-sent log is held and counts for nothing.
          nutrition:  await isFresh('food_logs', foodLogs, byId) ||
                      (foodItems.length > 0 && await isFresh('food_items', foodItems.filter(f => !f.deletedAt), byId)) ||
                      foodItems.some(f => f.deletedAt),
          supplements: await isFresh('supplements', supplements, byId) ||
                       await isFresh('supplement_logs', supplementLogs, byId),
          activity:    await isFresh('activity_logs', activityLogs, byId),
          fitnessTests: await isFresh('fitness_tests', fitnessTests, byId),
          running:     await isFresh('prescribed_runs', prescribedRuns, byId),
          injuries:    await isFresh('injuries', injuries, byId),
          ouraDaily:   await isFresh('oura_daily', ouraDaily, r => r.day),
          dayCheckins: await isFresh('day_checkins', dayCheckins, r => `${r.logDate}|${r.phase}`),
          // Variants and meals ride their plan's page, so the plan and the answers decide.
          mealPlans:   await isFresh('meal_plans', mealPlans, byId) ||
                       await isFresh('plan_meal_answers', planMealAnswers, byId),
        };
      } catch (err) {
        // A read that fails here must not cost the pull: count the page as the old code did.
        logError('[pullDelta] reading held rows failed — counting every pulled row as a change:', err);
        fresh = {
          biometrics: true, programs: true, workouts: true, nutrition: true, supplements: true, activity: true,
          fitnessTests: true, running: true, injuries: true, ouraDaily: true, dayCheckins: true, mealPlans: true,
        };
      }
      await store!.applyDelta(delta);
      // RV-174: a deleted program or style leaves no row in any delta, so the mirror is pruned to the
      // server's roster. Only when the server sent one — an absent roster must never read as "none".
      const asIds = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined);
      prunedPrograms = await store!.pruneProgramStructure(asIds(raw.programRoster), asIds(raw.progressionStyleRoster));
      if (bestsComplete) prunedBests = await store!.prunePersonalRecords(serverBests.map(b => b.exerciseName));
      await store!.setLastSyncAt(raw.syncedAt);
    });
  } catch (err) {
    // A broken local schema throws here, not at the fetch — and this used to propagate straight
    // out of pullDelta into a bare .catch(() => null), so the owner saw "Sync failed" with no
    // clue that the fault was on the device (2026-08-02). Report it as a failed page: the caller
    // already backs off correctly, and the cause is now in the device log.
    logError('[pullDelta] applyDelta failed — local store may be out of schema:', err);
    return null;
  }
  if (abandoned || bestsReadFailed) return null;
  const count = Object.values(delta).reduce((n, rows) => n + rows.length, 0);

  return {
    count: count + prunedPrograms + prunedBests,
    // Each flag is raised by a row that changes the device (`fresh`, #3654), not by every row the page
    // carried: the server's overlap re-sends rows the device already holds.
    domains: {
      biometrics:  fresh.biometrics,
      programs:    prunedPrograms > 0 || fresh.programs,
      // set_logs are cursored on their own `updated_at`, so a set edited on its own arrives without
      // its exercise log — and every workout summary is derived from sets.
      workouts:    fresh.workouts || personalRecords.length > 0 || prunedBests > 0,
      nutrition:   fresh.nutrition,
      supplements: fresh.supplements,
      activity:    fresh.activity,
      fitnessTests: fresh.fitnessTests,
      running:     fresh.running,
      injuries:    fresh.injuries,
      // `ouraDailySummary` / `ouraDailyDerived` deliberately raise nothing: the phone is their only
      // writer, so a pull carries them back only as the echo of its own backup push (or a restore),
      // and invalidating every Oura-derived cache on each echo would blank first paint for no change.
      ouraDaily:   fresh.ouraDaily,
      dayCheckins: fresh.dayCheckins,
      // Rides the mealPlans flag rather than getting its own: the answers only mean anything
      // beside the plan they answer, and every consumer that reacts to one needs the other.
      mealPlans:   fresh.mealPlans,
    },
    // Old servers omit hasMore entirely, which reads as false — one page, done:
    // fully backwards compatible.
    syncedAt: raw.syncedAt,
    hasMore: Boolean((raw as { hasMore?: boolean }).hasMore),
  };
  }

  let sinceIso = lastSync.toISOString();
  let total = 0;
  // Surfaced on the outer return so a restore driver (restoreFromCloud) can keep pulling
  // past the 20-page-per-call cap until the server reports the delta is fully drained.
  let hasMore = false;
  const domains = noSyncedDomains();
  for (let pageN = 0; pageN < 20; pageN++) {
    const pageResult = await pullPage(sinceIso);
    if (!pageResult) {
      // Only a first-page failure is a "dead network" signal worth backing off —
      // a later-page failure mid-pagination keeps its partial progress (already
      // persisted via setLastSyncAt inside pullPage) and retries promptly next time.
      if (abandoned) return null;
      if (pageN === 0) {
        consecutivePullFailures += 1;
        pullBackoffUntil = Date.now() + serverBackoffMs(consecutivePullFailures);
        return null;
      }
      // Partial progress persisted; more likely remains — let a restore loop resume
      // from the persisted cursor rather than treating this as fully drained.
      return { synced: total, domains, hasMore: true };
    }
    total += pageResult.count;
    mergeSyncedDomains(domains, pageResult.domains);
    sinceIso = pageResult.syncedAt;
    hasMore = pageResult.hasMore;
    if (!pageResult.hasMore) break;
  }
  consecutivePullFailures = 0;
  pullBackoffUntil = 0;
  lastSyncMs = Date.now();
  // #2752: once per install, after a pull that drained, clear the ring nights this device pulled
  // before the rollup stopped re-minting ids. Best-effort: a failure leaves the flag unset and the
  // next drained pull tries again.
  if (!hasMore) {
    const swept = await sweepGhostBleSleep(userId).catch(() => 0);
    if (swept > 0) domains.biometrics = true;
  }
  // hasMore stays true if we hit the 20-page cap with the server still reporting more.
  return { synced: total, domains, hasMore };
}

const GHOST_BLE_SLEEP_SWEEP_KEY = 'bleSleepGhostSweep2752';
/** How far before the server's read a local row's `updated_at` must be to count. A rollup that
 *  started before the id list was read and committed after it stamps its rows with its own start
 *  time; an hour is far beyond any rollup transaction, and every real ghost predates #2749. */
const GHOST_BLE_SLEEP_MARGIN_MS = 60 * 60 * 1000;

/**
 * #2752. Before #2749 the ring rollup hard-deleted every BLE night it re-rolled and reinserted it
 * under a fresh id, so this device may still hold the old ids as synced rows the server no longer
 * has. No tombstone will ever arrive for them, and Restore from cloud only upserts. This reads the
 * server's full id list (`/api/sync/sleep-ids`, live and tombstoned) and deletes the local synced
 * `ble:` rows missing from it. Device-only and local-only: nothing on the server changes.
 *
 * Runs once per install (a `sync_meta` flag), and again after every Restore from cloud (`force`).
 * Returns the number of rows removed; 0 when skipped or when the read fails.
 */
export async function sweepGhostBleSleep(userId: string, opts: { force?: boolean } = {}): Promise<number> {
  const store = getLocalStore(userId);
  if (!store) return 0;
  if (!opts.force && await store.getSyncMeta(GHOST_BLE_SLEEP_SWEEP_KEY)) return 0;
  let body: { asOf?: unknown; ids?: unknown };
  try {
    const res = await fetch('/api/sync/sleep-ids');
    if (!res.ok) return 0;
    body = await res.json();
  } catch {
    return 0;
  }
  const asOf = typeof body.asOf === 'string' ? new Date(body.asOf) : null;
  const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === 'string') : null;
  // An empty list is never taken as "the server has no nights": read as an answer, it would empty
  // the local ring history. Unset flag, so a later pull retries.
  if (!asOf || Number.isNaN(asOf.getTime()) || !ids || ids.length === 0) return 0;
  const removed = await store.deleteGhostBleSleepRows(new Set(ids), new Date(asOf.getTime() - GHOST_BLE_SLEEP_MARGIN_MS));
  await store.setSyncMeta(GHOST_BLE_SLEEP_SWEEP_KEY, new Date().toISOString());
  return removed;
}

/**
 * Full-history restore driver. Seeds the sync cursor to epoch ONCE, then drains the
 * `?mode=restore` pull (server unclamps the 90-day floor → full history) page-by-page,
 * across pullDelta's 20-page-per-call cap, until the server reports nothing more.
 *
 * Resumable: each page persists the advancing cursor (setLastSyncAt inside pullPage), and
 * the loop uses fullResync=false so it reads that persisted cursor rather than re-seeding
 * epoch every call (the review's fullResync-vs-resumable fix). An interrupted restore
 * continues from where it stopped. Device-only (getLocalStore is null on web).
 *
 * NOTE: this drains the shared day-grained delta (sleep/oura_daily/body_metrics/…). The
 * high-volume Track-B time-series (intraday HR, coarse buckets) are NOT restored here and have no
 * driver. `/api/sync/oura-timeseries` was deleted 2026-08-10 (Q-136) — it had sat unreachable since
 * it was written, because this driver never was. `repo.getOuraTimeseriesDelta` is still there and
 * still tested, so whoever writes the driver has the DB half waiting; see Q-180.
 */
export async function restoreFromCloud(
  userId: string,
  onProgress?: (syncedSoFar: number) => void,
  /** Where the drain starts (an ISO instant on the server's `updated_at` axis). Default epoch = the
   *  whole history. A caller that only needs rows changed since a known moment (the end of "Import
   *  more history", issue 2713) passes that moment: the same drain, the same applyDelta (which only
   *  overwrites `synced` rows, so unsynced local edits survive), bounded to that span. */
  since: string = new Date(0).toISOString(),
): Promise<{ synced: number; failed: boolean; domains: SyncedDomains } | null> {
  const store = getLocalStore(userId);
  if (!store) return null;
  // Every page's flags, ORed, so the caller can invalidate what the restore wrote (#2550). Each
  // pull here advances the cursor, so no later pull will ever carry these flags again — and a
  // failed restore still returns the flags of the pages it did apply, because those rows landed.
  const domains = noSyncedDomains();
  // A deliberate user action — clear any pull backoff so a recent transient failure
  // doesn't silently no-op the restore.
  _resetSyncBackoff();
  // Seed epoch once (covers the "restore on an already-synced device" case); the loop
  // then advances the persisted cursor and never re-seeds epoch.
  await store.setLastSyncAt(since);
  let total = 0;
  // Safety bound far above any real day-grained history (1000 × 20 pages × 500 rows).
  for (let guard = 0; guard < 1000; guard++) {
    const res = await pullDelta(userId, /*force*/ true, /*fullResync*/ false, /*restore*/ true);
    // A dead pull attempt (network/auth/rate-limit) must not be reported as a completed
    // restore of zero records — the cursor is already persisted up to the last successful
    // page, so this is resumable, but the caller needs to know to retry, not treat it as done.
    if (!res) return { synced: total, failed: true, domains };
    total += res.synced;
    mergeSyncedDomains(domains, res.domains);
    onProgress?.(total);
    if (!res.hasMore) break;
  }
  // #2752: Restore from cloud upserts and never removes, so it is also where the ghost sweep reruns.
  const swept = await sweepGhostBleSleep(userId, { force: true }).catch(() => 0);
  if (swept > 0) domains.biometrics = true;
  return { synced: total, failed: false, domains };
}

/**
 * The dose a `supplement_logs` mutation was actually taken at (BF-3).
 *
 * A mutation queued offline can drain days later. `logSupplement` falls back to the definition's
 * CURRENT dose when the payload carries none — right for the web route, where the log and the stamp
 * are the same instant, and wrong here: after a titration it would write the new dose onto an old
 * act, which is the exact rewrite these columns exist to stop.
 *
 * The local row already holds what was stamped at log time (`upsertSupplementLog` fills it from the
 * local definition), so reading it back is what closes that window — and it closes it for the
 * INSTALLED client, which sends no dose and does not need to change.
 *
 * Anything else is passed through untouched. A read that fails falls back to the original payload:
 * a mutation pushed without its dose is worse than one not pushed at all only if it is also wrong,
 * and the server's fallback is the definition, which is what today already does.
 */
async function enrichPayload(
  store: Awaited<ReturnType<typeof getLocalStore>>,
  m: { domain: string; date: string; payload: Record<string, unknown> },
): Promise<Record<string, unknown>> {
  if (m.domain !== 'supplement_logs' || m.payload.deleted) return m.payload;
  if (typeof m.payload.supplementId !== 'string') return m.payload;
  try {
    const rows = await store!.getSupplementLogs(String(m.payload.logDate ?? m.date));
    // BF-69 — the manual contribution specifically. A day can hold a meal's dose too, and a bare
    // `find` on supplementId would enrich the tick's mutation with the meal's amount.
    const row = rows.find(r => r.supplementId === m.payload.supplementId && (r.source ?? 'manual') === 'manual');
    if (!row) return m.payload;
    return {
      ...m.payload,
      amount: row.amount ?? null,
      unit: row.unit ?? null,
      doseText: row.doseText ?? null,
      // LA-97 — the same argument as the dose, for the four columns OR-102a added and this payload
      // never carried. Without them the server stamps `taken_at` at push time and re-reads the
      // CURRENT vial, so an offline tick's frozen reconstitution is replaced by whichever vial is
      // current when sync happens. That is the rewrite the freeze exists to prevent, one layer up.
      //
      // Sent as explicit nulls rather than omitted: a log genuinely taken with no vial on file must
      // stay that way, and `frozenReconstitution()` already refuses to render unless all three are
      // present, so a null triple is a meaningful value rather than a gap to fill.
      takenAt: row.takenAt ?? null,
      vialStrengthMg: row.vialStrengthMg ?? null,
      vialWaterMl: row.vialWaterMl ?? null,
      vialUnitsPerMl: row.vialUnitsPerMl ?? null,
    };
  } catch {
    return m.payload;
  }
}

type PushResult = { pushed: number } | null;
const pushRunning = new Map<string, Promise<PushResult>>();
const pushTrailing = new Map<string, Promise<PushResult>>();

/**
 * LB-151: at most ONE drain of the outbox per user at a time. Eleven call sites reach this (the pull
 * gesture, the sync-health card, per-domain writes, push-then-revalidate …), and two overlapping
 * calls both read the same pending rows and both POSTed them. Measured harmless for the writes that
 * matter (completion is stamped `WHERE completed_at IS NULL`, logs upsert by id) but the whole batch
 * went up twice.
 *
 * A call that arrives mid-drain does NOT just get the running drain's result: that drain read the
 * outbox before this caller's mutation existed, so answering from it would leave the mutation for
 * some later push. It gets ONE trailing drain instead, shared by every caller that arrives while the
 * first is running — so the queue is never drained twice at once and nothing queued is skipped.
 */
export function pushMutations(userId: string): Promise<PushResult> {
  const running = pushRunning.get(userId);
  if (!running) {
    const run = pushMutationsOnce(userId).finally(() => pushRunning.delete(userId));
    pushRunning.set(userId, run);
    return run;
  }
  let trailing = pushTrailing.get(userId);
  if (!trailing) {
    trailing = running
      .catch(() => null)
      .then(() => { pushTrailing.delete(userId); return pushMutations(userId); });
    pushTrailing.set(userId, trailing);
  }
  return trailing;
}

/**
 * #3369: drain only this account's own queued writes, through the store before the owner gate has
 * claimed it. The one caller is the device-owner check, which is about to wipe a store it cannot
 * attribute and first tries to save what the signed-in account queued. **Skips the stranded-row
 * sweeps below**: they re-queue local rows under `userId`, which on a store of unknown ownership is
 * exactly the adoption the wipe exists to prevent. Never throws; a failed push loses nothing that
 * the wipe was not going to lose anyway.
 *
 * `signal` is the caller's cap: no new request starts once it aborts, and an in-flight one is
 * cancelled. The caller waits for this to return before it wipes, so it never overlaps the wipe.
 */
export async function pushOwnOutboxBeforeWipe(userId: string, signal?: AbortSignal): Promise<void> {
  try {
    const store = getUngatedLocalStore(userId);
    if (store) await pushMutationsOnce(userId, store, signal);
  } catch { /* best effort */ }
}

async function pushMutationsOnce(userId: string, ungatedStore?: LocalStore, signal?: AbortSignal): Promise<PushResult> {
  const store = ungatedStore ?? getLocalStore(userId);
  if (!store) return null;
  const outboxOnly = ungatedStore !== undefined;

  // K3: seed the dead-letter badge + fire a one-time toast for any workout that
  // dead-lettered. Runs before the backoff gate so the badge reflects reality even
  // when the push itself is held back.
  reconcileDeadLetters(userId).catch(() => {});

  if (Date.now() < push5xxUntil) return null;

  // #3369: before anything is read from the outbox. A device that holds data from before an admin
  // reset wipes it here, outbox included, instead of sending it under the fresh sign-in.
  if (await verifyDataEpoch(userId) !== 'ok') return null;

  // Re-queue workouts stranded by a double failure (POST threw AND queueMutation
  // threw): pending locally, absent from the outbox. Grace period avoids racing
  // a direct POST that is still in flight.
  const strandedCutoff = new Date(Date.now() - 5 * 60_000).toISOString();
  if (!outboxOnly) {
    try {
      const stranded = await store.getStrandedPendingWorkouts(strandedCutoff);
      for (const h of stranded) {
        for (const el of h.exerciseLogs) {
          const { date, payload } = buildWorkoutLogPayload(h.session, el);
          await store.queueMutation({ userId, domain: 'workout_log', date, payload });
        }
      }
    } catch { /* sweep is best-effort; the normal queue still drains */ }
  }

  // Heal food logs stranded by the D-1 envelope drop: their food_item never
  // reached the server, so re-queue the item (ordered ahead) and re-open the log.
  // One-shot per row — a healed log leaves the 'failed' set, so this can't loop.
  try {
    if (!outboxOnly) await store.requeueStrandedFoodItems(userId);
  } catch { /* best-effort; the normal queue still drains */ }

  // DV-8 heal: food-log DELETE tombstones left `pending` with their outbox entry already gone,
  // by the confirm-ordering bug fixed below. The fix stops new ones; it cannot reach the 36 that
  // were already stranded, because nothing retries a mutation that is no longer queued and
  // `applyDelta` only overwrites `synced` rows. Re-queued, never marked synced — see the backend
  // method for why that distinction is the whole point.
  //
  // Self-limiting rather than one-shot: a re-queued tombstone has an outbox entry, so the next
  // sweep does not see it. If its push fails the entry stays and it still is not re-swept.
  try {
    if (!outboxOnly) await store.requeueStrandedFoodTombstones(userId, strandedCutoff);
  } catch { /* best-effort; the normal queue still drains */ }

  const pending = await store.getPendingMutations(userId);
  if (pending.length === 0) return { pushed: 0 };

  // Push in small chunks. A `workout_log` mutation costs ~8 queries + 2
  // transactions server-side; flushing a large backlog in one request can
  // saturate the DB connection pool. Bounding each request keeps load flat.
  const PUSH_CHUNK_SIZE = 5;
  const confirmed: typeof pending = [];
  // Issue 2721: confirmed mutations the server skipped because it already held a newer copy.
  const superseded = new Set<string>();
  // #5255: confirmed edits the server skipped because the row is deleted.
  const skippedDeleted = new Set<string>();
  const droppedLogs = new Set<string>();
  const droppedSupplements = new Set<string>();
  const droppedActivities = new Set<string>();
  let removedNights = 0;
  let tellRemovedNight = false;
  let anyRequestOk = false;

  for (let i = 0; i < pending.length; i += PUSH_CHUNK_SIZE) {
    if (signal?.aborted) break;
    const chunk = pending.slice(i, i + PUSH_CHUNK_SIZE);
    let res: Response;
    try {
      res = await fetch('/api/sync/push', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mutations: await Promise.all(
            chunk.map(async m => ({ id: m.id, domain: m.domain, date: m.date, payload: await enrichPayload(store, m) })),
          ),
        }),
      });
    } catch {
      break;          // network gone — stop; remaining mutations retry next sync
    }
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) {
        consecutive5xx += 1;
        push5xxUntil = Date.now() + serverBackoffMs(consecutive5xx);
        break; // server overloaded/rate-limited — stop hammering, retry later
      }
      // A non-429 4xx means the server rejected the whole chunk before it could
      // return per-mutation results (envelope-level validation failure) — never
      // a signal about mutations queued behind it. Quarantine this chunk via the
      // normal attempts/dead-letter path and keep draining the rest of the
      // backlog, instead of blocking every sibling mutation forever.
      await store.recordMutationFailures(
        chunk.map(m => ({ id: m.id, error: `push rejected: HTTP ${res.status}` })),
      ).catch(() => {});
      continue;
    }
    anyRequestOk = true;

    const result = await res.json() as {
      processed: number;
      errors: Array<{ id?: string; domain: string; date: string; error?: string; retryable?: boolean }>;
      warnings?: Array<{ id?: string; warning?: string }>;
    };
    // Confirm by outbox id. Failed rows stay queued; resolveFailedOutboxIds
    // degrades to domain:date matching against pre-id servers.
    const failed = resolveFailedOutboxIds(chunk, result.errors);
    confirmed.push(...chunk.filter(m => !failed.has(m.id)));
    for (const w of result.warnings ?? []) {
      if (w.id && w.warning === SUPERSEDED_WARNING && !failed.has(w.id)) superseded.add(w.id);
      if (w.id && (w.warning === FOOD_LOG_DELETED_WARNING || w.warning === SUPPLEMENT_DELETED_WARNING || w.warning === ACTIVITY_DELETED_WARNING
        || w.warning === SLEEP_NIGHT_REMOVED_WARNING) && !failed.has(w.id)) {
        skippedDeleted.add(w.id);
      }
    }

    // Q-475: a database that cannot write reaches us as HTTP 200 with per-item errors, because
    // pushMutations catches per mutation — which is what makes the poison-pill rule work, and is
    // also why a dead database used to be indistinguishable from a validation rejection here. The
    // server now says which it is; these must NOT be counted against MAX_MUTATION_ATTEMPTS, for
    // the same reason the transport failures below are not. Without this, ~42.5 minutes of outage
    // (30 s → 2 m → 8 m → 32 m, then dead-letter) strands every queued mutation behind a
    // per-item-only retry UI.
    const rejected = [...failed.entries()].filter(([, f]) => !f.retryable);
    const serverUnavailable = failed.size > rejected.length;

    if (rejected.length) {
      // Per-item server rejections: bump attempts / schedule backoff / dead-letter
      // at MAX_MUTATION_ATTEMPTS. Transport failures (catch/!res.ok above) are
      // deliberately NOT counted — they say nothing about the mutation itself.
      await store.recordMutationFailures(
        rejected.map(([id, f]) => ({ id, error: f.error })),
      ).catch(() => {});
    }

    if (serverUnavailable) {
      // Same treatment as a 5xx: the rows stay queued, untouched, and the whole queue backs off
      // rather than pushing at full cadence into a server that cannot write. Breaking also stops
      // the remaining chunks, which would fail identically.
      consecutive5xx += 1;
      push5xxUntil = Date.now() + serverBackoffMs(consecutive5xx);
      break;
    }

    // Cleared only once this chunk is known NOT to be a server-unavailable one — a 200 carrying
    // nothing but "the database is down" must escalate the backoff like a 5xx, not reset it to
    // 30 s on every attempt.
    consecutive5xx = 0;
    push5xxUntil = 0;
  }

  // K3: refresh the badge/toast now that this push may have dead-lettered rows.
  reconcileDeadLetters(userId).catch(() => {});

  if (confirmed.length === 0) return anyRequestOk ? { pushed: 0 } : null;

  // DV-8: the outbox is cleared AFTER each row is confirmed locally, never before. The loop
  // below is a hundred lines of per-domain arms, any of which can throw on a local read or
  // write; with the delete up front, one throw left every remaining row `pending` with its
  // outbox entry already gone. Nothing retries a mutation that is no longer queued and
  // `applyDelta` only overwrites `synced` rows, so those rows were stranded permanently — 36
  // food tombstones over 14 days plus a set_logs row, measured on the phone.
  //
  // This is the same rule the Oura history cursor already follows: only advance past what is
  // durably recorded. A re-push is free (every domain's handler is idempotent); a lost
  // confirmation is not.
  const confirmedIds: string[] = [];

  // Mark confirmed local records as synced. `batchIds` because this loop runs BEFORE
  // `deleteMutations`: a confirm guard that asks "is another mutation still queued for this row?"
  // must not count the ones it is confirming, or it never fires (LA-165).
  const batchIds = confirmed.map(m => m.id);
  for (const m of confirmed) {
    try {
    if (m.domain === 'body_metrics') {
      const recs = await store.getBodyMetrics(m.date);
      const rec = recs.find(r => r.date === m.date);
      if (rec) await store.upsertBodyMetric({ ...rec, syncStatus: 'synced' });
    } else if (m.domain === 'mood_logs') {
      const recs = await store.getMoodLogs(m.date);
      const rec = recs.find(r => r.logDate === m.date);
      if (rec) await store.upsertMoodLog({ ...rec, syncStatus: 'synced' });
    } else if (m.domain === 'food_logs') {
      // DV-5, identical to the activity_logs arm below and for the identical reason: a delete
      // cannot confirm through the upsert round-trip, because `getFoodLogs` filters
      // `deleted_at IS NULL` and never finds the row. The `if (rec)` guard then silently does
      // nothing while the outbox entry is dropped, so the tombstone stays `pending` forever and
      // `applyDelta` — which only overwrites `synced` rows — can never correct it again.
      if (m.payload.deleted) {
        const id = m.payload.id as string | undefined;
        if (id) await store.markFoodLogSynced(id);
      } else if (skippedDeleted.has(m.id)) {
        // #5255. Left as a live row it would stay on the day: the server wrote nothing, so no later
        // pull has a change to deliver. Tombstoned as a confirmed delete of this phone's own is.
        const id = m.payload.id as string;
        await store.deleteFoodLog(id);
        await store.markFoodLogSynced(id);
        droppedLogs.add(id);
      } else {
        const recs = await store.getFoodLogs(m.date);
        const rec = recs.find(r => r.id === m.payload.id);
        if (rec) await store.upsertFoodLog({ ...rec, syncStatus: 'synced' });
      }
    } else if (m.domain === 'supplement_logs') {
      if (m.payload.deleted) {
        // DV-5 sibling: `getSupplementLogs` filters `deleted_at IS NULL`, so the tombstone is
        // never found by the read-then-upsert path below and stays `pending` forever.
        const supplementId = m.payload.supplementId as string | undefined;
        const logDate = (m.payload.logDate as string | undefined) ?? m.date;
        if (supplementId) await store.markSupplementLogSynced(supplementId, logDate);
      } else {
        const recs = await store.getSupplementLogs(m.date);
        const rec = recs.find(r => r.supplementId === (m.payload.supplementId as string) && (r.source ?? 'manual') === 'manual');
        if (rec) await store.upsertSupplementLog({ ...rec, syncStatus: 'synced' });
      }
    } else if (m.domain === 'supplements') {
      // Flip the local row back to synced so the next pull is allowed to update it again —
      // without this arm the row stays 'pending' forever and the new clobber guard would make
      // it permanently unreachable by sync (Q-124).
      if (typeof m.payload.id === 'string') {
        if (skippedDeleted.has(m.id)) {
          // #5255, as for a food log above.
          await store.deleteSupplement(m.payload.id);
          droppedSupplements.add(m.payload.id);
        }
        await store.markSupplementSynced(m.payload.id);
      }
    } else if (m.domain === 'injuries') {
      if (m.payload.deleted) {
        // DV-5 sibling: `getInjuries` filters `deleted_at IS NULL`.
        const id = m.payload.id as string | undefined;
        if (id) await store.markInjurySynced(id);
      } else {
        const recs = await store.getInjuries();
        const rec = recs.find(r => r.id === m.payload.id);
        if (rec) await store.upsertInjury({ ...rec, syncStatus: 'synced' });
      }
    } else if (m.domain === 'saved_meals') {
      // Flip the local row to synced; a synced tombstone (offline delete) then gets
      // pruned by the next hydrateSavedMeals pass against the server list.
      if (typeof m.payload.id === 'string') await store.markSavedMealSynced(m.payload.id);
    } else if (m.domain === 'plan_meal_answers') {
      // DV-5 sibling, and the worst of them: this domain had no confirm arm at all, so every
      // answer stayed `pending` after a successful push — not only the deletes — and applyDelta
      // gates each plan_meal_answers column on `sync_status='synced'`. One mark covers both arms.
      const planMealId = m.payload.planMealId as string | undefined;
      const logDate = (m.payload.logDate as string | undefined) ?? m.date;
      if (planMealId) await store.markPlanMealAnswerSynced(planMealId, logDate);
    } else if (m.domain === 'day_checkins') {
      const rec = await store.getDayCheckin(m.date, String(m.payload.phase ?? 'evening'));
      if (rec) await store.upsertDayCheckin({ ...rec, syncStatus: 'synced' });
    } else if (m.domain === 'activity_logs') {
      // A delete cannot confirm through the upsert round-trip below (Q-328): `getActivityLogs`
      // filters `deleted_at IS NULL`, so the row is never found, and `upsertActivityLog` omits
      // `deleted_at` from its columns anyway. Flipping it to synced is also what makes the
      // tombstone prunable by the next pull, which checks `sync_status='synced'`.
      if (m.payload.deleted) {
        const id = m.payload.id as string | undefined;
        if (id) await store.markActivityLogSynced(id);
      } else if (skippedDeleted.has(m.id)) {
        // #5256, as for a food log above.
        const id = m.payload.id as string;
        await store.softDeleteActivityLogPending(id);
        await store.markActivityLogSynced(id);
        droppedActivities.add(id);
      } else {
        const recs = await store.getActivityLogs(m.date);
        const rec = recs.find(r => r.id === (m.payload.id as string));
        if (rec) await store.upsertActivityLog({ ...rec, syncStatus: 'synced' });
      }
    } else if (m.domain === 'fitness_tests') {
      const recs = await store.getFitnessTests(m.date);
      const rec = recs.find(r => r.id === (m.payload.id as string));
      if (rec) await store.upsertFitnessTest({ ...rec, syncStatus: 'synced' });
    } else if (m.domain === 'prescribed_run') {
      const recs = await store.getPrescribedRuns(m.date);
      const rec = recs.find(r => r.id === (m.payload.id as string));
      if (rec) await store.upsertPrescribedRun({ ...rec, syncStatus: 'synced' });
    } else if (m.domain === 'workout_log') {
      // Mark just this exercise's log/set rows (and the session) as synced —
      // never every exercise under the session (see markWorkoutSynced).
      const wsId = m.payload.workoutSessionId as string | undefined;
      const exerciseLogId = m.payload.exerciseLogId as string | undefined;
      if (wsId && exerciseLogId) await store.markWorkoutSynced(wsId, exerciseLogId);
      // A superseded `workout_log` needs no sweep (issue 2721 note): its replay reuses the server's
      // set ids and adds no phantom sets, while its local sets stay unsynced until the next pull, so
      // dropping them here would blank the log until then.
    } else if (m.domain === 'session_rpe' || m.domain === 'complete_workout') {
      const wsId = m.payload.workoutSessionId as string | undefined;
      if (wsId) await store.markSessionSynced(wsId, batchIds);
    } else if (m.domain === 'exercise_log_edit' || m.domain === 'exercise_log_delete') {
      // LA-165. The local write marked the log and its sets 'pending' so a pull could not revert it.
      const exerciseLogId = m.payload.exerciseLogId as string | undefined;
      if (exerciseLogId) await store.markExerciseLogSynced(exerciseLogId, batchIds);
      // Issue 2721: the server kept a newer copy. Its sets come down on the next pull; a set this
      // stale edit added locally never will, so it goes now.
      if (exerciseLogId && superseded.has(m.id)) await store.dropUnpulledSetsOfSupersededLog(exerciseLogId);
    } else if (m.domain === 'workout_session_delete') {
      const wsId = m.payload.workoutSessionId as string | undefined;
      if (wsId) await store.markWorkoutSessionTreeSynced(wsId, batchIds);
    } else if (m.domain === 'sleep_session') {
      // Local row id (its own PK, distinct from the server-side oura_id dedup key) —
      // same convention as workout_log/activity_logs above.
      const id = m.payload.id as string | undefined;
      if (id) await store.markSleepSessionSynced(id);
    } else if (m.domain === 'manual_sleep') {
      // #2338. `upsertManualSleepLocally` wrote the night as 'pending'; without this the row would
      // stay pending and every later pull would skip it, so a server-side edit never arrived.
      const id = m.payload.id as string | undefined;
      if (id) await store.markManualSleepSynced(id, batchIds);
    } else if (m.domain === 'manual_bedtime') {
      // #2547. The card wrote the bedtime to the night's local row as 'pending'; without this the
      // row stayed pending and every later pull skipped it.
      if (!skippedDeleted.has(m.id)) {
        await store.markManualBedtimeSynced(m.date, batchIds);
      } else {
        // #5258. A night this phone has queued to enter again on that date is left alone.
        const nights = (await store.getQueuedMutationsForDomain(userId, 'manual_sleep')).filter(n => n.date === m.date);
        const entering = nights.some(n => !n.payload.deleted);
        if (!entering) await store.dropRemovedNightLocally(m.date);
        // Clearing a bedtime loses nothing, and neither does one for a night this phone removed.
        const tell = m.payload.at != null && !nights.some(n => n.payload.deleted);
        removedNights++;
        tellRemovedNight ||= tell;
      }
    } else if (m.domain === 'oura_daily_summary') {
      await store.markOuraDailySummarySynced(m.date);
    } else if (m.domain === 'oura_daily_derived') {
      await store.markOuraDailyDerivedSynced(m.date);
    }
      confirmedIds.push(m.id);
    } catch (err) {
      // Deliberately NOT recorded as a mutation failure: the server applied this one, so
      // counting it toward the dead-letter budget would present a successful write as failed.
      // The entry stays queued and the next push retries it, which self-heals as soon as the
      // local write works. The cost is that a permanently-throwing arm retries forever — loud
      // in the log, and strictly better than the silent permanent strand it replaces.
      logError(`[sync] confirm failed, leaving mutation queued: ${m.domain}`, err);
    }
  }

  // Whether any of these was deleted elsewhere, not by a delete this phone still has queued.
  const deletedElsewhere = async (domain: 'food_logs' | 'supplements' | 'activity_logs', ids: Set<string>) => {
    try {
      const deleting = pendingDeletedIds(await store.getQueuedMutationsForDomain(userId, domain), domain);
      return [...ids].some(id => !deleting.has(id));
    } catch {
      return true; // unreadable queue: say so rather than stay silent
    }
  };
  if (droppedLogs.size) announceDroppedFoodLogs(droppedLogs, await deletedElsewhere('food_logs', droppedLogs));
  if (droppedSupplements.size) announceDroppedSupplements(droppedSupplements, await deletedElsewhere('supplements', droppedSupplements));
  if (droppedActivities.size) announceDroppedActivities(await deletedElsewhere('activity_logs', droppedActivities));
  if (removedNights) announceRemovedNight(tellRemovedNight);

  await store.deleteMutations(confirmedIds);

  return { pushed: confirmed.length };
}

// ── Test hooks ────────────────────────────────────────────────────────────
export function _resetSyncBackoff(): void {
  push5xxUntil = 0;
  consecutive5xx = 0;
  pullBackoffUntil = 0;
  consecutivePullFailures = 0;
  pushRunning.clear();
  pushTrailing.clear();
}
