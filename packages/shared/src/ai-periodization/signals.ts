import { readPlanning1rmHistory, readPlanningRecent1rm, readPlanningRecords } from '@trainingai/shared/workout/planning-reads'
import type { WorkoutRepository } from '@/lib/data/repository'
import type { Program } from '@trainingai/shared/types'
import { sessionSoreness } from './session-soreness'
import { todayInTz, todayMidnightUtc, toAestDay, startOfWeekInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { confidenceFactors, computeConfidence } from '@trainingai/shared/ai-periodization/confidence'
import { perExerciseRpeDelta, rpeTrendFromSets } from '@trainingai/shared/ai-periodization/expected-rpe'
import { effortRpeDelta, tappedEffort, type LatestEffortAnswer } from '@trainingai/shared/ai-periodization/autoregulation'
import { computeVolumeAcwr, acwrBaselineDaysRemaining } from '@trainingai/shared/ai-periodization/acwr'
import { latestIllnessFromDerived, type IllnessFlag } from '@trainingai/shared/health/illness-radar'
import { beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { loadNightTemperature } from '@/lib/health/night-temperature'
import { liveReadinessReadingForDay } from '@trainingai/shared/health/live-readiness'
import { sleepDurationTrend, sleepScoreTrend } from '@trainingai/shared/health/sleep-trend'
import { moodMuscleMatches, normalizeMuscle } from '@trainingai/shared/muscles'
import { normalizeInjuryArea } from '@trainingai/shared/injury-area'
import { sessionsRemainingThisWeek } from '@trainingai/shared/schedule-utils'
import { volumeLandmarks, weeklyVolumeTarget, trainedWeekPhases } from '@trainingai/shared/ai-periodization/volume-targets'
import { isRmPlateau } from '@trainingai/shared/health/strength-projection'
import { oneRmTrendStatus } from '@trainingai/shared/1rm'
import { workingBudgetMin, planningBudgetMin } from '@trainingai/shared/workout/duration-model'
import { buildTimeProfiles, type ExerciseTimeProfile } from '@trainingai/shared/workout/time-profile'
import { robustAvgSetDurationsByExercise, buildMeasuredTimeBudget, resolveTransitionSec } from '@trainingai/shared/workout/time-audit'
import { wearByDate } from '@trainingai/shared/health/wear-confidence'
import { ouraDailyWear } from '@/lib/oura/cloud/readiness-signals-map'
import { hrvTrendReading, spo2TrendReading } from '@trainingai/shared/health/recovery-trends'
import { answeredMorningScales } from '@trainingai/shared/health/self-report'
import type { FigureSignals, FigureSignalExercise } from '@trainingai/shared/ai-periodization/prescription-figures'
import { repCompletionFromSetLogs } from '@trainingai/shared/ai-periodization/rep-completion'
import { lastDayBeforeTrainingBreak } from '@trainingai/shared/ai-periodization/training-break'
import type { LiftPreference } from '@trainingai/shared/ai-periodization/lift-preference'
import { loadLiftPreferences, liftPreferenceBases } from '@trainingai/shared/ai-periodization/lift-preference-read'

export interface PrescriptionSignals {
  trainingGoal: string
  autoApplyPrescriptions: boolean
  effectiveTimeBudgetMin: number
  sessionTimeBudgetMinutes?: number
  /** What a plan is FITTED against: the working budget less the lifter's p75 finish-early margin
   *  (#2132). Optional so a hand-built signal still fits against the working budget — read it
   *  through `fitBudgetMin`. Shown to nobody; `effectiveTimeBudgetMin` is the number he sees. */
  planningBudgetMin?: number
  exercises: Array<{
    sessionExerciseId: string
    name: string
    role: string
    muscleGroups: string[]
    muscleAssignments: Array<{ muscle: string; role: 'main' | 'secondary' }>
    baseline1rm: number | null
    current1rm: number | null
    /** Newer half of the pair the trend compares; optional so older fixtures still type. */
    latest1rm?: number | null
    /** So the prompt renders a bodyweight 1RM as a rep max, not kilograms (Q-19b). */
    exerciseType: string | null
    rm1Trend: 'up' | 'flat' | 'down'
    rm1ChangeKg: number
    avgSetDurationSec: number
    // Measured work/rest profile (null until history accrues) — see lib/workout/time-profile.ts.
    timeProfile: ExerciseTimeProfile | null
    equipment: string[]
    transitionSec: number
    // True when the 90-day estimated-1RM trend is flat (see lib/health/strength-projection).
    plateau: boolean
    // RPE autoregulation inputs (null when insufficient recent data):
    // rpeDelta = avg (actual RPE − expected RPE) over this exercise's recent sets;
    // repCompletionRate = actual ÷ prescribed reps last session.
    // #5292: all of these, and the tapped answer, read nothing from before a break of 14 days or more.
    // #4061: a tapped answer on the lift's latest log stands in for the rated delta (`effortRpeDelta`).
    rpeDelta: number | null
    repCompletionRate: number | null
    /** #4061: the lifter's tapped "How did it feel?" on the lift's latest log. Absent when untouched
     *  or unanswered, so a session without a tap builds the same signals. */
    effortAnswer?: -1 | 0 | 1
    /**
     * The exercise's own progression style, set by set — the numbers the program prescribes
     * before any model sees them (RV-202).
     *
     * Added because a failed model call had nothing to fall back on: this layer carried
     * identity, 1RM history, timing and autoregulation inputs but not one base number, so the
     * only deterministic plan available was `buildWholeSessionDeloadPrescription` — which would
     * have prescribed a DELOAD to everyone whose model call failed. That is a training decision,
     * not a degraded answer.
     *
     * Empty when the exercise has no style, or the style has no sets. A rules prescription skips
     * those exercises rather than inventing a number for them.
     */
    baseSets: Array<{ pct: number; reps: number; restSec: number }>
    /** #3896: the lift's stored preference, bounded, and the working basis a one-shot plate step is
     *  taken from. Absent when the lift has none, so a session without one builds the same signals. */
    liftPreference?: { preference: LiftPreference; basisKg: number | null }
  }>
  phase: string
  sessionsInPhase: number
  /** #3766: the program's training weeks in its phase, set by generation once the program is on one
   *  phase. Absent while it waits for the switch-over, and on callers that do not read it. */
  programPhase?: { trainingWeeksDone: number; capWeeks: number | null }
  /** #3901: the "how are we tracking" block, written by code from the plan-progress reader (`renderTrackingBlock`).
   *  Context for the model only. Absent when there is none, so a prompt without it is as before. */
  trackingBlock?: string
  hoursSinceLastSession: number | null
  consecutiveSessionDaysOfThisType: number
  // Muscle-specific soreness cross-referenced against today's session exercises.
  // soreMusclesInSession: sore muscles that appear in this session (relevant).
  // soreMusclesOutOfSession: sore but in muscles not trained today (irrelevant).
  // sorenessLogDate: which day's mood log was used ('today', 'yesterday', or 'none').
  // #3764: both sore lists hold only the ticks the lifter put there (`sessionSoreness`).
  soreMusclesInSession: string[]
  // Untouched check-in suggestions this session trains: changes no load, earns a neutral note.
  recentlyTrainedMusclesInSession: string[]
  // Lifter said "Sick / Unwell" in TODAY's readiness check-in. Drives a rest-day
  // recommendation, and deloads the session if they train anyway.
  selfReportedSick: boolean
  soreMusclesOutOfSession: string[]
  sorenessLogDate: 'today' | 'yesterday' | 'none'
  // Active (unresolved) injuries whose muscle matches something trained in today's
  // session — a stronger, more reliable signal than subjective soreness above.
  activeInjuredMusclesInSession: string[]
  // This morning's subjective check-in (phase='morning' day_checkin), null if none.
  morningCheckin: {
    wakeMood: number | null
    perceivedRecovery: number | null
    sleepQualityFeel: number | null
    restingSoreness: number | null
    illnessContext: import('@trainingai/shared/types/day-checkin').IllnessContext | null
  } | null
  rpeTrend: { avgActual: number; avgExpected: number; delta: number } | null
  repCompletionRate: number | null
  /**
   * #5090: the same two figures without the sessions from before a break of 14 days or more. The
   * emergency deload and the plan prompt (#5136) read it, and it is set only when a session was left
   * out; phase moves keep reading `rpeTrend` and `repCompletionRate`. Each lift's own figures in
   * `exercises` leave those sessions out themselves (#5292).
   */
  deloadEvidence?: Pick<PrescriptionSignals, 'rpeTrend' | 'repCompletionRate'>
  weeklyTargets: Record<string, number>
  weeklyLogged: Record<string, number>
  volumeBudgetPerMuscleGroup: Record<string, number>
  acwr: number | null
  sleepTrend: number | null
  // Quality trend over the same recent-3-vs-baseline windows, from our own
  // computeSleepScore (efficiency/stages/latency/restfulness) — null until ≥4 scored nights.
  // The rest-day rule prefers this over the duration-only sleepTrend when available.
  sleepScoreTrend: number | null
  hrvTrend: number | null
  spo2Trend: number | null
  // Last night's skin-temperature baseline z-score, readiness v8's own (`loadNightTemperature`):
  // the ring summary's z where the ring has tonight, else Oura's deviation against earlier Oura
  // nights (#3077). A pre-re-key Oura value never feeds it. Positive = fever-consistent. null
  // until that device's temperature baseline exists.
  tempZ: number | null
  // Latest persisted illness-radar reading (oura_daily_derived — last night, or the night
  // before when last night hasn't rolled up yet). null = no data or baseline still learning.
  illness: { flag: IllnessFlag; score: number } | null
  // Hook for external readiness data (e.g. Oura). Treated as one signal among
  // many — not a source of truth. null when no integration is active.
  externalReadiness: number | null
  /** `model_versions.readiness` of the row `externalReadiness` came from (#3824). Today's row can
   *  still hold a pre-#3778 score on release day, so the prompt states the cut for its scale.
   *  Omitted only by fixtures; omitted reads as the current model. */
  externalReadinessModelVersion?: string | null
  // Own whole-day training-stress (OTS) state for today — the purpose-built overtraining
  // signal (F9). null when the model gated (insufficient MET / learning).
  trainingLoadOts: number | null
  trainingLoadHigh: boolean | null
  // Own stress-resilience level (1–5) for the latest night with a reading (F9). null = no data,
  // which includes every day from the switch to the Oura API (#3077).
  resilienceLevel: number | null
  /** Oura's own resilience word (`limited` … `exceptional`), shown as Oura's, never mapped onto the 1-5 scale (#3169). */
  resilienceOura?: string | null
  /**
   * #4548: the read of Oura's resilience word failed, so "no word" would be a claim the app could not
   * make. Set whenever that read fails; the prompt uses it only when the own 1-5 level is absent (the only
   * case the word is shown), and then says the word is `unknown`. A healthy read never sets it, so a
   * healthy prompt is exactly what it was.
   */
  resilienceOuraUnread?: boolean
  confidenceTier: 1 | 2 | 3
  confidence: number
  // Plain-English factors limiting confidence (empty when the engine has full data).
  confidenceReasons: string[]
}

/** The three per-exercise inputs `prescriptionFigures` costs a row with: its muscle credit, its
 *  measured time profile and its transition time. Derived HERE, once, for the generation path
 *  (`aggregateSignals`) and the consumption-day re-cost (`loadFigureSignals`), so the two cannot
 *  cost the same row differently. */
export function figureInputsFor(
  ex: { exerciseName: string; muscleGroups: string[] },
  maps: {
    muscleAssignmentsMap: Record<string, FigureSignalExercise['muscleAssignments']>
    equipmentMap: Record<string, string[]>
    timeProfiles: Record<string, ExerciseTimeProfile>
    measuredTimeBudget: ReturnType<typeof buildMeasuredTimeBudget>
  },
): Omit<FigureSignalExercise, 'sessionExerciseId'> {
  const libraryAssignments = maps.muscleAssignmentsMap[ex.exerciseName]
  return {
    muscleAssignments: libraryAssignments && libraryAssignments.length > 0
      ? libraryAssignments
      : ex.muscleGroups.map(mg => ({ muscle: mg, role: 'main' as const })),
    timeProfile: maps.timeProfiles[ex.exerciseName] ?? null,
    transitionSec: resolveTransitionSec(ex.exerciseName, maps.equipmentMap[ex.exerciseName], maps.measuredTimeBudget),
  }
}

/** What `prescriptionFigures` needs and nothing more: the cheap loader for a path that must re-cost
 *  a stored prescription without running the whole signal aggregation (consumption-day
 *  re-evaluation, Workout Review apply). Four indexed reads, none of which call a model. */
export async function loadFigureSignals(
  repo: WorkoutRepository,
  userId: string,
  programSession: { exercises: Array<{ id: string; exerciseName: string; muscleGroups: string[] }> },
): Promise<FigureSignals> {
  const exerciseNames = programSession.exercises.map(e => e.exerciseName)
  const [timingRows, muscleAssignmentsMap, equipmentMap, timingAudit] = await Promise.all([
    repo.getSetTimingRows(userId, exerciseNames),
    repo.getExerciseMuscleAssignments(exerciseNames),
    repo.getExerciseEquipment(exerciseNames),
    repo.getTimingAuditData(userId, 90),
  ])
  const timeProfiles = buildTimeProfiles(timingRows)
  const measuredTimeBudget = buildMeasuredTimeBudget(timingAudit.sessions, timingAudit.sets, timingAudit.exercises)
  return {
    exercises: programSession.exercises.map(ex => ({
      sessionExerciseId: ex.id,
      ...figureInputsFor(ex, { muscleAssignmentsMap, equipmentMap, timeProfiles, measuredTimeBudget }),
    })),
  }
}

/**
 * #4007: what `recostRestated` needs to price the rows ONE lift's restate changed, and nothing more: the lift's own measured
 * time profile and its muscle credit, from two indexed reads (`getSetTimingRows`, `getExerciseMuscleAssignments`) instead of
 * `loadFigureSignals`' four. The transition between exercises is left at the model's default: `recostRestated` shifts the stored
 * figures by the changed rows' cost after minus before, and a row's transition is the same on both sides, so it cancels. Do not use
 * these signals to cost a whole session.
 */
/** #4007, #4128: the window of the lift's sets a re-cost reads for its time profile, in days. The generator's own costing reads
 *  every set since the user's timing baseline; the re-cost bounds it, because it runs on a request path (a Coach apply, a log's
 *  one-off use), not in a batch. A count of sets is the wrong bound (200 old heavy sets under 450 recent light ones drops the heavy
 *  band under its 10-sample gate), so it is a window of days: for a lift trained inside the last year the profile is the generator's,
 *  band for band. APPROXIMATION: a lift whose only heavy sets are older than the window loses that band here (it falls back to the
 *  overall rest, as with too few samples), so the re-cost can differ from a generation's costing by the rest of those sets; the
 *  re-cost shifts the stored figures by the changed rows' cost after minus before, with the same profile on both sides. */
export const RECOST_TIMING = { sinceDays: 365 } as const

export async function loadLiftFigureSignals(
  repo: Pick<WorkoutRepository, 'getSetTimingRows' | 'getExerciseMuscleAssignments'>,
  userId: string,
  exerciseName: string,
  slots: ReadonlyArray<{ id: string; muscleGroups: string[] }>,
): Promise<FigureSignals> {
  const [timingRows, muscleAssignmentsMap] = await Promise.all([
    repo.getSetTimingRows(userId, [exerciseName], RECOST_TIMING),
    repo.getExerciseMuscleAssignments([exerciseName]),
  ])
  const timeProfiles = buildTimeProfiles(timingRows)
  const measuredTimeBudget = buildMeasuredTimeBudget([], [], [])
  return {
    exercises: slots.map(slot => ({
      sessionExerciseId: slot.id,
      // The one derivation `loadFigureSignals` uses; its transition (no equipment, no audit) is the default and cancels.
      ...figureInputsFor({ exerciseName, muscleGroups: slot.muscleGroups }, { muscleAssignmentsMap, equipmentMap: {}, timeProfiles, measuredTimeBudget }),
    })),
  }
}

// The subset of per-exercise signal the AI-prescription CARD renders — identity, role, and the
// PR-derived strength trend. Extracted so the light read path
// (GET /api/ai-periodization/session/[id]) and the full aggregation below derive it from exactly
// the same inputs and rules; the card must never be able to disagree with the engine about whether
// a lift is trending up. Everything else aggregateSignals computes (timing profiles, ACWR, sleep,
// HRV, SpO2, illness, plateau projection...) exists for the LLM prompt, not the card.
export interface CardExerciseSignal {
  sessionExerciseId: string
  name: string
  role: string
  current1rm: number | null
  /** The latest real estimate: the newer half of the pair `rm1Trend` and `rm1ChangeKg` compare. */
  latest1rm: number | null
  rm1Trend: 'up' | 'flat' | 'down'
  rm1ChangeKg: number
}

/** A lift's two most recent real estimates, newest first (`listRecent1rm`). */
export interface Recent1rm { latest: number; previous?: number }

/**
 * THE strength-trend comparison, in one place (#3891): the lift's latest real estimate against the
 * one before it. The card, autoregulation, the AI prompt and the phase-move reason all read this.
 *
 * It used to compare the all-time best (the personal record) with the second-latest estimate. The
 * best can never sit below a later estimate, so that read "down" for none of the owner's lifts.
 *
 * Fewer than two estimates (none, or only a first one) reads flat with a change of 0, as before:
 * a lift with nothing to compare must not read as a regression.
 *
 * To go back to the old comparison, change this function to take the PR as `latest` (see the PR
 * for #3891, "How to revert").
 */
export function computeRm1Trend(recent: Recent1rm | undefined): { trend: 'up' | 'flat' | 'down'; changeKg: number } {
  if (!recent || recent.previous == null) return { trend: 'flat', changeKg: 0 }
  const status = oneRmTrendStatus(recent.latest, recent.previous)
  return {
    trend: status === 'up' ? 'up' : status === 'down' ? 'down' : 'flat',
    changeKg: recent.latest - recent.previous,
  }
}

export function buildCardExerciseSignals(
  exercises: Array<{ id: string; exerciseName: string; exerciseRole: string }>,
  allPrs: Map<string, number>,
  recent1rm: Map<string, Recent1rm>,
): CardExerciseSignal[] {
  return exercises.map(ex => {
    const recent = recent1rm.get(ex.exerciseName)
    const { trend, changeKg } = computeRm1Trend(recent)
    return {
      sessionExerciseId: ex.id,
      name: ex.exerciseName,
      role: ex.exerciseRole,
      // The personal record: the display value and the baseline hint's input. The trend below does
      // NOT read it.
      current1rm: allPrs.get(ex.exerciseName) ?? null,
      latest1rm: recent?.latest ?? null,
      rm1Trend: trend,
      rm1ChangeKg: changeKg,
    }
  })
}

// One deterministic self-reported-illness signal, fed by either of two independent check-ins
// (Q-113): the mood check-in's bodyState, and the Morning Check-in's illness/context flag (which
// replaced the old "Motivation" scale specifically so it feeds this signal rather than a new,
// parallel one). Shared by every site that resolves this — signals.ts, the ai_dynamic
// recommendation path (adapter.ts), and the same-day reevaluate path (workout-data route) — so
// the three don't drift the way this exact bug class has before ("One Formula, One Place").
export function resolveSelfReportedSick(
  bodyState: string[] | undefined,
  illnessContext: import('@trainingai/shared/types/day-checkin').IllnessContext | null | undefined,
): boolean {
  return (bodyState?.includes('sick') ?? false) || illnessContext === 'sick'
}

export interface AggregateSignalsOptions {
  /** Add the session's own phase to the week's phase mix (default true). A caller reviewing a session
   *  that is already trained passes false: it is already among the trained sessions, so adding it
   *  again would weight its phase twice and put the target off the Training card's (#3287). */
  includeSessionInWeekMix?: boolean
  /** The active program, already read by the caller together with the session's structure stamp
   *  (`getActiveProgramWithStructureStamp`). The signals are then built from the rows the stamp
   *  describes, not from a second read that a change could land between (#3927). */
  program?: Program
  /** #3896: the session's lift preferences, already read by the caller (generation reads them once for
   *  the session read and the plan). Absent: read here. */
  liftPreferences?: ReadonlyMap<string, LiftPreference>
  /** #4548: told when the week's phase mix could not be read, instead of throwing `PlanInputsUnreadError` for it. */
  onWeekMixUnread?: (cause: unknown) => void
}

/**
 * #4548: an input the weekly targets or a lift's base bar are built from could not be read. The week's
 * phase mix sets the muscle targets the model is told; the lift-preference bases set a preference's
 * base bar. Answering them with an empty value built a plan on a week or a bar that was not the
 * person's, and the plan was stored. Callers that spend a model call or store a plan stop on this.
 */
export class PlanInputsUnreadError extends Error {
  readonly lost: string
  constructor(lost: string, cause?: unknown) {
    super(`plan inputs could not be read: ${lost}`, { cause })
    this.name = 'PlanInputsUnreadError'
    this.lost = lost
  }
}

export async function aggregateSignals(
  userId: string,
  programSessionId: string,
  repo: WorkoutRepository,
  tz: string,
  // The session whose completion triggered this call (from complete-workout's post-completion hook).
  // Excluded from the hoursSinceLastSession gap only — it has completedAt ≈ now by construction, which
  // would otherwise spuriously satisfy the emergency-deload <36h condition (W5 §4.2). Left in last5
  // for RPE / prescription-guard logic, which legitimately want the just-completed session.
  excludeSessionId?: string,
  // Today-only override of the session's configured time budget (the short/long presets).
  // Undefined = use the program's own timeBudgetMinutes.
  budgetOverrideMin?: number,
  options?: AggregateSignalsOptions,
): Promise<PrescriptionSignals | null> {
  const today = todayInTz(tz)
  const todayMid = todayMidnightUtc(tz)

  const [rawState, program, allPrs, recent1rm, injuries, styles] = await Promise.all([
    repo.getSessionPeriodization(userId, programSessionId),
    options?.program ?? repo.getActiveProgram(userId),
    readPlanningRecords(repo, userId),
    readPlanningRecent1rm(repo, userId),
    repo.listInjuries(userId),
    // RV-202: the program's own per-set numbers, so a failed model call has something
    // deterministic to fall back on. `SessionExercise` carries only `styleId`.
    repo.listProgressionStyles(userId),
  ])

  if (!rawState || !program) return null

  // sessionsInPhase reaches the prescription prompt from here, so heal it before reading it
  // (SYNC-T2). The prescribe path reconciles upstream in generate-prescription, but the
  // workout-review caller does not, and a drifted count changes what the AI is told.
  const state = await repo.reconcileSessionsInPhase(userId, program.id)
    .then(() => repo.getSessionPeriodization(userId, programSessionId))
    .catch(() => rawState) ?? rawState

  const programSession = program.sessions.find(s => s.id === programSessionId)
  if (!programSession) return null

  const volumeTargets = await repo.listVolumeTargets(userId, program.id)
  const exerciseNames = programSession.exercises.map(e => e.exerciseName)
  // Q-489: shifted on the date string, anchored on `todayMid`, the user's local midnight.
  const yesterday = shiftDateStr(toAestDay(todayMid, tz), -1)

  let resilienceWordUnread = false
  const [recentSessions, timingRows, muscleAssignmentsMap, equipmentMap, exerciseTypeMap, todayMoodLog, yesterdayMoodLog, allRecentSessions, morningCheckinRow, rm1Histories, timingAudit, derivedRows, nightTemp, switchDay, ouraDailyRows] = await Promise.all([
    repo.getRecentSessionsOfType(userId, programSessionId, 60),
    repo.getSetTimingRows(userId, exerciseNames),
    repo.getExerciseMuscleAssignments(exerciseNames),
    repo.getExerciseEquipment(exerciseNames),
    repo.getExerciseTypes(exerciseNames),
    repo.getMoodLog(userId, today),
    repo.getMoodLog(userId, yesterday),
    // ACWR needs volume-load across ALL session types, not just this one — a lifter who
    // trains Push/Pull/Legs has their real acute:chronic load spread across all three.
    repo.getWorkoutSessionsFrom(userId, dateStrMidnightInTz(shiftDateStr(today, -28), tz)),
    repo.getDayCheckin(userId, today, 'morning'),
    readPlanning1rmHistory(repo, userId, exerciseNames, tz),
    // Learned transition (bar-load) + warmup medians across all session types — the
    // planner substitutes these for the duration-model constants once enough history
    // exists (per-exercise/class transition ≥5 samples, warmup ≥8 sessions), so faster
    // warmups/transitions free budget for more working sets.
    repo.getTimingAuditData(userId, 90),
    // Latest persisted illness-radar reading — a decision-layer read of oura_daily_derived (S3).
    repo.getOuraDailyDerived(userId, yesterday, today),
    // #3077: last night's temperature z exactly as readiness v8 scores it, per input and per device:
    // the ring's summary where it has tonight, else Oura's deviation against earlier Oura nights.
    loadNightTemperature(repo, userId, today, tz),
    // #3077: a failed lookup reads as no switch, so the ring's rows stand, as before the switch existed.
    (async () => repo.getOuraCloudSwitchDay(userId))().catch(() => null),
    // #3169: Oura's resilience word, for the prompt. A failed lookup reads as no word.
    (async () => repo.getOuraDaily(userId, yesterday, today))().catch(() => { resilienceWordUnread = true; return [] }),
  ])

  const timeProfiles = buildTimeProfiles(timingRows)
  const avgSetDurations = robustAvgSetDurationsByExercise(
    timingRows.filter((r): r is typeof r & { setTimeSec: number } => r.setTimeSec != null),
  )
  const measuredTimeBudget = buildMeasuredTimeBudget(timingAudit.sessions, timingAudit.sets, timingAudit.exercises)

  // TN-57: the prompt renders these as the lifter's own report — *"Morning check-in (1=best,
  // 5=worst): recovery 3"* — and 78 of the owner's 97 rows carry a 3 he never chose. Telling a
  // model a self-report that was not made is the shape the prose guards exist to prevent, so an
  // untouched scale reaches the prompt as the em dash it already renders for a null. No weight,
  // threshold or formula moves: the only change is that a value nobody gave is no longer stated.
  const morningCheckin = morningCheckinRow ? {
    wakeMood: morningCheckinRow.wakeMood,
    ...answeredMorningScales(morningCheckinRow),
    restingSoreness: morningCheckinRow.restingSoreness,
    illnessContext: morningCheckinRow.illnessContext,
  } : null

  // Scope to sessions from this program's start so prior programs don't skew signals
  const programStart = program.createdAt
  const programSessions = recentSessions.filter(s => s.startedAt >= programStart)
  const last5 = programSessions.slice(0, 5)

  // Build exercise signal array.
  // baseline1rm is retained as the starting weight anchor only — do NOT use
  // it for strength trend comparison; use rm1Trend (latest estimate vs the one before it) instead.
  const cardSignalsById = new Map(
    buildCardExerciseSignals(programSession.exercises, allPrs, recent1rm).map(c => [c.sessionExerciseId, c]),
  )
  const setsByStyleId = new Map(
    styles.map(st => [
      st.id,
      // Set order is the prescription's order; `style_sets` carries `setNumber` for exactly that.
      [...st.sets]
        .sort((a, b) => a.setNumber - b.setNumber)
        .map(x => ({ pct: x.pct, reps: x.reps, restSec: x.restSec })),
    ]),
  )

  // #3896: one read for the session's lifts; a lift without a row gets nothing attached below.
  const liftPreferences = options?.liftPreferences ?? await loadLiftPreferences(repo, userId, exerciseNames)
  const preferenceBases = liftPreferences.size > 0
    ? await liftPreferenceBases(repo, userId, liftPreferences, allPrs).catch(err => { throw new PlanInputsUnreadError('lift preference bases', err) })
    : new Map<string, number | null>()

  const exercises = programSession.exercises.map(ex => {
    // Identity/role/trend come from the shared derivation the card also uses — one rule, so the
    // card and the engine can never disagree about a lift's strength trend.
    const card = cardSignalsById.get(ex.id)!
    const baseline = state.baseline1rm[ex.id]?.kg ?? null

    const { muscleAssignments, timeProfile, transitionSec } = figureInputsFor(ex, {
      muscleAssignmentsMap, equipmentMap, timeProfiles, measuredTimeBudget,
    })

    const rm1History = rm1Histories[ex.exerciseName] ?? []
    const plateau = isRmPlateau(rm1History)

    return {
      sessionExerciseId: card.sessionExerciseId,
      name: card.name,
      role: card.role,
      muscleGroups: ex.muscleGroups,
      muscleAssignments,
      baseline1rm: baseline,
      current1rm: card.current1rm,
      latest1rm: card.latest1rm,
      rm1Trend: card.rm1Trend,
      rm1ChangeKg: card.rm1ChangeKg,
      avgSetDurationSec: avgSetDurations[ex.exerciseName] ?? 45,
      timeProfile,
      exerciseType: exerciseTypeMap[ex.exerciseName] ?? null,
      equipment: equipmentMap[ex.exerciseName] ?? [],
      transitionSec,
      plateau,
      baseSets: (ex.styleId ? setsByStyleId.get(ex.styleId) : undefined) ?? [],
      ...(liftPreferences.has(ex.exerciseName) && {
        liftPreference: { preference: liftPreferences.get(ex.exerciseName)!, basisKg: preferenceBases.get(ex.exerciseName) ?? null },
      }),
    }
  })

  // #5090: what was done before a break of 14 days or more. The lift's own effort figure, rep
  // completion and tapped answer leave it out (#5292), so it no longer lowers or holds a weight or
  // adds to one; the emergency deload and the plan prompt read `deloadEvidence` below. A workout list
  // that cannot be read leaves everything counting, as before.
  const counted = last5.slice(0, 3)
  let beforeBreak: string | null = null
  let setLogs: Awaited<ReturnType<WorkoutRepository['getSetLogsForSessions']>> = []
  if (counted.length > 0) {
    const from = counted.reduce((a, s) => (s.startedAt < a ? s.startedAt : a), counted[0].startedAt)
    const workouts = await (async () => repo.getBudgetWorkoutsFrom(userId, from))()
      .catch(err => { console.error('[signals] workout days read failed, no break applied:', err); return null })
    // One read for the counted sessions' sets and, to tell a workout trained from one only opened
    // (#5315), the sets of those never finished.
    const unfinished = (workouts ?? []).filter(w => !w.completedAt).map(w => w.id)
    const read = await repo.getSetLogsForSessions([...new Set([...counted.map(s => s.id), ...unfinished])])
    beforeBreak = workouts && lastDayBeforeTrainingBreak(workouts, new Set(read.map(l => l.workoutSessionId)), today, tz)
    setLogs = read.filter(l => counted.some(s => s.id === l.workoutSessionId))
  }
  // Trained after that day is not from before the break, finished or not.
  const sinceBreak = (s: { startedAt: Date; completedAt?: Date | null }) =>
    !beforeBreak || toAestDay(s.completedAt ?? s.startedAt, tz) > beforeBreak
  const kept = counted.filter(sinceBreak)
  const keptIds = kept.map(s => s.id)
  let keptRpeTrend: PrescriptionSignals['rpeTrend'] = null

  // RPE trend from last 3 program-scoped sessions — both a program-wide aggregate (for the
  // emergency-deload safety net) and a per-exercise delta (for RPE autoregulation).
  let rpeTrend: PrescriptionSignals['rpeTrend'] = null
  let perExRpeDelta = new Map<string, number>()
  let latestEfforts = new Map<string, LatestEffortAnswer>()
  if (counted.length > 0) {
    rpeTrend = rpeTrendFromSets(setLogs)
    const keptSetLogs = kept.length === counted.length ? setLogs : setLogs.filter(l => keptIds.includes(l.workoutSessionId))
    keptRpeTrend = kept.length === counted.length ? rpeTrend : rpeTrendFromSets(keptSetLogs)
    // Per-exercise: reps-aware expected RPE so a hard AMRAP set (reps ≈ max) reads as ~on-target,
    // and (Q-514) floor-clamped sets dropped rather than neutralised — `expectedRpe` answers 5 for
    // a set the model actually expects at ~0.6, so their delta measures the clamp, not the athlete.
    // `rpeTrendFromSets` above deliberately keeps every set: it is the emergency-deload safety net,
    // and the same bias makes it fire slightly EARLY, which is the safe direction.
    perExRpeDelta = perExerciseRpeDelta(keptSetLogs)
    // #4061: the answer on each lift's latest log in the same sessions. A repository without the read,
    // or a failed one, reads as no answer, so the plan falls back to the rated delta as before.
    const read = await (async () => repo.getLatestExerciseEfforts?.(userId, keptIds, exerciseNames))()
      .catch(err => { console.error('[signals] effort answers read failed (ignored):', err); return undefined })
    if (read instanceof Map) latestEfforts = read
  }

  // Hours since last session
  let hoursSinceLastSession: number | null = null
  const lastCompleted = last5.find(s => s.completedAt != null && s.id !== excludeSessionId)
  if (lastCompleted?.completedAt) {
    hoursSinceLastSession = (Date.now() - lastCompleted.completedAt.getTime()) / 3_600_000
  }

  // Consecutive days of this session type ending today
  let consecutiveSessionDaysOfThisType = 0
  if (last5.length > 0) {
    const trainedDays = new Set(last5.map(s => toAestDay(s.startedAt, tz)))
    let cursor = today
    while (trainedDays.has(cursor)) {
      consecutiveSessionDaysOfThisType++
      cursor = shiftDateStr(cursor, -1)
    }
  }

  const sessionMuscleGroups = programSession.exercises.flatMap(e => e.muscleGroups)

  // Active (unresolved) injuries relevant to today's session — a more reliable signal
  // than subjective soreness, so it's surfaced separately and also gates emergency deload.
  const activeInjuredMusclesInSession = [...new Set(
    injuries
      .filter(i => !i.resolvedDate)
      .map(i => normalizeInjuryArea(i.muscleName))
      .filter(muscle => sessionMuscleGroups.some(mg => moodMuscleMatches(mg, muscle)))
  )]

  // Muscle-specific soreness from mood logs.
  // Today's log takes precedence; only fall back to yesterday's if no check-in today.
  // This ensures a clean check-in today clears yesterday's soreness flag.
  let sorenessLogDate: 'today' | 'yesterday' | 'none' = 'none'

  // Self-reported illness from the readiness check-in. Distinct from `illness` below, which is
  // the biometric radar (skin temp / HRV): the lifter saying "I'm unwell" is a first-class
  // signal and was stored but never read by the engine until 2026-07-29. Only TODAY's check-in
  // counts — unlike soreness, yesterday's illness must not silently deload today's session.
  const selfReportedSick = resolveSelfReportedSick(todayMoodLog?.bodyState, morningCheckinRow?.illnessContext)

  const moodLogToUse = todayMoodLog ?? yesterdayMoodLog
  if (moodLogToUse) sorenessLogDate = todayMoodLog ? 'today' : 'yesterday'
  const { soreMusclesInSession, soreMusclesOutOfSession, recentlyTrainedMusclesInSession } =
    sessionSoreness(moodLogToUse, sessionMuscleGroups)

  // Rep completion of the last session against what that session itself asked for (#3800) —
  // program-wide (emergency-deload trigger) and per-exercise (sizes the RPE-autoregulation back-off
  // cut). `repCompletionFromSetLogs` says why it no longer reads `state.prescription`.
  let repCompletionRate: number | null = null
  let perExCompletion = new Map<string, number>()
  if (state.lastSessionRanPrescription && state.sessionsInPhase > 0 && last5.length > 0) {
    const completion = repCompletionFromSetLogs(await repo.getSetLogsForSessions([last5[0].id]))
    repCompletionRate = completion.rate
    if (sinceBreak(last5[0])) perExCompletion = completion.perExercise
  }

  // #5090: hard sets and missed reps from before a break no longer suggest a deload, nor reach the
  // plan prompt (#5136).
  let deloadEvidence: PrescriptionSignals['deloadEvidence']
  if (kept.length < counted.length && (rpeTrend !== null || repCompletionRate !== null)) {
    deloadEvidence = {
      rpeTrend: keptRpeTrend,
      repCompletionRate: sinceBreak(last5[0]) ? repCompletionRate : null,
    }
  }

  // Weekly volume
  const weekStart = startOfWeekInTz(tz)
  const weekEnd = shiftDateStr(weekStart, 6)

  // getWeeklySetsByMuscleGroup returns canonical names; programSession.exercises still returns raw
  // exercise-library labels, so those are normalized where they are read below.
  const weeklyLogged = await repo.getWeeklySetsByMuscleGroup(userId, program.id, weekStart, weekEnd, tz)

  // #3287: the target the Training card prints (`weeklyVolumeTarget`), not the stored
  // `targetSetsPerWeek`. The stored rows only say which muscles this program trains. The week's phase
  // mix is the card's (the phases of the sessions trained since the week began) plus the session
  // being prescribed, since the card has nothing to add for a session that has not happened yet.
  // A caller reviewing a trained session opts out of that extra entry (`includeSessionInWeekMix`).
  // #4548: no catch. An empty answer here is "the week has one session", which changes the weekly set
  // targets the model is told; a read that failed is not that answer.
  // A caller that can settle without the weekly targets (the plan generator, whose program-as-written
  // fallback does not read them) passes `onWeekMixUnread` and gets the old empty answer back, told.
  const periodization = await repo.listSessionPeriodizationForProgram(userId, program.id)
    .catch(err => {
      if (!options?.onWeekMixUnread) throw new PlanInputsUnreadError("the week's phase mix", err)
      options.onWeekMixUnread(err)
      return []
    })
  const phaseBySession = new Map(periodization.map(p => [p.programSessionId, p.phase as string]))
  const weekStartMs = dateStrMidnightInTz(weekStart, tz).getTime()
  const weekPhases = [
    ...trainedWeekPhases(
      allRecentSessions.filter(ws => ws.startedAt.getTime() >= weekStartMs).map(ws => ws.sessionId),
      phaseBySession,
    ),
    ...(options?.includeSessionInWeekMix === false ? [] : [state.phase]),
  ]
  const weeklyTargets: Record<string, number> = {}
  for (const vt of volumeTargets) {
    const muscle = normalizeMuscle(vt.muscleGroup)
    weeklyTargets[muscle] = weeklyVolumeTarget(program.trainingGoal, muscle, weekPhases)
  }

  const volumeBudgetPerMuscleGroup: Record<string, number> = {}
  const hasAnyTarget = Object.keys(weeklyTargets).length > 0
  if (hasAnyTarget) {
    const daysIntoWeek = Math.round((Date.parse(today) - Date.parse(weekStart)) / 86_400_000) // 0..6
    const sessionsRemaining = sessionsRemainingThisWeek(program, 7 - daysIntoWeek)
    const allMuscles = new Set<string>()
    for (const ex of programSession.exercises) {
      for (const mg of ex.muscleGroups) allMuscles.add(normalizeMuscle(mg))
    }
    for (const mg of allMuscles) {
      const target = weeklyTargets[mg] ?? 0
      const logged = weeklyLogged[mg] ?? 0
      // Cap at MRV headroom so a target-chasing budget never pushes a muscle past its
      // maximum recoverable volume for the week, even if the per-session share would.
      volumeBudgetPerMuscleGroup[mg] = Math.min(
        Math.ceil(Math.max(0, target - logged) / sessionsRemaining),
        Math.max(0, volumeLandmarks(program.trainingGoal, mg).mrv - logged),
      )
    }
  }

  // Volume-load ACWR across ALL session types (matches readiness-score) — a lifter's
  // real acute:chronic load is spread across every session type they train, not just
  // this one, and the shared helper's own gates (≥21d span, ≥6 sessions) replace the
  // old flat-÷4 chronic divisor that inflated ACWR ~2x on young programs.
  // OR-210: withheld for a program too young for its chronic baseline, as everywhere else.
  const acwrRaw = computeVolumeAcwr(
    allRecentSessions.map(ws => ({
      startedAt: ws.startedAt,
      volumeKg: ws.exercises.reduce((sum, ex) => sum + (ex.volume ?? 0), 0),
    })),
    todayMid,
    { tz },
  ).acwr
  const acwr = acwrBaselineDaysRemaining(program, todayMid) > 0 ? null : acwrRaw

  // Sleep trends — duration ratio + our-own-sleep-score quality ratio over the same
  // recent-3-vs-baseline windows (lib/health/sleep-trend.ts — One Formula, One Place).
  const from14d = shiftDateStr(today, -14)
  const sleepSessions = await repo.listSleepSessions(userId, from14d, today)
  const sleepTrend = sleepDurationTrend(sleepSessions, tz)
  const sleepScoreTrendVal = sleepScoreTrend(sleepSessions, tz)

  // HRV and SpO2 trends — recent 3 nights vs the older baseline, from the device in use and its
  // newest algorithm version (`recovery-trends.ts`, shared with the daily check, #3718). A blood-oxygen
  // drop can flag illness, altitude or poor recovery; null until the device has four nights.
  const bodyMetrics = await repo.listBodyMetrics(userId, from14d, today)
  // #3668: wear in the generic shape the connector maps.
  const wear = wearByDate(ouraDailyWear(await repo.getOuraDaily(userId, from14d, today)))
  const hrvTrend = hrvTrendReading(bodyMetrics, sleepSessions, wear)?.ratio ?? null
  const spo2Trend = spo2TrendReading(bodyMetrics, sleepSessions)?.ratio ?? null

  const latestIllness = latestIllnessFromDerived(derivedRows)
  const illness = latestIllness ? { flag: latestIllness.flag, score: latestIllness.score } : null
  // Today's derived row (OTS is a whole-day signal keyed to today, unlike illness's latest-available).
  const todayDerived = derivedRows.find(r => r.day === today) ?? null
  // #3824: the score with the model version that produced it, so the prompt can state its cut.
  const todayReading = liveReadinessReadingForDay(today, derivedRows)

  // Skin-temp z from readiness v8's own per-input choice (`loadNightTemperature`), so
  // prescription/readiness/illness can never disagree about last night's temperature. On a night
  // the ring scored it is the same prior-baseline z this read from the ring summary before.
  // Only TODAY's night: the resolver's night is the newest in its 28-day window, and the prompt
  // maps temp_z >= FEVER_TEMP_Z to a rest day, so a week-old fever must never recommend skipping
  // today (#3213 review). Same gate as ai_dynamic's temperature alert.
  const tempZ = nightTemp.nightDate === today ? nightTemp.z : null

  // Confidence scoring — one deterministic input set shared by the score and the
  // plain-English reasons list, so they can never disagree about what's missing.
  const has1rmHistory = exercises.some(e => e.current1rm != null && e.baseline1rm != null)
  const hasMoodData = sorenessLogDate !== 'none'
  const confidenceInputs = {
    recentSessionCount: last5.length,
    has1rmHistory,
    hasMoodOrSoreness: soreMusclesInSession.length > 0 || soreMusclesOutOfSession.length > 0 || hasMoodData,
    hasAcwr: acwr != null,
    hasSleepOrHrvTrend: sleepTrend != null || hrvTrend != null,
  }
  const { confidence, tier: confidenceTier } = computeConfidence(confidenceInputs)
  const confidenceReasons = confidenceFactors(confidenceInputs)

  const workingMin = workingBudgetMin(
    budgetOverrideMin ?? programSession.timeBudgetMinutes,
    measuredTimeBudget.warmupSec != null ? measuredTimeBudget.warmupSec / 60 : null,
    programSession.timeBudgetMinutes,
  )

  const exercisesWithAutoreg = exercises.map(ex => {
    const effortAnswer = tappedEffort(latestEfforts.get(ex.name))
    return {
      ...ex,
      rpeDelta: effortRpeDelta(perExRpeDelta.get(ex.name) ?? null, latestEfforts.get(ex.name)),
      repCompletionRate: perExCompletion.get(ex.name) ?? null,
      ...(effortAnswer !== undefined && { effortAnswer }),
    }
  })

  return {
    trainingGoal: program.trainingGoal,
    autoApplyPrescriptions: program.autoApplyPrescriptions,
    effectiveTimeBudgetMin: workingMin,
    sessionTimeBudgetMinutes: programSession.timeBudgetMinutes,
    planningBudgetMin: planningBudgetMin(workingMin, measuredTimeBudget.planningMarginFactor),
    exercises: exercisesWithAutoreg,
    phase: state.phase,
    sessionsInPhase: state.sessionsInPhase,
    hoursSinceLastSession,
    consecutiveSessionDaysOfThisType,
    soreMusclesInSession,
    recentlyTrainedMusclesInSession,
    soreMusclesOutOfSession,
    sorenessLogDate,
    selfReportedSick,
    activeInjuredMusclesInSession,
    morningCheckin,
    rpeTrend,
    repCompletionRate,
    ...(deloadEvidence && { deloadEvidence }),
    weeklyTargets,
    weeklyLogged,
    volumeBudgetPerMuscleGroup,
    acwr,
    sleepTrend,
    sleepScoreTrend: sleepScoreTrendVal,
    hrvTrend,
    spo2Trend,
    tempZ,
    illness,
    // Live composite (our BLE-derived readiness), never the frozen Cloud column. `today` is
    // always post-re-key, so no Cloud fallback is needed — derivedRows is already in scope.
    externalReadiness: todayReading?.score ?? null,
    externalReadinessModelVersion: todayReading?.modelVersion ?? null,
    trainingLoadOts: todayDerived?.trainingLoadOts ?? null,
    trainingLoadHigh: todayDerived?.trainingLoadHigh ?? null,
    // #3077: the ring's 1-5 level stands only before the switch day; from it the ring's rows are
    // leftovers, so the level is absent (the prompt says "no data"), as the readiness payload does
    // (#3206). Oura's resilience word is not mapped onto this scale (owner question #3212).
    resilienceLevel: [...derivedRows].reverse()
      .find(r => r.resilienceLevel != null && beforeSourceSwitch(r.day, switchDay))?.resilienceLevel ?? null,
    resilienceOura: [...ouraDailyRows].reverse().find(r => r.resilienceLevel)?.resilienceLevel ?? null,
    ...(resilienceWordUnread ? { resilienceOuraUnread: true } : {}),
    confidenceTier,
    confidence,
    confidenceReasons,
  }
}
