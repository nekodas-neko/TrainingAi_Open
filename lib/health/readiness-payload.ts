/**
 * Today's readiness payload — the data gathering and orchestration around
 * `computeReadinessComposite`, which is the formula and already lives in
 * `@trainingai/shared/health/readiness-composite`.
 *
 * Extracted from `app/api/readiness-score/route.ts` for Q-42. `/api/body-battery` anchors the
 * battery curve on today's readiness, but could only read it once this route had already run and
 * persisted `oura_daily_derived.readiness_score` — so the first Body Battery read of any day fell
 * back to the sleep score and showed a *provisional* anchor that later changed under the user.
 *
 * Both routes now call this. It is deliberately **not** cheap — it issues ~11 repository reads —
 * so Body Battery calls it only when today's persisted row is missing. Every call that has today's
 * night re-persists today's readiness (an idempotent upsert), so the stored row tracks the latest
 * inputs; Body Battery's later reads hit that stored row rather than calling this again.
 */
import { refreshUnansweredReadinessVerdict, readinessSnapshotChanged } from '@/lib/health/readiness-verdict-refresh'
import { READ } from '@trainingai/shared/health/read-names'
import { getRepository } from '@/lib/data'
import { reportServerError } from '@/lib/observability'
import type { OuraDailyDerivedPatch } from '@/lib/data/repository'
import { todayInTz, todayMidnightUtc, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { recentDoses, withDoseContext, DOSE_EFFECT_LOOKBACK_DAYS, type RecentDose } from '@trainingai/shared/health/dose-context'
import { readProgramPhaseNow } from '@trainingai/shared/workout/program-phase-now'
import { getCurrentPhase } from '@trainingai/shared/phase-engine'
import { ACWR_THRESHOLDS } from '@trainingai/shared/ai-periodization/acwr'
import { scoreBand } from '@trainingai/shared/health/score-band'
import { isCurrentNightDate } from '@trainingai/shared/health/sleep-card-night'
import { beforeSourceSwitch, holdsOnlyUnscoredOxygen } from '@trainingai/shared/health/source-rank'
import { latestRestingHrRow } from '@trainingai/shared/health/latest-resting-hr'
import { rowsOfDeviceInUse, nightAlgorithmVersion } from '@trainingai/shared/health/per-device-normal'
import { sleepComponentsToContributors, onSourceAverageHrv } from '@trainingai/shared/health/sleep-score'
import { isPartialNight } from '@trainingai/shared/health/partial-night'
import { scoreSleepForDate, SLEEP_SCORE_HISTORY_DAYS } from '@trainingai/shared/health/sleep-score-for-date'
import { nightSessions, canonicalLatestNight, canonicalNightsByDate } from '@trainingai/shared/health/sleep-night'
import { restingHrOnDay } from '@trainingai/shared/health/resting-hr-mean'
import { scoreActivityForDay, restingHrBaseline, activityFinalisedAt, finalisedPreTaper } from '@trainingai/shared/health/activity-day'
import { perMinuteMovementGrid } from '@trainingai/shared/health/per-minute-movement'
import { staleFinishedDays, metLookbackFrom } from '@trainingai/shared/health/finished-day-recheck'
import { scoreFinishedActivityDay, storeFinishedActivityDay, activityFinalGrace, runBackgroundFinalise, ACTIVITY_FINALISE_DAYS } from '@/lib/health/activity-finalise'
import { type DailyGoals } from '@trainingai/shared/health/daily-goals'
import { resolveHrProfile, maxHrIsUnread } from '@trainingai/shared/health/hr-profile'
import { excludeLowWearDays, wearByDate, isLowWearDay } from '@trainingai/shared/health/wear-confidence'
import { computeReadinessComposite, READINESS_MODEL_VERSION, type ReadinessCompositeResult, type ContributorGap } from '@trainingai/shared/health/readiness-composite'
import { resilienceLevelToBand, observeResilienceCoverage } from '@/lib/health/stress-resilience'
import { applyIllnessSuppression, computeIllnessRadar, illnessAdvisory, type IllnessFlag, type IllnessBiomarker, type IllnessBiomarkerKey } from '@trainingai/shared/health/illness-radar'
import { isPreRekey } from '@/lib/oura/cloud-freshness'
import { ouraDailyWear, ouraDaytimeHighRecovery, ouraDaytimeHighStress, ouraTemperatureDeviations } from '@/lib/oura/cloud/readiness-signals-map'
import { scoreAvailability, metricAvailability, type ReadinessInputKey, type ScoreAvailability, type MetricAvailability } from '@/lib/health/score-availability'
import { connectedSources, CONNECTED_SOURCE_WINDOW_DAYS, type ConnectedSources } from '@trainingai/shared/health/connected-sources'
import { ouraCloudDeliveredTypes } from '@/lib/oura/cloud/config'
import { resolveReadinessNightInputs, compositeNightFields, illnessNightFields, readinessSourceLabel, readinessWindowStarts } from '@/lib/health/readiness-night-inputs'
import { cutFor } from '@trainingai/shared/health/readiness-decision-thresholds'
import { logError } from '@/lib/observability/log-error'
import { lostReads } from '@/lib/degraded-reads'
import { readIndoorSteps, TREADMILL_STEPS_READ } from '@/lib/health/indoor-steps'
import { readSwitchDay, SWITCH_DAY_READ } from '@trainingai/shared/health/switch-day-read'
import { STORED_ROW_READS } from '@trainingai/shared/health/stored-row-reads'
import { reportWithheldOnce } from '@/lib/health/withheld-write-report'

/**
 * Early-deload trigger: a low readiness score *and* an elevated acute:chronic load ratio.
 *
 * The ACWR bound is deliberately **not** `ACWR_THRESHOLDS.optimalMax` (1.3). This fires while load
 * is still inside the optimal band, because it is paired with a readiness score under 51 (45 before #3778) — the
 * pair is the signal, not either number on its own. Aligning it to 1.3 would change who sees the
 * card.
 *
 * The number itself lives in `ACWR_THRESHOLDS` as `elevatedMin` (Q-306) so that the one
 * deliberate exception sits beside the boundaries it is an exception to; it is re-exported under
 * this name so the card can state the threshold it tripped instead of asserting "your readiness is
 * low" with no number, which is what the owner asked for (Q-173).
 */
// #3778: 45 → 51 when the readiness centre moved to 75, so the card reaches the same days
// (`readiness-decision-thresholds.ts`). The paired-signal reasoning above is unchanged.
// #3824: through `cutFor` like every readiness cut. `score` here is scored in this request, so it is
// always the current model's.
export const EARLY_DELOAD_SCORE_MAX = cutFor('earlyDeload', READINESS_MODEL_VERSION)
export const EARLY_DELOAD_ACWR_MIN = ACWR_THRESHOLDS.elevatedMin

/**
 * The early-deload pair on today's score, which is scored in this request (current model).
 *
 * #4252: never on a stale night. A score built from a night older than yesterday is served as none, so
 * it must not prompt a deload the person cannot see the reason for.
 */
export function earlyDeloadFires(score: number, acwr: number, nightIsStale = false): boolean {
  return !nightIsStale && score < EARLY_DELOAD_SCORE_MAX && acwr > EARLY_DELOAD_ACWR_MIN
}

/** One pillar's contribution to the `oura_daily_derived` write at the end of a readiness computation. */
export interface DerivedPersist {
  day: string
  /** Names the block this patch came from, so a failed write says which pillars went down with it. */
  pillar: string
  patch: OuraDailyDerivedPatch
}

/**
 * Group the pillars' patches by day so each distinct day is one upsert instead of one per pillar
 * (RV-83).
 *
 * The three producers in `buildReadinessPayload` write `readiness_*` + `model_versions`, `sleep_*`
 * and `activity_*`, and in the normal case at least two of them address the SAME `(user_id, day)`
 * row — `latestSummary.date`, `lastSleep.date` and `todayIso` all resolve to today whenever the
 * rollup is current, which production confirms: every row of the last twelve days carries all three
 * scores.
 *
 * Merging is safe because `upsertOuraDailyDerived` writes only the keys whose value is not
 * `undefined` and the three key sets are disjoint, so the merged patch writes exactly the union with
 * every column still sourced from exactly one pillar. `model_versions` is the one column with `||`
 * merge semantics rather than COALESCE, and it is merged here the same way: since #3079 both readiness
 * and sleep stamp it, each under its own pillar key, so the union of their maps is exactly what two
 * separate `||` writes would have left.
 *
 * **That disjointness is an invariant, not an observation, which is why a collision throws.** If a
 * later pillar starts writing a key another one already writes, a silent `Object.assign` would pick
 * a winner and drop the other, and nothing would ever say so. The caller's catch turns the throw
 * into a logged failed persist — the read is served either way, and the write it drops is
 * recomputed on the next request.
 */
export function mergeDerivedPersists(entries: DerivedPersist[]): { day: string; pillars: string[]; patch: DerivedPersist['patch'] }[] {
  const byDay = new Map<string, { day: string; pillars: string[]; patch: Record<string, unknown> }>()
  for (const e of entries) {
    const group = byDay.get(e.day) ?? { day: e.day, pillars: [], patch: {} }
    const collision = (key: string) =>
      new Error(`mergeDerivedPersists: '${key}' written by both '${group.pillars.join("'/'")}' and '${e.pillar}' on ${e.day}`)
    for (const key of Object.keys(e.patch)) {
      if (key === 'modelVersions') continue
      if (key in group.patch) throw collision(key)
    }
    const { modelVersions, ...rest } = e.patch
    if (modelVersions !== undefined) {
      const merged = { ...(group.patch.modelVersions as Record<string, unknown> | undefined) }
      for (const [k, v] of Object.entries(modelVersions ?? {})) {
        if (k in merged) throw collision(`modelVersions.${k}`)
        merged[k] = v
      }
      group.patch.modelVersions = merged
    }
    Object.assign(group.patch, rest)
    group.pillars.push(e.pillar)
    byDay.set(e.day, group)
  }
  return [...byDay.values()] as { day: string; pillars: string[]; patch: DerivedPersist['patch'] }[]
}

/** Why the early-deload card is showing — the two values that tripped it, and what they had to beat. */
export interface EarlyDeloadReason {
  score: number
  acwr: number
  scoreThreshold: number
  acwrThreshold: number
}

/**
 * The activity figure this payload reports, and how it was reached.
 *
 * Moved here from `lib/activity/blend-activity.ts` when that module was deleted (Q-284). `base` and
 * `final` are now always the same number and `adjustment` is always 0 — the shape survives because
 * it is this payload's published contract, not because anything still blends.
 */
export interface ActivityBlendResult {
  base: number | null
  adjustment: number
  final: number | null
  /** A gym session was logged today. */
  trained: boolean
}

export interface ReadinessScoreResponse {
  /**
   * The readiness score, or `null` when there is no recovery signal to score from (#2336).
   *
   * It used to be a number always: with no sleep, RHR or HRV the recovery components are all 0 and
   * only load contributed, so a user with no ring data got `5` and "Low", and the rest-day card told
   * them to rest fully. `null` is the same condition `readinessDisplayScore` already encoded, now on
   * the field the consumers actually read; the rest-day guidance and the check-in headers already
   * have a branch for it.
   */
  score: number | null
  /** `null` with `score`: a stale night serves no band either (#4252). */
  label: 'High' | 'Moderate' | 'Low' | null
  components: {
    sleep: number   // 0–40 (custom signal — kept for fallback + ACWR display)
    hrv: number     // 0–30
    rhr: number     // 0–20
    load: number    // 0–10
  }
  hasSufficientData: boolean
  earlyDeloadRecommended: boolean
  /** Populated only when `earlyDeloadRecommended` — the card has nothing to explain otherwise. */
  earlyDeload: EarlyDeloadReason | null
  source: 'oura+acwr' | 'oura' | 'custom' | 'none'
  // Which readiness inputs today's score was actually computed from, and how much of the core
  // recovery picture that covers. `limited` is the UI's cue to qualify the number rather than
  // hide it — a user on Health Connect alone has no temperature signal and will never be 'full'.
  inputsAvailable: ReadinessInputKey[]
  inputsMissing: ReadinessInputKey[]
  scoreConfidence: ScoreAvailability['confidence']
  limited: boolean
  /**
   * Q-278. Per-metric availability WITH a reason, for the three surfaces that render a score.
   *
   * `limited` above says a score was computed from less than the full picture; this says which
   * inputs were missing and — the part that was being thrown away — whether they were missing
   * because there is no data or because the personal baseline is not mature yet. Only the second
   * is fixed by waiting, so only the second can be told to a user as such.
   *
   * A metric whose score is null reports `state: 'absent'` with its own reason, which is the case
   * the surfaces already render as `—` and could not previously explain.
   *
   * **Optional, and that is the honest shape rather than a concession.** Clients seed this payload
   * synchronously from the SQLite cache (`cachedFetch` + `readCacheSync`), so a device can hold a
   * response written before this field existed and paint from it. A required field would be a claim
   * about what a client can receive that is not true. Read it as "absent means unknown", never as
   * "no metrics".
   */
  availability?: MetricAvailability[]
  /**
   * Issue 2613. Which device sources the user has connected: ring, strap, Health Connect. Definitions
   * in `@trainingai/shared/health/connected-sources` (strap means strap-sourced heart rate seen in
   * the last `CONNECTED_SOURCE_WINDOW_DAYS` days).
   *
   * **Optional, and absent means unknown.** A payload cached on the device before this field existed
   * lacks it, and so does one built while the source lookup failed. Never read absent as `false`.
   */
  connectedSources?: ConnectedSources
  // Temperature deviation vs personal baseline (°C). BLE-derived (oura_daily_summary.temp_dev_c,
  // last rolled-up night) when available; frozen Cloud value only as an annotated fallback.
  temperatureDeviation: number | null
  temperatureDeviationSource: 'ble' | 'cloud' | null
  // Readiness value for display: our own composite, null when there isn't enough data to compute
  // one. Oura's readiness is never shown in its place (scoring doc rule 5, #3000).
  readinessDisplayScore: number | null
  sleepScore: number | null
  /**
   * #3667: the wake date of the night `sleepScore` scored, null with no score. The newest night can
   * be days old (the ring not worn), so a surface shows the score as current only through
   * `currentSleepScore`, the Sleep card's own today-or-yesterday rule.
   */
  sleepScoreDate: string | null
  /**
   * #4252: the wake date of the night the readiness inputs (resting HR, HRV, temperature, sleep
   * balance, the previous night's sleep score) came from, null when there was none. The newest night
   * can be days old (ring off or unsynced), so a surface shows `readinessDisplayScore` as current only
   * through `currentReadinessScore`, the same today-or-yesterday rule as the Sleep card's night.
   */
  nightDate: string | null
  /** OR-204: how complete today's own sleep score is. Null when there is no score. */
  sleepScoreCoverage: import('@trainingai/shared/health/sleep-score').SleepScoreCoverage | null
  activityScore: number | null      // Oura activity score blended with logged training load
  activityBlend: ActivityBlendResult
  /**
   * Always null. It carried Oura's readiness contributors; ours are `readinessCompositeContributors`.
   * Kept in the shape so a client built against it still decodes the payload (#3000).
   */
  readinessContributors: null
  sleepContributors: Record<string, number | null> | null
  activityContributors: Record<string, number | null> | null
  // Activity Score v2 (2026-07-22) — the goal-anchored inputs/targets behind today's activity score,
  // for rendering real-unit gauges (steps/kcal/sessions vs goal) on the Activity detail screen. Null
  // when there's nothing to score at all (mirrors activityScore's null case).
  // Derived from DailyGoals rather than re-listing its fields: the hand-written copy silently
  // omitted `sessionVolumeGoalKg` when Q-190 added it, so the UI could not compute the volume
  // target it renders. Widening DailyGoals now reaches this payload automatically.
  activityGoals: (DailyGoals & { moveHoursGoal: number | null }) | null
  activitySignals: {
    steps: number | null; activeCalories: number | null
    // Zone-minutes / move-every-hour — null (not zero) when there's no intraday HR series to derive
    // them from today (e.g. no baseline resting HR yet); zero is a real "no elevated HR today" result.
    zoneMinutes: number | null; moveHours: number | null
    sessions7d: number; volume7dKg: number
  } | null
  // True when the over-exertion taper (ACWR above the optimal band) pulled the displayed score
  // below the pre-taper goal-completion score.
  activityTaperApplied: boolean
  hrCurrent: number | null
  hrMin: number | null
  hrAvg: number | null
  hrMax: number | null
  vo2Max: number | null
  vascularAge: number | null
  // Day of the newest Cloud row carrying vo2Max or vascularAge. UI renders these
  // "as of <day>", never as today's reading: each metric's own day where it has one (#3077).
  cloudVitalsDate: string | null
  vo2MaxDate?: string | null
  vascularAgeDate?: string | null
  stressHigh: number | null
  recoveryHigh: number | null
  recommendedBedtimeStart: number | null
  recommendedBedtimeEnd: number | null
  isLowWearToday: boolean
  baselineHrv: number | null  // 28-day low-wear-excluded average, ms rMSSD
  recentHrv: number | null    // 7-day average, ms rMSSD
  restingHr: number | null          // recent (7-day) average resting HR, bpm — the score's input
  restingHrBaseline: number | null  // 28-day low-wear-excluded average resting HR, bpm — the high/low reference
  /**
   * The most recent single-night resting HR, bpm, and the date it was measured (TN-13).
   *
   * **Not the same thing as `restingHr`, and the difference is the entry.** Re-measured against
   * production on 2026-08-30 over **71 nights**: the nightly value moves **2.50 bpm** night to night
   * while the 7-day mean moves **0.58**, so the mean discards **77 % of the daily movement** in the
   * signal that best predicts how the owner feels (r = +0.557 against their own check-in, best of
   * nine). TN-13 recorded 2.11 / 0.33 / 84 % over 50 nights; the conclusion is unchanged and the
   * figures are restated here because a number nobody re-measures drifts.
   *
   * Bounded to the last 7 days: a resting HR from a month ago is not "last night", and presenting one
   * as if it were is worse than showing nothing. `restingHrLastNightDate` is what lets a consumer say
   * *when*, rather than implying it is today's.
   */
  restingHrLastNight: number | null
  restingHrLastNightDate: string | null
  // Own baseline-relative composite (Oura BLE Phase 5 addendum A4) — only computed
  // when Oura Cloud's readiness score isn't available and we have a daily_summary
  // row for last night. null otherwise (never fabricated).
  // Per-factor sub-scores (0-100) of the app's own readiness composite, keyed by the
  // composite's camelCase weight keys. Lets the Readiness detail show each factor's actual
  // score (not just its weight) with a tap-to-expand explanation. null when no composite.
  readinessCompositeContributors: Record<string, { score: number; provisional: boolean; gap?: ContributorGap | null; scale?: 'oura_contributor' }> | null
  // Illness radar (Sub-plan E §5.5) — vs-baseline deviation flag; null until we have a summary.
  illnessFlag: IllnessFlag | null
  illnessScore: number | null                                           // 0-100, 0 while learning
  illnessBiomarkers: Partial<Record<IllnessBiomarkerKey, IllnessBiomarker>> | null
  illnessSuppression: number         // readiness points subtracted by the radar (0 unless elevated/fever)
  illnessAdvisory: string | null     // inline copy for the readiness surface, null when nothing to say
  /** TN-46: vial-dosed administrations in the last few days, newest first. Optional because a cached
   *  payload from before it existed does not carry it. Context only: no score
   *  reads it. The advisory above names the latest when a flag is up. */
  recentDoses?: RecentDose[]
  // Our own derived stress-resilience (stress_resilience_2_2_1) — supersedes the frozen Oura Cloud
  // resilience string. null until enough history accrues (never fabricated).
  ownResilienceLevel: number | null                                          // 1.0-5.0
  ownResilienceBand: 'low' | 'limited' | 'adequate' | 'solid' | 'strong' | null
  ownResilienceConfidence: number | null
  // LA-158: the day the level above was produced. The level is the most recent one in a 7-day
  // window, NOT necessarily today's, and the tile had no way to tell the two apart — on
  // 2026-09-27 it was rendering 09-22's level as current. A surface that shows a number owes
  // the reader its date whenever the number can be days old.
  ownResilienceAsOf: string | null                                           // 'YYYY-MM-DD'
  // LA-158: what was observed when no level could be shown, so the surface can say why instead
  // of rendering nothing. Deliberately NOT a diagnosis: the payload looks at 7 days while the
  // model gates on `windowDays`, so a shortfall here is consistent with the coverage gate having
  // closed without establishing it. The numbers let the surface state what is true —
  // "N of the last M days had enough daytime coverage; the model needs K of W" — and no more.
  // `null` for the threshold fields means the resilience constants were not injected on this
  // request, which is a different thing from a threshold of zero.
  ownResilienceUnavailable: {
    daysSeen: number
    daysMeetingCoverageGate: number | null
    coverageGateMinutes: number | null
    minValidDays: number | null
    modelWindowDays: number | null
  } | null
  /**
   * #4548: the reads this answer lost, sorted, present ONLY when one failed (an unmarked answer is
   * byte-for-byte what it was). Each lost read was answered with its empty value, so a figure here may
   * be lower than the truth, and the stored readiness or sleep row it would have fed was not written
   * on this read (see `STORED_ROW_READS`). Absent means nothing was lost, never "unknown".
   */
  degraded?: string[]
}

/** The table of which reads each stored row is built on lives in the shared package, so the day audit reads the same one (#4548). */
export { STORED_ROW_READS }
/**
 * Exported for TN-6a's pass test: the ladder's contribution has to be measured, not read.
 * issue 2151: no production path calls this any more (its only caller was the Oura-score arm, which
 * never ran). It stays, with `temp-penalty-suspension.test.ts`, as the record of what the ladder did.
 */
export function computeBlendedScore(
  ouraScore: number,
  acwr: number | null,
  tempDev: number | null,
  /** TN-6a: false suspends the temperature ladder entirely. See `isTemperatureBaselineCentred`. */
  tempLadderTrusted: boolean,
): { score: number; source: 'oura+acwr' | 'oura' } {
  let modifier = 0
  let source: 'oura+acwr' | 'oura' = 'oura'

  if (acwr != null) {
    source = 'oura+acwr'
    if (acwr >= ACWR_THRESHOLDS.lowMax && acwr <= ACWR_THRESHOLDS.optimalMax) modifier += 3
    else if (acwr > ACWR_THRESHOLDS.optimalMax && acwr <= ACWR_THRESHOLDS.highMax) modifier -= Math.round(6 * (acwr - ACWR_THRESHOLDS.optimalMax) / 0.2)
    else if (acwr > ACWR_THRESHOLDS.highMax) modifier -= 15
    else if (acwr < ACWR_THRESHOLDS.veryLowMax) modifier -= 5
  }

  const raw    = ouraScore + modifier
  // TN-6a: the ladder is skipped outright while the baseline is uncentred, rather than the
  // thresholds being widened. Widening would hide a broken input behind a plausible firing rate and
  // permanently desensitise a real fever once the baseline converges — the same answer TN-6 and
  // Q-506 both give. Nulling the deviation here is what makes every arm below unreachable.
  const dev    = tempLadderTrusted ? tempDev : null
  const absDev = dev != null ? Math.abs(dev) : 0

  let score: number
  if (dev != null && absDev > 1.0) {
    score = Math.min(40, Math.max(0, raw))
  } else if (dev != null && absDev > 0.5) {
    score = Math.max(0, Math.min(100, raw - 20))
  } else if (dev != null && absDev > 0.3) {
    score = Math.max(0, Math.min(100, raw - 10))
  } else {
    score = Math.max(0, Math.min(100, raw))
  }

  return { score, source }
}

// TN-13: the latest night's resting HR, picked by max date. It lives in `packages/shared` now so the
// running plan and cardio week read it the same way (#3216). The caller passes rows already bounded
// to the last 7 days, which is what stops a stale reading being presented as last night's; low-wear
// days are deliberately NOT excluded, unlike the baseline. Re-exported for its existing test.
export { latestRestingHrRow }

/**
 * Why there is no readiness score, if there is none. #4260: with exactly one baseline input recorded
 * the composite is withheld, and neither existing sentence is true of that day ("Nothing recorded",
 * or history that waiting would fix), so it carries no reason and the surfaces show the dash alone.
 */
function readinessAvailability(
  value: number | null, composite: ReadinessCompositeResult | null, staleNight: boolean,
): MetricAvailability {
  const result = metricAvailability('readiness', value, composite?.contributors ?? {}, staleNight)
  const oneInput = composite != null && composite.score == null && composite.coreInputs > 0
  return oneInput && !staleNight ? { ...result, gap: null } : result
}

export async function buildReadinessPayload(
  userId: string,
  tz: string,
  // #3206: a caller that has already read the switch day passes it (null = none) to spare the second lookup.
  knownSwitchDay?: string | null,
): Promise<ReadinessScoreResponse> {
  const repo = await getRepository()
  // #4548: the swallowed reads below name themselves here; see `STORED_ROW_READS` for what each one feeds.
  const reads = lostReads()

  const todayIso    = todayInTz(tz)
  const todayMid    = todayMidnightUtc(tz)
  const { from28dIso, from7dIso } = readinessWindowStarts(todayIso)
  const from28dDate = dateStrMidnightInTz(from28dIso, tz)
  // Calendar-day arithmetic, not `todayMid + 86_400_000`: across a DST change a local day is 23 or 25 hours.
  const tomorrowMid = dateStrMidnightInTz(shiftDateStr(todayIso, 1), tz)

  // Issue 2613: a failed lookup leaves the field out (unknown), never false.
  const connectedSourcesP = (async () => {
    const [ringSamples, recent, ouraTokens] = await Promise.all([
      repo.hasOuraBleSamples(userId),
      repo.getRecentSourceFacts(userId, dateStrMidnightInTz(shiftDateStr(todayIso, -CONNECTED_SOURCE_WINDOW_DAYS), tz)),
      repo.getOuraCloudTokens(userId),
    ])
    return connectedSources({ ringSamples, ...recent, ouraCloudTypes: ouraCloudDeliveredTypes(ouraTokens) })
  })().catch(() => undefined)

  // #2182: the zone ceiling is the HR profile's — one max for the zone bar and Activity's zone minutes.
  const hrProfileP = resolveHrProfile(repo, userId, tz).catch(() => null)  // a missing profile is named below, with the resolver's own marks
  // #3114: the per-minute movement series decides the move lane (a source's day may start before local
  // midnight, Oura's at 4 a.m., hence the day before). Today's live read may go without it; a
  // finalised day may not (`loadActivityDay`).
  const movementSeriesP = reads.settle(READ.movement, (async () => repo.getPerMinuteMovementSeries(userId, shiftDateStr(todayIso, -1), todayIso))(), [] as Awaited<ReturnType<typeof repo.getPerMinuteMovementSeries>>)
  const switchDayLost = () => reads.lost(SWITCH_DAY_READ)
  const [bodyMetrics, sleepSessions, recentSessions, ouraRows, program, todayHrRows, dailySummaries, derivedTodayRows, cloudVitals, userProfile, userGoals, doseEvents, connectedSourcesSummary, recoveryContributors, switchDay, stepsRead, metChangedAt, recoveryHours] = await Promise.all([
    repo.listBodyMetrics(userId, from28dIso, todayIso),
    // #4548: the nights' own device lookup is a switch-day read too.
    repo.listSleepSessions(userId, from28dIso, todayIso, { onSwitchDayUnread: switchDayLost }),
    repo.getWorkoutSessionsFrom(userId, from28dDate),
    repo.getOuraDaily(userId, from28dIso, todayIso),
    repo.getActiveProgram(userId),
    repo.getHrForWindow(userId, todayMid, tomorrowMid),
    repo.getOuraDailySummary(userId, from28dIso, todayIso),
    repo.getOuraDailyDerived(userId, from7dIso, todayIso),
    repo.getLatestOuraCloudVitals(userId),
    repo.getUserById(userId),
    // Q-524: the step goal the user set, which wins over the activity-level default.
    reads.settle(READ.goals, repo.getUserGoals(userId), null),
    // TN-46: context for a flagged day, never an input to the score. A failure costs the context only.
    reads.settle(READ.doses, (async () => repo.listDoseEvents(userId, shiftDateStr(todayIso, -DOSE_EFFECT_LOOKBACK_DAYS), todayIso))(), [] as Awaited<ReturnType<typeof repo.listDoseEvents>>),
    connectedSourcesP,
    // #2984: a source's own recovery contributor, for the one input with no underlying value. A failure
    // leaves that input missing, which is what it is without the read.
    reads.settle(READ.recoveryContributors, (async () => repo.getRecoveryContributors(userId, from28dIso, todayIso))(), [] as Awaited<ReturnType<typeof repo.getRecoveryContributors>>),
    // #3193: a failed lookup still reads as no switch (the ring's value stands, as before the switch existed);
    // #4548: it is named, and the rows built on it are not stored in this pass.
    (async () => knownSwitchDay !== undefined ? { day: knownSwitchDay, ok: true } : readSwitchDay(repo, userId))(),
    // #3134: today's and yesterday's treadmill steps join the device count in the Activity score. A failed
    // read costs those steps only, so the score is served on the device count, as before this read existed.
    readIndoorSteps(repo, userId, shiftDateStr(todayIso, -1), todayIso),
    // #3079: a finished day whose Oura MET changed after its stamp is scored once more, as the
    // training-stress re-check does. A failed read only loses that trigger for this read. Read here
    // with the rest rather than after them (#3392): it adds no round trip to the read.
    reads.settle(READ.activityRecheck, (async () => repo.getOuraCloudMetChangedAt(userId, metLookbackFrom(todayIso, ACTIVITY_FINALISE_DAYS), shiftDateStr(todayIso, -1)))(), [] as Awaited<ReturnType<typeof repo.getOuraCloudMetChangedAt>>),
    // #3075 stage 2: recovery-index hours from a source's overnight heart-rate series, for the last week
    // of wake dates (tonight's is the one scored). A failed read leaves the contributor standing.
    reads.settle(READ.overnightRecovery, (async () => repo.getOvernightRecoveryHours(userId, Array.from({ length: 8 }, (_, i) => shiftDateStr(todayIso, -i)), tz))(), [] as Awaited<ReturnType<typeof repo.getOvernightRecoveryHours>>),
  ])
  if (!switchDay.ok) reads.lost(SWITCH_DAY_READ)
  if (!stepsRead.ok) reads.lost(TREADMILL_STEPS_READ)
  const stepActivityLogs = stepsRead.logs

  const derivedToday = derivedTodayRows.find(r => r.day === todayIso) ?? null
  // #2998: from the day the user switched to the Oura API, today's ring row is a partial leftover, so
  // its daytime stress and recovery give way to Oura's. Display and availability only, never a score input.
  const ringStressToday = beforeSourceSwitch(todayIso, switchDay.day) ? derivedToday : null
  // Latest day with a produced resilience level (today may be too incomplete to resolve one yet).
  // #3206: from the switch day the ring's rows are leftovers, so none of them is offered as the level
  // (the coach does the same). Oura's level is its own word and is not mapped onto this 1-5 scale.
  const ringDerivedRows = derivedTodayRows.filter(r => beforeSourceSwitch(r.day, switchDay.day))
  const latestResilience = [...ringDerivedRows].reverse().find(r => r.resilienceLevel != null) ?? null
  // LA-158: when there is no level, record what was actually observed rather than leaving the
  // surface to render nothing and say nothing. Measured 2026-09-27: resilience had published
  // nothing since 09-22 and the only reason anyone knew was a query against the table.
  const resilienceUnavailable = latestResilience?.resilienceLevel != null
    ? null
    : observeResilienceCoverage(ringDerivedRows.map(r => r.daytimeStressCoverageMin))
  const ouraToday = ouraRows.find(r => r.date === todayIso) ?? null
  // #3668: the low-wear rule reads each day's wear in the generic shape the connector maps.
  const wear = wearByDate(ouraDailyWear(ouraRows))

  // ── HR stats for today ──────────────────────────────────────────────────────
  const hrCurrent = todayHrRows.length > 0 ? todayHrRows[todayHrRows.length - 1].bpm : null
  const hrMin     = todayHrRows.length > 0 ? Math.min(...todayHrRows.map(r => r.bpm)) : null
  const hrMax     = todayHrRows.length > 0 ? Math.max(...todayHrRows.map(r => r.bpm)) : null
  const hrAvg     = todayHrRows.length > 0
    ? Math.round(todayHrRows.reduce((s, r) => s + r.bpm, 0) / todayHrRows.length)
    : null

  // ── Custom signals (always computed — used as fallback + for ACWR/earlyDeload) ──

  // "Last night" = the most recent NIGHT, not the most recent session. Sorting by sleepEnd and taking
  // the first scored a post-waking nap instead of the night (F-1/Q-1) — a 20-minute nap once produced
  // a Sleep Score of 5 against a 7.86 h night. `nightSessions` classifies by circadian position and
  // reassembles fragmented nights, so a wake-up in the middle no longer splits one night into two.
  const nights = nightSessions(sleepSessions, tz)
  const lastSleep  = canonicalLatestNight(nights, tz)
  // #2265: a night the owner marked partial is present but unscored: it has no hours to read as short
  // (the legacy 0–40 sleep term and `hasSufficientData` both work from hours), and no Sleep Score.
  const lastNightPartial = isPartialNight(lastSleep)
  const sleepHours = lastNightPartial ? null : lastSleep?.durationHours ?? null
  // Our own 0–100 Sleep Score (recovered open_health weights + contributor curves). Feeds both
  // the standalone Sleep chip (0–100) and the readiness composite's internal 0–40 sleep term.
  // Falls back to the crude duration-only estimate when there's no session to score at all.
  // Baselines come from the *prior* nights only, by the scored night's end (#2456), so the night
  // never contributes to the bar it is judged against. #3079: through `scoreSleepForDate`, the one
  // night window the re-score of a changed night uses too, so the two paths cannot disagree.
  // #3099: scored against the 28 days before the NIGHT's date, not today's. Before Oura delivers last
  // night, or when the ring was not worn, the newest night is older than today, so the days its window
  // reaches before this read's 28-day load are fetched as well. Only the Sleep Score reads them; every
  // other input keeps the window it always had.
  const scoredFrom = lastSleep ? shiftDateStr(lastSleep.date, -SLEEP_SCORE_HISTORY_DAYS) : null
  const olderSleep = scoredFrom != null && scoredFrom < from28dIso
    ? await reads.settle(READ.olderSleep, repo.listSleepSessions(userId, scoredFrom, shiftDateStr(from28dIso, -1), { onSwitchDayUnread: switchDayLost }), [] as Awaited<ReturnType<typeof repo.listSleepSessions>>)
    : []
  const sleepScoreResult = lastSleep ? scoreSleepForDate([...olderSleep, ...sleepSessions], lastSleep.date, tz)?.result ?? null : null
  const sleepScore100 = sleepScoreResult?.score ?? null
  const ownSleepContributors = sleepScoreResult ? sleepComponentsToContributors(sleepScoreResult.components) : null
  // #3374: readiness' sleep terms stay on the source's average HRV. The shown and stored Sleep Score
  // (`sleepScore100`) reads ours; feeding that in here would move readiness, which was not asked for.
  const readinessSleepScore = lastSleep
    ? scoreSleepForDate(onSourceAverageHrv([...olderSleep, ...sleepSessions]), lastSleep.date, tz)?.result.score ?? null
    : null
  const sleepComponent = readinessSleepScore != null
    ? Math.round((readinessSleepScore / 100) * 40)
    : sleepHours != null ? Math.min(40, Math.round((sleepHours / 8) * 40)) : 0

  // #3001: the displayed baselines and the 7-day means are of the device that measured the newest
  // night. Oura's HRV and the ring's differ by definition, so an Oura week judged against a baseline
  // pooled with ring nights shows a change in the person that is a change of ruler. Until that device
  // has the 5 nights a baseline needs, the baseline reads as not yet known rather than the other device's.
  // #3601: and of that device's newest algorithm version, read from the same night's sleep, so a source
  // that changes its algorithm starts these baselines again rather than pooling the two rulers.
  const versionOn     = nightAlgorithmVersion(sleepSessions)
  const hrvOnDevice   = rowsOfDeviceInUse(bodyMetrics, m => m.hrvMs, m => m.hrvSource, m => versionOn(m.date, m.hrvSource))
  const hrvRows       = excludeLowWearDays(hrvOnDevice, wear)
  const recentHrvRows = hrvOnDevice.filter(m => m.date >= from7dIso)
  const baselineHrv   = hrvRows.length >= 5
    ? hrvRows.reduce((s, m) => s + m.hrvMs!, 0) / hrvRows.length
    : null
  const recentHrv = recentHrvRows.length
    ? recentHrvRows.reduce((s, m) => s + m.hrvMs!, 0) / recentHrvRows.length
    : null
  const hrvScore = baselineHrv && recentHrv
    ? Math.max(0, Math.min(30, Math.round(30 * (recentHrv / baselineHrv))))
    : 0

  // The 7-day mean and the baseline are of the device in use; `restingHrBaseline` picks the same rows.
  const recentRhrRows = rowsOfDeviceInUse(bodyMetrics, m => m.restingHeartRate, m => m.restingHeartRateSource, m => versionOn(m.date, m.restingHeartRateSource))
    .filter(m => m.date >= from7dIso)
  const baselineRhr   = restingHrBaseline(bodyMetrics, wear, versionOn)
  const recentRhr = recentRhrRows.length
    ? recentRhrRows.reduce((s, m) => s + m.restingHeartRate!, 0) / recentRhrRows.length
    : null
  const rhrScore = baselineRhr && recentRhr
    ? Math.max(0, Math.min(20, Math.round(20 * (baselineRhr / recentRhr))))
    : 0

  // TN-13 — the latest single night, which is a different question from the 7-day mean above.
  const lastNightRhrRow = latestRestingHrRow(recentRhrRows)

  // Goal-anchored Activity score (W-B), live for the day in progress. Scored by the same function
  // that finalises a finished day (#2435), so today's ring and tomorrow's stored value can't drift.
  // Over-exertion past the ACWR optimal band tapers the *displayed* score.
  const hrProfile = await hrProfileP
  // The resolver names a stand-in max HR (`maxHrIsUnread`); a missing profile counts as unread too.
  if (maxHrIsUnread(hrProfile)) reads.lost(READ.heartRateProfile)
  // #4548: the resolver's other two marks. A resting heart rate it could not read is the default's, and a
  // sleep read it lost keys the resting mean without its algorithm version: today's live Activity score
  // is then built on a stand-in, and the answer says so. Neither feeds a row this payload stores.
  if (hrProfile?.restingHrSource === 'unavailable') reads.lost(READ.restingHeartRate)
  if (hrProfile?.sleepUnread) reads.lost(READ.restingHeartRateVersion)
  const activityToday = scoreActivityForDay({
    date: todayIso,
    tz,
    bodyMetrics,
    // #3388: the one resting-HR rule the HR zones and Body Battery read, so a day's zone minutes agree.
    // #3612: keyed by (source, algorithm version) over the same 28 days' sleep, as theirs is.
    restingHr: restingHrOnDay(bodyMetrics, todayIso, versionOn),
    hrRows: todayHrRows,
    metGrid: perMinuteMovementGrid(await movementSeriesP, todayMid.getTime(), tomorrowMid.getTime()),
    maxHr: hrProfile?.maxHr ?? null,
    sessions: recentSessions,
    program,
    user: userProfile,
    stepsGoal: userGoals?.stepsGoal ?? null,
    activityLogs: stepActivityLogs,
  })
  const { result: activityResult, goals, load, acwr } = activityToday
  const { sessions7d, volume7dKg } = activityToday.signals
  const todayWorkoutVolumeKg = load.todayVolumeKg
  const recentDoseList = recentDoses(doseEvents, todayIso)
  const ownActivityScore = activityResult?.preTaperScore ?? null // pre-taper: today's, for availability
  const activityDisplayScore = activityResult?.score ?? null      // tapered → the card / display

  // #3358: yesterday's activity reaches readiness once, as the finished score below. The cut-down
  // second copy (steps, energy and strength on today's goals) that sat beside it is retired.
  const yesterdayIso = shiftDateStr(todayIso, -1)

  // #2435: readiness's activity-balance input is the previous COMPLETED day's Activity score, read
  // pre-taper so load fatigue isn't counted twice. It used to read today's partial score, so a
  // morning readiness saw a near-empty day's movement. A finished day is scored once over the whole
  // day and stamped final; yesterday is finalised here first if no read has done it yet, and any
  // older day in the look-back still holding a partial value is finalised behind the read.
  const nowDate = new Date()
  const activityStamps = new Map(derivedTodayRows.map(r => [r.day, activityFinalisedAt(r.activityContributors)]))
  const staleActivityDays = staleFinishedDays(
    todayIso, tz, activityStamps, ACTIVITY_FINALISE_DAYS, activityFinalGrace(nowDate),
    new Map(metChangedAt.map(r => [r.date, r.changedAt])),
  )
  // A max HR that stands in for a failed read is not stored as a day's final score (the load refuses).
  const maxHrOption = { maxHr: hrProfile?.maxHr ?? null, maxHrUnread: maxHrIsUnread(hrProfile) }
  // #4548: yesterday's figure is SERVED to the readiness below even when the lookup behind it was lost
  // (as it always was); only its store, and readiness's, is refused. The background pass only stores.
  const yesterdayOption = { ...maxHrOption, allowLostSwitchDay: true }
  const reportFinalise = (day: string, stage: 'scoring' | 'storing') => (err: unknown) =>
    reportServerError(new Error(`[readiness-score] ${stage} activity for ${day} failed — read still served`, { cause: err }), { userId })
  // Yesterday with no stamp at all has no usable stored value (a pre-#2435 row is a partial day), so
  // the read waits for it. Yesterday inside its grace has a stored value: the read uses it and the
  // re-score runs behind it. Scoring and storing are separate steps, so a failed write still hands
  // readiness the value that was scored.
  let prevCompletedDayActivityScore = finalisedPreTaper(derivedTodayRows.find(r => r.day === yesterdayIso)?.activityContributors)
  let backgroundActivityDays = staleActivityDays
  if (activityStamps.get(yesterdayIso) == null) {
    backgroundActivityDays = staleActivityDays.filter(d => d !== yesterdayIso)
    const scored = await scoreFinishedActivityDay(repo, userId, tz, yesterdayIso, nowDate, yesterdayOption)
      .catch(err => { reportFinalise(yesterdayIso, 'scoring')(err); reads.lost(READ.yesterdaysActivity); return null })
    if (scored) {
      prevCompletedDayActivityScore = scored.result?.preTaperScore ?? null
      if (scored.switchDayLost) reads.lost(SWITCH_DAY_READ)
      else await storeFinishedActivityDay(repo, userId, yesterdayIso, scored, nowDate).catch(reportFinalise(yesterdayIso, 'storing'))
    }
  }
  if (backgroundActivityDays.length > 0) {
    // One at a time and fire-and-forget, like the training-load re-check (#2400): the read never
    // waits on it and a first visit after a week away does not open seven at once. One pass per user
    // at a time, so parallel reads do not each run their own.
    runBackgroundFinalise(userId, async () => {
      for (const day of backgroundActivityDays) {
        const scored = await scoreFinishedActivityDay(repo, userId, tz, day, nowDate, maxHrOption).catch(reportFinalise(day, 'scoring'))
        if (scored) await storeFinishedActivityDay(repo, userId, day, scored, nowDate).catch(reportFinalise(day, 'storing'))
      }
    })
  }

  // Q-284 — our own Activity Score, always. `blendActivityScore` used to adjust an Oura Cloud
  // activity score on the days one existed; it is deleted, because no such day can occur again.
  // `oura_daily.activity_score` has had no value since **2026-07-07, the BLE re-key date itself**,
  // and that table's only remaining writer is the rollup's wear-time step, which sets
  // `nonWearTimeSec` and nothing else. The entry recorded the branch as "1 day in 40" and was filed
  // as a decision on that basis; that one day was the re-key boundary, counted inclusively.
  //
  // The shape is kept rather than collapsed: it is part of this payload's contract and
  // `health-score-detail.tsx` reads it. `adjustment` is now structurally 0.
  const activityBlend: ActivityBlendResult = {
    base: activityDisplayScore,
    adjustment: 0,
    final: activityDisplayScore,
    trained: todayWorkoutVolumeKg > 0,
  }

  const loadScore = acwr != null
    ? acwr >= ACWR_THRESHOLDS.lowMax && acwr <= ACWR_THRESHOLDS.optimalMax ? 10
      : acwr > ACWR_THRESHOLDS.optimalMax ? Math.max(0, Math.round(10 * (ACWR_THRESHOLDS.highMax - acwr)))
      : Math.round(10 * acwr / ACWR_THRESHOLDS.lowMax)
    : 5

  // ── Own baseline-relative composite (Oura BLE Phase 5 addendum A2 + A4) ──────
  // z-scores compare tonight's value against the PRIOR night's baseline (the state
  // before tonight was folded in) — the same pre-update relationship
  // oura_daily_summary.temp_dev_c already captures for temperature.
  //
  // #2984: the night's inputs are chosen PER INPUT, not per row. This used to run the ring path
  // whenever any `oura_daily_summary` row sat in the window, so after the 17 Oct switch to the Oura
  // Cloud API a partial ring row held five of eight inputs at a neutral 50 while Oura's values for
  // the same night went unread. `resolveReadinessNightInputs` takes each input from tonight's ring
  // summary where it can score it, else from the generic value for the same night against a normal
  // of that device's own nights. The composite and the illness radar both read that one result, so
  // they cannot disagree about a night (PS-42).
  const latestSummary = dailySummaries.length > 0 ? dailySummaries[dailySummaries.length - 1] : null
  const night = resolveReadinessNightInputs({
    today: todayIso,
    summaries: dailySummaries,
    bodyMetrics,
    nights: canonicalNightsByDate(nights, tz),
    temperatureDeviations: ouraTemperatureDeviations(ouraRows),
    recoveryContributors,
    recoveryHours,
  })

  // Temp deviation for display: tonight's ring value, else Oura's own for the same night.
  const temperatureDeviation = night.temperatureDeviation?.value ?? null
  const temperatureDeviationSource: 'ble' | 'cloud' | null = night.temperatureDeviation?.source ?? null

  // Cloud-only daily products (day summary, bedtime window) are only emitted when the backing
  // row post-dates the re-key. Structurally always-null today (the wear-time writer is the only
  // live oura_daily writer) — this makes the invariant explicit and survives any future manual
  // Cloud re-sync. Stress/recovery are NOT gated here: 10c coalesces live derived values over
  // Cloud below, and only the Cloud fallback is gated.
  const cloudDailyLive = ouraToday != null && !isPreRekey(ouraToday.date)
  // #3616: today's daytime stress and recovery as the connector maps them (generic shapes, minutes),
  // behind the same re-key gate as before. The response stays seconds (S5); the stored values are whole
  // seconds, so rounding gives back exactly what the source sent.
  const sourceStressToday = cloudDailyLive ? ouraDaytimeHighStress(ouraRows).find(s => s.date === todayIso) ?? null : null
  const sourceRecoveryToday = cloudDailyLive ? ouraDaytimeHighRecovery(ouraRows).find(s => s.date === todayIso) ?? null : null
  const sourceStressSec = sourceStressToday != null ? Math.round(sourceStressToday.minutes * 60) : null
  const sourceRecoverySec = sourceRecoveryToday != null ? Math.round(sourceRecoveryToday.minutes * 60) : null

  // Generic-source fallback (Q-43): a user without a ring has no oura_daily_summary. Health Connect
  // and manual logs supply HRV, resting HR and sleep duration in the generic tables — enough for the
  // SAME composite, with the contributors it has no input for falling back to its own neutral. The
  // per-input choice above now covers both cases; this only decides whether there is anything to
  // score at all, exactly as before.
  const genericHrvCount = bodyMetrics.filter(m => m.hrvMs != null && m.hrvMs > 0).length
  const genericRhrCount = bodyMetrics.filter(m => m.restingHeartRate != null && m.restingHeartRate > 0).length
  const hasGenericRecoverySignal = readinessSleepScore != null || genericHrvCount >= 2 || genericRhrCount >= 2
  // Days carrying any recovery signal at all — the night count for an input with no per-device count.
  const genericHistoryDays = new Set([
    ...bodyMetrics.filter(m => (m.hrvMs != null && m.hrvMs > 0) || (m.restingHeartRate != null && m.restingHeartRate > 0)).map(m => m.date),
    ...nights.map(n => n.date),
  ]).size
  const nHistory = latestSummary?.nHistory ?? Math.max(0, genericHistoryDays - 1)

  const ownComposite: ReadinessCompositeResult | null = (latestSummary || hasGenericRecoverySignal)
    ? computeReadinessComposite({
        ...compositeNightFields(night),
        previousNightScore: readinessSleepScore,
        activityBalanceScore: prevCompletedDayActivityScore,
        nHistory,
      })
    : null

  // Illness radar (Sub-plan E §5.5) — a rule-based vs-baseline deviation flag over the same
  // temp/RHR/HRV z-scores. Surfaced as a bounded readiness suppression + advisory, never a new
  // weighted contributor (those biomarkers are already composite contributors — that would
  // double-count). Stays "learning" until the baseline is mature, so a cold user is never flagged.
  //
  // PS-42 / #2984: the radar runs whenever the composite does, on the SAME per-input z-scores
  // (`illnessNightFields`), and renormalizes over whichever signals are present. Its maturity gate is
  // the youngest normal among the inputs carrying a z, so an input on a fresh device's normal can
  // never flag before that normal has `BASELINE_MIN_NIGHTS` nights.
  const illness = ownComposite ? computeIllnessRadar(illnessNightFields(night)) : null

  // ── Score + source ──────────────────────────────────────────────────────────

  // #4260: the composite gave no number (fewer than two of its four baseline inputs). Nothing else is
  // served in its place: `score` below stays a number only for the gates that are closed by this flag.
  const compositeWithheld = ownComposite != null && ownComposite.score == null

  let score: number
  let source: ReadinessScoreResponse['source']

  // issue 2151: there used to be a first arm here that blended Oura's own readiness score with ACWR
  // and the temperature ladder. `oura_daily.readiness_score` has been NULL since the 2026-07-07
  // re-key (the Cloud integration is gone), so it never ran; only these arms do.
  if (ownComposite?.score != null) {
    score  = ownComposite.score
    source = 'custom'
  } else {
    score  = sleepComponent + hrvScore + rhrScore + loadScore
    source = bodyMetrics.some(m => !holdsOnlyUnscoredOxygen(m)) ? 'custom' : 'none'
  }

  // Illness overrides an otherwise-OK readiness: subtract the bounded suppression (0 unless the
  // radar is elevated/fever) from the displayed score before banding and the deload check.
  if (illness) score = applyIllnessSuppression(score, illness.readinessSuppression)

  const bandLabel = scoreBand(score).label

  // Readiness for the chip/detail: our composite — but only when we
  // actually have a recovery signal (an HRV or RHR baseline, or the A4 daily_summary composite).
  // Without one the composite is just sleep+load and would mislead, so leave it null and let
  // the chip hide itself.
  //
  // #4252: and only when the night those inputs came from is last night or tonight's. With the ring off
  // for days the newest night is old, its baselines are still mature, and a composite built on it
  // (plus today's activity and load) was served as today's. A stale night serves no score, the way a
  // stale sleep score is shown as none (#3667); `nightDate` says which night it was.
  const nightIsStale = night.nightDate != null && !isCurrentNightDate(night.nightDate, todayIso)
  const readinessDisplayScore = !nightIsStale && !compositeWithheld && (baselineHrv != null || baselineRhr != null || ownComposite != null) ? score : null

  const hasSufficientData = !compositeWithheld && (sleepHours != null || lastNightPartial) && (baselineHrv != null || baselineRhr != null || ownComposite != null)

  // Early deload — the periodization modes the app drives, and not already in deload.
  //
  // TN-64(b), owner-approved 2026-09-24. This used to read `=== 'automatic'` alone, which made the
  // one automatic protective action in the app unreachable: measured 2026-09-25, the owner's two
  // `automatic` programs are his OLDEST and both inactive, while the active one is `ai_dynamic`.
  // So this was not "a gate that rarely fires" — it was dead for every session logged since he
  // moved across, 118 of them, none an early deload.
  //
  // `manual` stays out deliberately. What he approved was extending the recommender to the mode
  // the app itself periodizes; under `manual` he drives the phases, so the app proposing one is a
  // different question and is not this entry's to answer.
  //
  // The thresholds are NOT touched here (EARLY_DELOAD_SCORE_MAX / EARLY_DELOAD_ACWR_MIN). Moving
  // them in the same change would make it impossible to tell whether a prompt appeared because the
  // gate opened or because the bar dropped — and a threshold is Tuning's proposal, not this one's.
  // LA-138, answered 2026-09-27 and closed: `ai_dynamic` gets NO in-deload suppression, on
  // purpose. `inDeloadPhase` below can only ever be false for it — `listProgramPhases` resolves
  // through `programs.phase_set_id` and that mode has none (it periodizes dynamically, which is
  // the point of the mode; do NOT populate `program_phases` for it). The active program also has
  // `started_at` NULL, so the ternary below short-circuits before the phases are even fetched —
  // two independent reasons, where the entry named one.
  //
  // **Do not "fix" this by consulting `ai-dynamic.ts`'s deload signal.** That is
  // `deloadOrRestRecommended` — a RECOMMENDATION to deload, not a state of being in one.
  // Suppressing this warning on it would silence the prompt exactly when two independent systems
  // agree a deload is due, which is backwards. The honest "already deloading" signal for this
  // mode is a stored prescription with `phaseAction === 'deload'` under `prescriptionDrivesLoad`,
  // and that is SESSION-scoped while this gate is program-scoped — it would have to guess which
  // session it meant.
  //
  // What settles it is the asymmetry plus the count. A false suppression hides a health warning;
  // a false prompt costs one confirmation tap, since every early deload needs the owner's yes.
  // And there is nothing to suppress. Measured in production 2026-09-27: of the 119 logged
  // workout sessions, `is_early_deload` is false on every one — the 3 that carry a deload
  // `phase_type` are scheduled phase deloads off the two `automatic` programs, which is the
  // path that already has suppression. Revisit if an early deload ever actually fires.
  let earlyDeloadRecommended = false
  let earlyDeload: EarlyDeloadReason | null = null
  if (program?.phaseMode === 'automatic' || program?.phaseMode === 'ai_dynamic') {
    const phaseList = program.startedAt ? await repo.listProgramPhases(userId, program.id) : []
    let inDeloadPhase = false
    if (program.phaseMode === 'automatic') {
      // #5196: the phase of the session up next, as the workout screen shows it.
      if (phaseList.length > 0) {
        inDeloadPhase = (await readProgramPhaseNow(repo, userId, program, tz))?.status.phase.phaseType === 'deload'
      }
    } else if (phaseList.length > 0 && program.sessionsPerCycle && program.startedAt) {
      const sessionsCount = await repo.countSessionsSinceStart(userId, program.id)
      const { phase } = getCurrentPhase(phaseList, program.sessionsPerCycle, sessionsCount)
      inDeloadPhase = phase.phaseType === 'deload'
    }
    // issue 2151: early deload is gated on the HRV baseline alone. Oura's readiness score used to be
    // a second way in, but it is permanently null, so it never opened this gate.
    if (!inDeloadPhase && !compositeWithheld && baselineHrv != null && acwr != null) {
      earlyDeloadRecommended = earlyDeloadFires(score, acwr, nightIsStale)
      if (earlyDeloadRecommended) {
        earlyDeload = {
          score,
          acwr,
          scoreThreshold: EARLY_DELOAD_SCORE_MAX,
          acwrThreshold: EARLY_DELOAD_ACWR_MIN,
        }
      }
    }
  }

  // RV-83 — the three persists below used to be three separately-awaited upserts on a read path,
  // two of them usually to the same row. They collect here and drain as one statement per distinct
  // day; see `mergeDerivedPersists` for why merging them is safe by construction.
  const derivedPersists: DerivedPersist[] = []

  // Persist our own composite readiness in completed form for later analysis (compute-and-persist).
  // The composite already blends every signal (RHR / HRV / temperature / sleep balance / previous
  // night's sleep score / prev-day activity / recovery index / activity balance), so we record it
  // whole, as served — the stored value can't diverge from what the user sees. #3086: "as served"
  // means AFTER the illness radar's suppression. It used to store `ownComposite.score`, the number
  // before it, so on a day the radar read `elevated` or `fever` every reader of the stored value
  // (trends, the day timeline and log, the verdict, training stress, the coach) saw a readiness
  // higher than the one shown. The radar's flag, score and biomarkers are stored beside it (#3077's
  // first item), so a suppressed day stays explainable without a new column: the composite before
  // the radar is the stored score plus `READINESS_SUPPRESSION[illness_flag]` (unless clamped at 0),
  // and the contributors are the composite's own, unchanged. The
  // route still computes live for display (read-first is perf-gated and not adopted). Writes the
  // readiness columns, the illness radar's fields, `readiness_source`, `acwr` and its own
  // `model_versions.readiness` key (COALESCE upsert; `model_versions` is merged with `||`, so no
  // other pillar's stamp is touched). Best-effort: a persist failure must never fail the read.
  // The generic branch keys on today rather than a rollup's wake day (it has no rollup) — that is
  // the day the trend surfaces read, and it is what stops a Health Connect user's readiness trend
  // from being empty every day (Q-43). It only ever back-fills forward: days before this shipped
  // stay null, since nothing recorded them at the time.
  //
  // #3079: and only when that night is TODAY's. Until Oura delivers last night (under the Oura API
  // that is after the Oura app syncs, often mid-morning) the newest night is yesterday's, so this
  // used to write yesterday's row with a score built from today's activity, load and illness inputs,
  // replacing the readiness that day had actually shown, every morning. A finished day's readiness
  // is what it said that morning; a read of today before the night lands writes no readiness, and the
  // first read after it does. Today's `nightDate` never exceeds `todayIso` (the resolver caps it).
  // #3976: whether this read's readiness differs from what today's row held before the persist. The
  // verdict refresh below runs only then, so an unchanged read pays nothing for it.
  let readinessChanged = false
  // #4260: a withheld composite stores no score. Its contributors are still recorded, so the readers
  // that ask whether readiness is still learning can, and the radar's flag is not lost. A score an
  // earlier read stored today is left with the contributors it was computed from.
  if (ownComposite && night.nightDate === todayIso && !(compositeWithheld && derivedToday?.readinessScore != null)) {
    const storedScore = compositeWithheld ? undefined : score
    readinessChanged = storedScore != null && readinessSnapshotChanged(derivedToday, {
      readinessScore: storedScore,
      readinessContributors: ownComposite.contributors,
      readinessModelVersion: READINESS_MODEL_VERSION,
    })
    // `model_versions` is one shared JSONB across every pillar on this row, and the upsert writes a
    // provided column wholesale — so it is MERGED with what is already stored rather than replaced.
    // Writing `{ readiness: ... }` alone would drop bodyBattery's stamp and any other pillar's.
    //
    // Stamped from 2026-08-18 (Q-273): without it, the range calibration that shipped the same day
    // leaves an unmarked step in the readiness trend where old and new model scores meet, and no
    // later correlation can tell an input change from a model change. Sleep shipped without one and
    // has exactly that problem.
    // Writes only its own key: `upsertOuraDailyDerived` merges `model_versions` with `||` inside
    // the statement, so this no longer has to read the row and spread it back. That read-merge was
    // a two-statement race against any other pillar stamping the same day, and it read a value
    // that could already be stale (Q-273).
    // #2984: keyed on the night the inputs are for, which #3079 now requires to be today.
    derivedPersists.push({ day: todayIso, pillar: 'readiness', patch: {
      // `score`, not `ownComposite.score`: on this branch it is the composite less the radar's
      // suppression, the number `readinessDisplayScore` serves (#3086).
      readinessScore: storedScore,
      readinessContributors: ownComposite.contributors,
      // The radar ran on the same night inputs (`illnessNightFields`), whenever the composite did.
      // Until #3086 only the ring's rollup stored these, so after the switch to the Oura API the
      // stored flag stopped (#3077). `learning` is stored too, as the rollup did.
      illnessFlag: illness?.flag,
      illnessScore: illness?.score,
      illnessBiomarkers: illness?.biomarkers,
      // Both labels are our own composite and AI surfaces read both (`liveReadinessByDay`, #2992).
      // Where each input came from is on the contributors (`source`); the Health Connect recompute
      // reads that, not this label, to decide which days to clear.
      readinessSource: readinessSourceLabel(night, latestSummary != null, switchDay.day),
      modelVersions: { readiness: READINESS_MODEL_VERSION },
      // TN-64(a): the OTHER half of the early-deload gate. The score has always been stored and
      // the ACWR never was, so "the gate never opened" could not be told apart from "the gate was
      // never reached" — and no change to that condition can be validated until both halves are on
      // the record. Written from the same computed value the gate reads, on the same row and the
      // same day key, so the two can never disagree about what today's inputs were.
      //
      // Rides this persist rather than getting its own: it is a readiness-read-path value, and
      // `mergeDerivedPersists` collapses same-day entries into one statement — a second push here
      // would be a second pillar name for one number nobody computes separately.
      acwr,
    } })
  }

  // Persist our own sleep score + contributor breakdown (S6 — data-efficiency review §1.3).
  // Same compute-and-persist posture as the readiness block above; the Sleep detail's
  // contributor bars stop depending on the frozen Cloud JSONB. Separate gate/day key: it needs
  // only a scored session (not the A4 summary), and lastSleep.date is the actual wake day of the
  // scored night (latestSummary.date can lag it before the rollup runs). Writes only the sleep_*
  // columns — never the shared source/model_versions (same clobber hazard as the readiness
  // persist). COALESCE means a later recompute with richer inputs overwrites with the better value.
  // Best-effort: a persist failure must never fail the read.
  //
  // #3079: and only for TODAY's night. Before Oura delivers last night the newest night is
  // yesterday's, and every read rewrote yesterday's stored score. A finished day's night is scored
  // when it changes instead (`rescore-nights.ts`), never by a read of a later day.
  if (sleepScoreResult && lastSleep && lastSleep.date === todayIso) {
    derivedPersists.push({ day: lastSleep.date, pillar: 'sleep', patch: {
      sleepScore: sleepScoreResult.score,
      sleepContributors: ownSleepContributors,
      // #3079: which model scored it, so a change of model or of what makes the night is a readable
      // step in the history. Its own key in the shared map; the upsert merges it with `||`.
      modelVersions: { sleep: sleepScoreResult.modelVersion },
    } })
  }

  // The Activity score is NOT persisted here (#2435). Q-7 stored it on every read keyed on today,
  // so each day's stored score was its in-progress value at the last app open (moveHours 0, 7, 0 on
  // three consecutive days). Today's value is live-only; a day is stored once it has ended, by
  // `scoreFinishedActivityDay` and `storeFinishedActivityDay` above, with the same contributor breakdown Q-526 added.

  // Best-effort exactly as before: a persist failure must never fail the read, and each day's group
  // is independent of the others. The log names the pillars in the group rather than a single
  // pillar, because one merged statement that fails takes all of them with it and the line has to
  // say which.
  //
  // Sequential rather than `Promise.all`: measured on local Postgres at 2.38 ms for the old three
  // sequential upserts, 1.17 ms for `Promise.all`, and 0.66 ms for one merged statement. The entry
  // proposed `Promise.all` and it is a real 2x, but it spends three pool connections to get it on a
  // pool CLAUDE.md keeps deliberately small, and merging beats it by 1.79x on one. In the normal
  // case this loop runs once.
  //
  // The outer catch is what keeps the merge itself inside the best-effort contract:
  // `mergeDerivedPersists` REFUSES a key claimed by two pillars, and that refusal must be a lost
  // write and a loud log line, never a failed read.
  // #4548: a pillar built on a read that failed in this pass is not stored. Today's row is rebuilt by the
  // next read (a day with no row yet has none until a clean read, and is served from the live score
  // meanwhile); the other pillar's row is stored as it always was.
  const lostNames = reads.names() ?? []
  const withheld = derivedPersists.filter(p => (STORED_ROW_READS[p.pillar as keyof typeof STORED_ROW_READS] ?? []).some(n => lostNames.includes(n)))
  if (withheld.length > 0) {
    const causes = [...new Set(withheld.flatMap(p => STORED_ROW_READS[p.pillar as keyof typeof STORED_ROW_READS].filter(n => lostNames.includes(n))))]
    reportWithheldOnce(userId, todayIso, 'readiness-score', causes)
  }
  const storable = derivedPersists.filter(p => !withheld.includes(p))
  let readinessPersistedFor: string | null = null
  try {
    for (const group of mergeDerivedPersists(storable)) {
      try {
        await repo.upsertOuraDailyDerived(userId, group.day, group.patch)
        if (group.pillars.includes('readiness')) readinessPersistedFor = group.day
      } catch (err) {
        logError(`[readiness-score] derived persist failed for ${group.day} (${group.pillars.join('+')}) — read still served:`, err)
      }
    }
  } catch (err) {
    logError('[readiness-score] derived persist merge refused (read still served):', err)
  }

  // #3976: today's readiness was just rewritten with a different score, model stamp or contributors,
  // so an unanswered verdict for the day follows it (Preview words the question from the live
  // score). Runs only on such a change, which is rare: an unchanged re-persist does nothing here,
  // not even the verdict read. Awaited, so this response is served after the row has followed. An
  // answered or dismissed row is never touched, and a day with no row is left to the verdict's
  // first read. Never throws; a fault is logged and the read is served.
  if (readinessPersistedFor && readinessChanged) await refreshUnansweredReadinessVerdict(repo, userId, readinessPersistedFor)

  const availability: ScoreAvailability = scoreAvailability({
    sleep: sleepScore100 != null,
    // #2984: an input with a value tonight is available, whichever device's normal it is judged on.
    hrv: baselineHrv != null || night.inputs.hrvBalance != null,
    restingHeartRate: baselineRhr != null || night.inputs.restingHeartRate != null,
    temperature: temperatureDeviation != null || night.inputs.temperature != null,
    activity: ownActivityScore != null,
  })

  return {
    // `score` is what a reader shows and acts on, so it is the display score: null without a recovery
    // signal. The local `score` above stays a number because the early-deload gate and the band label
    // read it, and the gate is itself closed without a recovery baseline. The load component stays in
    // `components` below, so the breakdown still shows what did contribute.
    score: readinessDisplayScore, label: nightIsStale || compositeWithheld ? null : bandLabel,
    components: { sleep: sleepComponent, hrv: hrvScore, rhr: rhrScore, load: loadScore },
    hasSufficientData,
    earlyDeloadRecommended,
    earlyDeload,
    source,
    inputsAvailable: availability.available,
    inputsMissing:   availability.missing,
    scoreConfidence: availability.confidence,
    limited:         availability.limited,
    // Q-278. Readiness carries its contributors, so its reasons are real; sleep and activity have no
    // contributor breakdown of their own, so they can only report present/absent honestly — which is
    // still more than the surfaces had.
    availability: [
      // Keyed on the DISPLAY score: derived from the raw one it read `present` for a score of 5 built
      // from load alone, and the chip showed a dash with no reason (#2336).
      readinessAvailability(readinessDisplayScore, ownComposite, nightIsStale),
      metricAvailability('sleep', sleepScore100),
      metricAvailability('activity', ownActivityScore),
      // #2423. The two lowest-coverage pillars. Present/absent only, like sleep and activity: neither
      // has contributors, and inventing some so they could say `awaiting_baseline` would be a claim
      // nothing computes. Stress is present when today's high-stress minutes were derived (0 is a
      // real reading), or from the switch day Oura sent them; resilience when any recent day published a level.
      metricAvailability('daytimeStress', beforeSourceSwitch(todayIso, switchDay.day)
        ? derivedToday?.stressHighMinutes ?? null
        : sourceStressSec),
      metricAvailability('resilience', latestResilience?.resilienceLevel ?? null),
    ],
    ...(connectedSourcesSummary ? { connectedSources: connectedSourcesSummary } : {}),
    temperatureDeviation,
    temperatureDeviationSource,
    readinessDisplayScore,
    // Ours only: computeSleepScore(lastSleep). Oura's sleep score is never ours, so a night we
    // could not score shows no score rather than Oura's (scoring doc rule 5, #3000).
    sleepScore:              sleepScore100,
    sleepScoreDate:          sleepScore100 != null && lastSleep ? lastSleep.date : null,
    nightDate:               night.nightDate,
    sleepScoreCoverage:      sleepScoreResult?.coverage ?? null,
    activityScore:           activityBlend.final,
    activityBlend,
    readinessContributors:   null,
    readinessCompositeContributors: ownComposite?.contributors ?? null,
    // Ours only, never Oura's contributors (#3000). The activity components power the Activity
    // detail screen's contributor chart and "how to improve" guide.
    sleepContributors:       ownSleepContributors,
    activityContributors:    activityResult?.components ?? null,
    activityGoals:           activityResult ? { ...goals, moveHoursGoal: activityToday.signals.moveHoursGoal } : null,
    activitySignals:         activityResult
      ? {
          steps: activityToday.signals.steps, activeCalories: activityToday.signals.activeCalories,
          zoneMinutes: activityToday.signals.zoneMinutes, moveHours: activityToday.signals.moveHours,
          sessions7d, volume7dKg,
        }
      : null,
    activityTaperApplied:    activityResult?.taperApplied ?? false,
    hrCurrent,
    hrMin,
    hrAvg,
    hrMax,
    vo2Max:                  cloudVitals?.vo2Max                    ?? null,
    vascularAge:             cloudVitals?.vascularAge               ?? null,
    cloudVitalsDate:         cloudVitals?.date                      ?? null,
    vo2MaxDate:              cloudVitals?.vo2MaxDate                ?? null,
    vascularAgeDate:         cloudVitals?.vascularAgeDate           ?? null,
    // Derived-when-available (fresh, written by the body-battery read today), else the frozen
    // Cloud seconds ONLY when that row post-dates the re-key. Derived is minutes → convert;
    // response stays seconds (S5). 10c's derived-first coalesce is preserved; item 21 gates
    // only the Cloud fallback.
    stressHigh:              ringStressToday?.stressHighMinutes   != null ? ringStressToday.stressHighMinutes   * 60 : sourceStressSec,
    recoveryHigh:            ringStressToday?.recoveryHighMinutes != null ? ringStressToday.recoveryHighMinutes * 60 : sourceRecoverySec,
    recommendedBedtimeStart: cloudDailyLive ? ouraToday.recommendedBedtimeStart ?? null : null,
    recommendedBedtimeEnd:   cloudDailyLive ? ouraToday.recommendedBedtimeEnd   ?? null : null,
    isLowWearToday:          isLowWearDay(wear.get(todayIso)?.nonWearSec),
    baselineHrv,
    recentHrv,
    restingHr:                recentRhr != null ? Math.round(recentRhr) : (baselineRhr != null ? Math.round(baselineRhr) : null),
    restingHrBaseline:        baselineRhr != null ? Math.round(baselineRhr) : null,
    restingHrLastNight:       lastNightRhrRow != null ? Math.round(lastNightRhrRow.restingHeartRate!) : null,
    restingHrLastNightDate:   lastNightRhrRow?.date ?? null,
    illnessFlag:              illness?.flag                          ?? null,
    illnessScore:             illness?.score                         ?? null,
    illnessBiomarkers:        illness?.biomarkers                    ?? null,
    illnessSuppression:       illness?.readinessSuppression          ?? 0,
    illnessAdvisory:          illness ? withDoseContext(illnessAdvisory(illness.flag, illness.biomarkers), recentDoseList) : null,
    recentDoses:              recentDoseList,
    ownResilienceLevel:       latestResilience?.resilienceLevel ?? null,
    ownResilienceBand:        latestResilience?.resilienceLevel != null ? resilienceLevelToBand(latestResilience.resilienceLevel) : null,
    ownResilienceConfidence:  latestResilience?.resilienceConfidence ?? null,
    ownResilienceAsOf:        latestResilience?.day ?? null,
    ownResilienceUnavailable: resilienceUnavailable,
    ...reads.mark(),
  } satisfies ReadinessScoreResponse
}
