import { formatInTimeZone } from 'date-fns-tz'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import type { SleepSession } from '@trainingai/shared/types/body'
import { perDeviceNormal, deviceOf, rowsInNormalGroup } from '@trainingai/shared/health/per-device-normal'
import { isPartialNight } from '@trainingai/shared/health/partial-night'
import { chooseNightHrv, hrvNightInNormal } from '@trainingai/shared/health/night-hrv-method'
import { interp } from '@trainingai/shared/stats'

// Our own 0–100 Sleep Score. The weights are the ecore combiner weights recovered by
// open_health (`Th0rgal/open_health`, docs/algorithms/score-weights.md) by regressing an
// Oura Trends export against each night's contributor sub-scores — Sleep Score reproduced
// at R²=0.9987, so these are Oura's actual weights, not a guess. The per-contributor curves
// below approximate open_health's fitted sub-score functions (isotonic for the duration
// metrics, a U-curve for latency, a circadian peak for timing). This is our own computation
// from ring data — it is NOT Oura's proprietary scoring model, and BLE nights without a
// hypnogram legitimately lack the REM/Deep contributors, so the combiner renormalises over
// whichever contributors are actually available and never fabricates a missing one.

// Weights recalibrated 2026-07-27 (owner-directed, see docs/reviews/2026-07-27-night-2026-07-25-case-study.md).
// The night of 2026-07-25 was rated "Terrible" by the owner and scored 80: it was normal on every
// contributor the model had (duration/efficiency/stages/latency) and abnormal only in autonomic state
// (HRV −2.76σ, overnight HR +10bpm) and wake time (~2h early). Two contributors were added for exactly
// those axes — `hr` and `schedule` — and the sleep-architecture weights were trimmed to fund them
// without letting the total drift. Autonomic state (hrv + hr) is now 28 of 110 (25%) rather than 12 of
// 100 (12%). `totalSleep` remains the single largest term.
export const SLEEP_WEIGHTS = {
  totalSleep: 24,
  restfulness: 9,
  efficiency: 9,
  rem: 10,
  deep: 10,
  latency: 6,
  timing: 6,
  /** Bed/wake time vs the sleeper's own habitual schedule. */
  schedule: 8,
  hrv: 14,
  /** Overnight average HR vs the sleeper's own baseline. */
  hr: 14,
} as const

// Curves recalibrated 2026-07-22 (core-cards overhaul) so a *genuinely excellent* night can reach
// ~100 while a normal-good night still stays under 90 (the session-245 intent — a very-good-but-normal
// night must NOT approach the ceiling; only long+efficient+well-staged+HRV-strong nights do). Two
// concrete structural fixes over the 2026-07-09 curves: (1) the latency and timing sub-scores now
// peak at a true 100 (they were capped at 98/97, making an overall 100 impossible by construction);
// (2) overnight HRV is folded in as a contributor (`hrv`, opt-in via a baseline — the biggest recovery
// signal the score previously ignored). Duration/efficiency top-ends were lifted modestly so an
// excellent night reaches the high 90s, but the low-mid of each curve was kept compressed so a normal
// night lands in the 80s. Contributor *shapes* (isotonic durations, latency U-curve, circadian timing)
// are unchanged. See docs/superpowers/plans/2026-07-22-core-score-cards-and-activity-overhaul.md (W-C).
// Total sleep duration (hours) → sub-score. 100 at ~9h; 8h is excellent (~92); 7.6h normal-good (~86).
const TOTAL_SLEEP = [[0, 0], [3, 8], [4, 18], [5, 30], [6, 46], [6.5, 54], [7, 62], [7.5, 70], [8, 77], [8.5, 84], [9, 92], [9.5, 97], [10, 100]] as const
// Sleep efficiency (%) → sub-score. 90% good (~82); 96%+ near-perfect.
const EFFICIENCY = [[60, 5], [70, 20], [80, 38], [85, 50], [88, 60], [90, 68], [92, 76], [94, 85], [96, 93], [98, 100]] as const
// REM / Deep duration (hours) → sub-score. 100 at realistic excellent stage hours (~1.8h REM, ~1.7h deep).
const REM = [[0, 0], [0.4, 15], [0.8, 35], [1.1, 50], [1.4, 62], [1.7, 72], [2.0, 82], [2.3, 91], [2.6, 97], [3.0, 100]] as const
const DEEP = [[0, 0], [0.3, 15], [0.5, 32], [0.7, 50], [0.9, 64], [1.1, 77], [1.3, 86], [1.5, 93], [1.8, 98], [2.0, 100]] as const
// Sleep-onset latency (minutes) → sub-score. Non-monotone U-curve peaking at a TRUE 100 (~12 min):
// both instant sleep (a sign of sleep debt) and a long time to fall asleep are penalised.
const LATENCY = [[0, 50], [5, 72], [10, 85], [14, 90], [20, 78], [28, 62], [40, 42], [55, 25], [80, 8], [100, 4]] as const
// Sleep-timing: circular distance (hours) of the sleep midpoint from ~03:00 → sub-score. Peaks at a
// TRUE 100 at a 03:00 midpoint (open_health's circadian finding, corr +0.91 with that ideal).
const TIMING = [[0, 95], [0.5, 88], [1.0, 78], [1.5, 66], [2.5, 45], [3.5, 28], [5, 10]] as const
// Overnight HRV (rMSSD ms) as a ratio to the personal baseline → sub-score. At/above your own norm
// scores high (100 at ≥1.1×); a depressed night scores low. Opt-in: only added when a baseline is
// supplied (see `opts.hrvBaselineMs`), so nights/callers without a baseline renormalise as before.
const HRV_RATIO = [[0.6, 8], [0.75, 25], [0.85, 42], [0.95, 60], [1.0, 70], [1.1, 84], [1.2, 93], [1.35, 100]] as const
// Overnight average HR as a ratio to the personal baseline → sub-score. LOWER is better (the mirror of
// HRV_RATIO): a night spent at or below your own norm scores 100, an elevated night falls away fast.
// This is the axis the 2026-07-25 night failed on (+10bpm against a 65.8bpm baseline) and that nothing
// scored before. Opt-in via `opts.hrBaselineBpm`, same as `hrv`.
const HR_RATIO = [[0.85, 100], [0.90, 92], [0.95, 82], [1.0, 70], [1.04, 55], [1.08, 40], [1.15, 20], [1.30, 4]] as const
// Schedule deviation (hours) from the sleeper's habitual bed/wake times → sub-score.
//
// Two deliberate choices, both visible in the 2026-07-25 night:
//  - the WORSE of the two endpoints drives it, not their mean. Going to bed on time and waking two
//    hours early is a disrupted night; averaging that against a perfect bedtime hides exactly the
//    thing being measured.
//  - it is DIRECTIONAL. Only a *late* bedtime and an *early* wake are penalised — those curtail or
//    fragment the night. Going to bed early or sleeping in is not a defect (it is usually recovery
//    behaviour), and whatever it costs is already priced by `totalSleep` and `timing`. Scoring it
//    symmetrically marked 2026-07-27 down from 94 to 89 for the crime of an early night after a bad
//    one, which is the opposite of the intended signal.
const SCHEDULE_DEV = [[0, 100], [0.4, 92], [0.8, 82], [1.2, 70], [1.8, 55], [2.5, 40], [4, 15]] as const
// `restlessPeriods` is deliberately NOT scored (audit finding Q-3). The column holds two
// incommensurable quantities: Cloud-era nights carry Oura's own restlessness measure (138–330 in
// this history) and BLE nights carry `model.awakenings` (0–5). One curve cannot serve both, and the
// one that existed — topping out at 50 — served neither: measured over the full production history,
// EVERY Cloud night clamped to the maximum 32-point penalty while BLE nights drew 0–2.5. That made
// restfulness read 48.6 on Cloud nights against 86.3 on BLE ones, a 37.7-point gap that was purely
// units, and it depressed every pre-cutover score by ~2.6 points.
//
// There is no honest conversion — a count of movement periods and a count of wake events are
// different quantities, not the same one in different units. So the term is dropped rather than
// guessed at. `efficiency` and the awake fraction below did not change units across the cutover and
// already carry the restfulness signal; the BLE term was contributing ≤2.5 points, so nothing
// measurable is lost. Re-introducing an awakenings-calibrated penalty is a tuning decision — see the
// backlog, and the Admin → Day Review calibration card is the tool for it.
//
// Awake fraction of the sleep window → penalty subtracted from the restfulness base.
const AWAKE_PENALTY = [[0, 0], [0.05, 4], [0.1, 10], [0.2, 22], [0.35, 38]] as const

// #3075 stage 4: the restlessness term comes back, in a unit we own. `restlessPeriods` stays unread
// (the note above still holds for it). The night's restlessness is now the share of the measured
// sleep window spent moving, from any source's per-epoch movement series
// (`restlessnessFromMovement`, `health/sleep-recording.ts`), so a 30-second Oura epoch and a
// one-minute epoch from another device land on the same scale, and a long night is not more
// restless than a short one for being long. A night without a usable series has no penalty, which
// is the behaviour before this stage. Like the awake fraction, the share is subtracted from the
// restfulness base, never a term of its own, so the weights do not move.
//
// The anchors are a first calibration, set to leave ordinary movement alone: nothing up to a fifth
// of the window, then a gentle rise to 18 points at 60%, below the awake penalty's top because a
// movement epoch is a weaker sign of broken sleep than an awake one. Retuning them is a `tuning:` call.
const RESTLESS_PENALTY = [[0, 0], [0.2, 0], [0.3, 3], [0.4, 8], [0.6, 18]] as const

/** #3075 stage 4: the night's share of its measured sleep window spent moving, or null without a usable series. */
export function restlessFractionOf(s: { restlessMin?: number | null; movementMeasuredMin?: number | null }): number | null {
  return s.restlessMin != null && s.movementMeasuredMin != null && s.movementMeasuredMin > 0
    ? s.restlessMin / s.movementMeasuredMin
    : null
}

// Awake-time fragmentation cap (2026-08-06, owner-directed — a night with repeated work-call
// wake-ups scored 89 "High" despite fragmented sleep, because normal duration/HRV/HR/timing
// diluted the small efficiency/restfulness hit). This is a STANDALONE cap applied after the
// weighted blend below, not another weighted contributor — see the "distinct, clearly-separable
// step" note on `computeSleepScore`. It never raises the score, only ever lowers it, and only
// once a mature personal baseline exists to compare against (a fresh dataset or a post-re-key
// history gap does nothing here, same as the hrv/hr/schedule contributors).
//
// `restlessPeriods` (the ring's wake-event count) was tried first and rejected as the driving
// signal: on the calibration month, the disrupted night and the single BEST-rated night of the
// month both carried the SAME restlessPeriods value (4) — it's noise in this range for this
// ring, not a separator. Awake-time FRACTION is: the disrupted night's 0.184 was the 2nd-highest
// of 29 nights against a personal mean of 0.079 (sd 0.043), a genuine ~2.4sd outlier. Keyed on
// standard deviations from the sleeper's own trailing mean so it self-calibrates per person
// rather than assuming a fixed fraction is universally abnormal.
const AWAKE_FRAGMENTATION_CAP = [[0, 100], [1, 100], [1.5, 88], [2, 72], [2.5, 52], [3, 32], [4, 15]] as const

// Final calibration — maps the weighted blend onto the usable 0–100 range (2026-08-17, owner-directed).
//
// The contributor curves decide the RANKING of nights; this decides the RANGE. They are separate
// problems and the curves alone cannot fix the range, for a structural reason: the blend averages
// ten contributors, so its spread shrinks by roughly 1/sqrt(10) against theirs. Measured over the
// owner's 65 main sleeps, the pre-calibration blend put its **interquartile range inside 6 points**
// (86–92 on the old curves, 74–81 after recalibrating them) — half of all nights landing in a band
// six points wide, which is why every night read "high" and nothing discriminated. Re-shaping the
// contributor curves moved the mean down and left the spread almost unchanged (sd 15.9 -> 14.9);
// only a transform on the blend itself widens it.
//
// Anchored on the owner's own measured blend percentiles (p2/p10/p25/p50/p75/p90/p98), mapped onto
// 33/48/58/70/82/91/97. Result over the same 65 nights: mean 69.5, sd 16.7, range 33–99, with
// 7 nights >= 90 and 9 below 50 — a night in every band instead of 51 of 67 above 85.
//
// TWO PROPERTIES TO KNOW BEFORE TOUCHING THIS:
//  - It is fitted to ONE sleeper's distribution. Another user inherits this person's percentiles,
//    which is wrong for them in proportion to how differently they sleep. A per-user rolling
//    calibration is the real fix; this is the owner-only step toward it (canonical runtime is the
//    owner's device). Refit, don't nudge, if the owner's sleep pattern genuinely shifts.
//  - It AMPLIFIES noise in the steep middle: around the median, ~4 points of blend become ~12 points
//    of displayed score. That is the deliberate cost of range — two similar nights now read
//    differently. If that reads as jitter rather than signal, flatten the 74–85 segment first.
// The 93 anchor keeps a genuinely perfect night able to reach a true 100 (the session-245 intent,
// guarded by tests). The owner's best real night blends to 91, so 100 stays reserved rather than
// reachable by a merely-excellent one.
const SCORE_CALIBRATION_V1 = [[0, 0], [20, 18], [34.6, 33], [50, 41], [65.4, 48], [74, 58], [78, 70], [81, 82], [85.6, 91], [88.7, 97], [91, 99], [93, 100]] as const

// TN-5 / #2237 (owner sign-off 2026-08-24): the same endpoints, with the gain made even above 65.4.
//
// V1's slope swung 8-fold: a one-point gain in the blend showed as 4 displayed points at blend 79 and
// 0.5 at blend 92, and six of twelve nights in August landed on the steep 3x/4x segments. This curve
// keeps 0, the [93, 100] ceiling anchor and everything up to 65.4, and spreads the rest at about 1.9
// points per blend point (every segment within 1.02x of the others, the pass test asks for 1.2x).
//
// What it is NOT: a fix for the volatility that prompted it. The curve must climb 0 to 100 across the
// blend's range, so flattening one segment steepens another; measured night-to-night |delta| went
// 13.53 -> 13.75. The owner's sleep really does vary that much (the raw blend moves ~9 points a night).
// Measured on the 41 nights then stored: displayed mean 87.0 -> 85.5, and LOW_SLEEP_SCORE (42) fires
// on 2 of 41 either way.
//
// History policy (owner, 2026-08-24): stored days keep the numbers the owner saw. So the curve is
// chosen by the night's WAKE date (`SLEEP_SCORE_V2_FROM`), not swapped, and every path that recomputes
// an old night (the weekly digest, the day audit, a backfill) still scores it on V1.
const SCORE_CALIBRATION_V2 = [[0, 0], [20, 18], [34.6, 33], [50, 41], [65.4, 48], [74, 64.2], [78, 71.7], [81, 77.4], [85.6, 86.0], [88.7, 91.9], [91, 96.2], [93, 100]] as const

/**
 * The first wake date scored on `SCORE_CALIBRATION_V2`, or null while the curve is not live: every
 * night then scores on V1 and nothing moves. Release prep sets it to the first wake date of the
 * release that carries the curve (the night after the release deploys), so no night scored live on
 * V1 is re-scored on V2 when it is recomputed. Same pattern as `SERVED_READINESS_STORED_FROM`.
 *
 * Set it only after the deploy is confirmed, with a margin, and in its own release (#2237: don't
 * batch it with any other sleep change). If it is set before the deploy and the deploy slips, nights
 * stored on V1 flip to V2 at their next recompute.
 *
 * Tests must hold whether it is null or a date: the ones that date nights relative to today pin the
 * scorer to V1 with a partial mock of this module, and the pin test only asserts "null or an ISO date".
 */
export const SLEEP_SCORE_V2_FROM: string | null = null

/** Which calibration scores the night that woke on `date` (`YYYY-MM-DD`), and its version stamp. */
export function sleepScoreCalibrationFor(date: string, v2From: string | null = SLEEP_SCORE_V2_FROM): {
  calibration: typeof SCORE_CALIBRATION_V1 | typeof SCORE_CALIBRATION_V2
  modelVersion: string
} {
  const v1 = { calibration: SCORE_CALIBRATION_V1, modelVersion: SLEEP_SCORE_MODEL_VERSIONS.v1 }
  if (v2From == null) return v1
  // Compared as ISO text, so a "YYYY/MM/DD" key is normalised first ('/' sorts above '-', which would
  // put every slash date on V2). A night with no date is a new one.
  const iso = (date ?? '').replace(/\//g, '-')
  return !iso || iso >= v2From
    ? { calibration: SCORE_CALIBRATION_V2, modelVersion: SLEEP_SCORE_MODEL_VERSIONS.v2 }
    : v1
}

const clamp100 = (n: number) => Math.max(0, Math.min(100, n))

/** Local hour the `timing` contributor treats as the ideal sleep midpoint. */
const IDEAL_MIDPOINT_HOUR = 3
/** Restfulness base when there's no efficiency reading to base it on. */
const RESTFULNESS_FALLBACK_BASE = 72

/**
 * Minimum prior nights with an overnight-HRV reading before a personal HRV baseline is trusted
 * enough to add the `hrv` contributor. Callers that build the baseline themselves (the
 * readiness-score route, the admin day audit) share this so they can't drift apart.
 */
export const SLEEP_HRV_BASELINE_MIN_NIGHTS = 7

/** Minimum prior nights with an overnight-HR reading before the `hr` contributor is added. */
export const SLEEP_HR_BASELINE_MIN_NIGHTS = 7
/** Minimum prior nights before habitual bed/wake times are trusted enough to add `schedule`. */
export const SLEEP_SCHEDULE_MIN_NIGHTS = 7

/**
 * How many recent nights the autonomic baselines (`hrv`, `hr`) are computed over — Q-72.
 *
 * These were an **expanding all-time mean**, which is why `hrv` and `hr` sat pinned at 100 on
 * almost every night and diluted the six contributors that do discriminate. Measured over the
 * owner's real history: overnight HRV rose from ~24.8 ms (first ten nights) to ~62.7 ms (last
 * ten) and average HR fell from 74.0 to 60.2 bpm. That is a genuine multi-month improvement — and
 * against an all-time mean of 47.2 ms every recent night scored 1.3–1.8× "better than baseline",
 * far past the curve's 1.1 ceiling. 40 of 44 nights hit exactly 100 on `hrv`, 36 of 44 on `hr`.
 *
 * So the curves were never the problem: they discriminate fine against a baseline that tracks
 * the sleeper. An all-time mean structurally cannot, and the harder someone improves the more
 * completely it pins. A trailing window is also what the comparable products use (Oura's HRV
 * balance, Whoop's and Garmin's baselines) — none of them average your whole history.
 *
 * Median rather than mean: one travel or illness night should move the norm a little, not reset
 * it. Measured over the same history, a 14-night median takes `hrv` spread from sd 5.2 to 12.9
 * and pinning from 40/44 to 25/44.
 */
export const SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS = 14
/**
 * Minimum prior nights with an awake-time reading before the fragmentation cap's personal
 * mean/sd baseline is trusted. Deliberately higher than the other baselines (7) — a hard CAP
 * misfiring off a noisy few-night sd estimate is a bigger risk than a smoothly-blended weighted
 * contributor being slightly off.
 */
export const SLEEP_AWAKE_FRACTION_BASELINE_MIN_NIGHTS = 14
/**
 * Shortest session that counts as a night for baseline purposes. Naps and the sub-hour "rest"
 * fragments the ring emits carry real HRV/HR readings taken in a completely different state, so
 * folding them into a *sleep* baseline drags it toward daytime values. Baselines are built from
 * main sleeps only.
 */
export const MAIN_SLEEP_MIN_HOURS = 4

/**
 * Stamped on every persisted Sleep Score as `oura_daily_derived.model_versions.sleep` (#3079), the
 * way readiness stamps `READINESS_MODEL_VERSION`. Sleep shipped without one, so the 17 Oct move of
 * the night's source to the Oura API and the 19 Oct night composition (#3061) are unmarked steps in
 * its history: a row with no `sleep` key was scored before this stamp existed. Change it whenever a
 * weight, curve, baseline rule or the choice of which periods make the night changes.
 * 2026-10-26 (#3001): each baseline is learned from the device that measured the night, so an Oura
 * night re-scored per device no longer carries the stamp of its pooled score.
 * 2026-11-03 (#3075 stage 3): on an Oura Cloud night with a usable hypnogram the `timing` and `schedule`
 * terms and the habitual bed and wake hours read when sleep began and ended, not the bed window.
 * 2026-11-04 (#3075 stages 4 and 5): restfulness takes a restlessness penalty from the source's
 * movement series; a night its source recorded incompletely is partial and has no score; and each
 * normal is learned from one (device, algorithm version), not one device.
 */
export const SLEEP_SCORE_MODEL_VERSION = 'v1:per-device-baselines:own-sleep-onset-wake:restlessness-recording-flags:2026-11-04'

/**
 * The stamp for each calibration (#2237): `v1` is the stamp above, `v2` the even-gain curve on the
 * same night definition. `sleepScoreCalibrationFor` picks by wake date, so the stamp always names
 * the curve that produced the stored score. Both normals-learning rules apply to both curves, so
 * `v2` carries the per-device mark too (#3387); no V2 row exists while `SLEEP_SCORE_V2_FROM` is null.
 */
export const SLEEP_SCORE_MODEL_VERSIONS = {
  v1: SLEEP_SCORE_MODEL_VERSION,
  v2: 'v2:even-gain:per-device-baselines:own-sleep-onset-wake:restlessness-recording-flags:2026-11-04',
} as const

/**
 * The Sleep Score model in serialisable form — every weight, curve anchor and constant the score
 * is built from. Exported so tooling (the admin day-review audit) can present a score alongside
 * the exact model that produced it without copying any of it. Read-only mirror of the constants
 * above; there is still exactly one definition of each.
 */
export const SLEEP_MODEL = {
  weights: SLEEP_WEIGHTS,
  idealMidpointHour: IDEAL_MIDPOINT_HOUR,
  restfulnessFallbackBase: RESTFULNESS_FALLBACK_BASE,
  hrvBaselineMinNights: SLEEP_HRV_BASELINE_MIN_NIGHTS,
  autonomicBaselineWindowNights: SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS,
  curves: {
    totalSleepHours: TOTAL_SLEEP,
    efficiencyPct: EFFICIENCY,
    remHours: REM,
    deepHours: DEEP,
    latencyMinutes: LATENCY,
    timingMidpointDistanceHours: TIMING,
    hrvRatioToBaseline: HRV_RATIO,
    hrRatioToBaseline: HR_RATIO,
    scheduleWorstEndpointDeviationHours: SCHEDULE_DEV,
    awakeFractionPenalty: AWAKE_PENALTY,
    restlessFractionPenalty: RESTLESS_PENALTY,
    awakeFractionFragmentationCapByPersonalSd: AWAKE_FRAGMENTATION_CAP,
    /** The curve scoring new nights now (#2237): V1 until `scoreCalibrationFrom` is set, V2 from that
     *  wake date on. `sleepScoreCalibrationFor(date)` picks. */
    scoreCalibration: SLEEP_SCORE_V2_FROM == null ? SCORE_CALIBRATION_V1 : SCORE_CALIBRATION_V2,
    scoreCalibrationFrom: SLEEP_SCORE_V2_FROM,
    scoreCalibrationBefore: SCORE_CALIBRATION_V1,
    scoreCalibrationV2: SCORE_CALIBRATION_V2,
  },
  hrBaselineMinNights: SLEEP_HR_BASELINE_MIN_NIGHTS,
  scheduleMinNights: SLEEP_SCHEDULE_MIN_NIGHTS,
  mainSleepMinHours: MAIN_SLEEP_MIN_HOURS,
  awakeFractionBaselineMinNights: SLEEP_AWAKE_FRACTION_BASELINE_MIN_NIGHTS,
} as const

/**
 * Score a whole history at once, each night against baselines built from the nights that PRECEDE it
 * (never itself, never the future). Returned newest-first, which is how the trend and digest callers
 * consume it. Exists so those callers don't each re-derive "which nights count as prior" — that
 * question has exactly one answer and it lives here.
 */
export function computeSleepScoreSeries(
  sessions: SleepSession[],
  tz: string = DEFAULT_TZ,
): { session: SleepSession; result: SleepScoreResult | null }[] {
  const oldestFirst = [...sessions].sort((a, b) => a.sleepEnd.getTime() - b.sleepEnd.getTime())
  const out = oldestFirst.map((session, i) => ({
    session,
    result: computeSleepScore(session, tz, sleepScoreBaselines(oldestFirst.slice(0, i), tz, session)),
  }))
  return out.reverse()
}

/** Local hour-of-day (0–24, fractional) of a single instant, in the user's timezone. */
function midpointHourOf(at: Date, tz: string): number {
  const [h, m] = formatInTimeZone(at, tz, 'HH:mm').split(':').map(Number)
  return h + m / 60
}

/**
 * #3075 stage 3. The night's bed and wake instants as the timing and schedule terms read them: when
 * sleep began and ended where Oura's hypnogram says so, else the bed window.
 */
const bedAt = (s: { sleepStart: Date; onsetAt?: Date | null }) => s.onsetAt ?? s.sleepStart
const wakeAt = (s: { sleepEnd: Date; finalWakeAt?: Date | null }) => s.finalWakeAt ?? s.sleepEnd

/** Local hour-of-day (0–24, fractional) of the sleep midpoint, in the user's timezone. */
function midpointHour(start: Date, end: Date, tz: string): number {
  return midpointHourOf(new Date((start.getTime() + end.getTime()) / 2), tz)
}

/**
 * OR-204 / Q-72 (owner, 2026-08-23): *"If its missing data it shouldnt [score] differently [without
 * saying so]. Depending on how much is missing."* How complete a night's score is, by model weight.
 *
 * `ratio` is present weight / total weight (110). `level` has three bands and no more, per the owner:
 * `full` when nothing is missing; `partial` for a light note; `low` once the missing weight reaches
 * the `hr` + `hrv` share (28 of 110, a quarter of the model). It changes how the score is PRESENTED,
 * never how it is computed.
 */
export interface SleepScoreCoverage {
  ratio: number
  missing: string[]
  level: 'full' | 'partial' | 'low'
}

const SLEEP_WEIGHT_TOTAL = Object.values(SLEEP_WEIGHTS).reduce((a, b) => a + b, 0)
/** The missing weight at which a night is flagged clearly rather than lightly: `hr` + `hrv`. */
export const SLEEP_COVERAGE_LOW_MISSING_WEIGHT = SLEEP_WEIGHTS.hr + SLEEP_WEIGHTS.hrv

export function sleepScoreCoverage(components: Record<string, number>): SleepScoreCoverage {
  const keys = Object.keys(SLEEP_WEIGHTS) as (keyof typeof SLEEP_WEIGHTS)[]
  const missing = keys.filter(k => components[k] == null)
  const missingWeight = missing.reduce((sum, k) => sum + SLEEP_WEIGHTS[k], 0)
  return {
    ratio: Math.round(((SLEEP_WEIGHT_TOTAL - missingWeight) / SLEEP_WEIGHT_TOTAL) * 100) / 100,
    missing,
    level: missing.length === 0 ? 'full' : missingWeight >= SLEEP_COVERAGE_LOW_MISSING_WEIGHT ? 'low' : 'partial',
  }
}

export interface SleepScoreResult {
  score: number
  /** Which calibration scored it (`SLEEP_SCORE_MODEL_VERSIONS`), by the night's wake date (#2237). */
  modelVersion: string
  /** OR-204: how complete the model's inputs were for this night. */
  coverage: SleepScoreCoverage
  /** Each available contributor's 0–100 sub-score (missing contributors are absent). */
  components: Record<string, number>
  /**
   * The weighted-blend score BEFORE the awake-time fragmentation cap, if any. Equal to `score`
   * whenever the cap didn't fire — which is most nights; it's a floor, not a rescale.
   */
  preCapScore: number
  /**
   * Set only when the fragmentation cap actually lowered the score below the weighted blend.
   * Null on every night where it didn't apply (no mature baseline, or the night wasn't a personal
   * outlier) — including every night before this feature shipped.
   */
  fragmentationCap: {
    awakeFraction: number
    baselineMean: number
    baselineSd: number
    /** Standard deviations above the sleeper's own trailing mean. */
    z: number
    cap: number
  } | null
}

export interface SleepScoreOptions {
  /** Overrides `SLEEP_SCORE_V2_FROM` (tests only): the first wake date scored on the V2 curve. */
  v2From?: string | null
  /**
   * The user's personal overnight-HRV baseline (rMSSD ms) — the median of the prior nights'
   * `priorNightHrv` over the trailing `SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS`. When supplied (and
   * this night has a figure), an `hrv` contributor is added
   * scoring the night's HRV against this baseline. Omit it and the score renormalises over the other
   * contributors exactly as before (BLE nights and callers without history are unaffected).
   */
  hrvBaselineMs?: number | null
  /** Personal overnight average-HR baseline (bpm). Adds the `hr` contributor when supplied. */
  hrBaselineBpm?: number | null
  /** Habitual bedtime as a local hour (0–24, fractional). Adds `schedule` with `habitualWakeHour`. */
  habitualBedHour?: number | null
  /** Habitual wake time as a local hour (0–24, fractional). Adds `schedule` with `habitualBedHour`. */
  habitualWakeHour?: number | null
  /**
   * Personal trailing mean/sd of awake-time fraction (awake ÷ (asleep+awake)) — see
   * `sleepScoreBaselines`. Both must be supplied, with `awakeFractionBaselineSd > 0`, for the
   * fragmentation cap to be evaluated at all.
   */
  awakeFractionBaselineMean?: number | null
  awakeFractionBaselineSd?: number | null
}

/** The personal baselines the opt-in contributors and the fragmentation cap need. Any may be null
 * (not enough history). */
export interface SleepScoreBaselines {
  hrvBaselineMs: number | null
  hrBaselineBpm: number | null
  habitualBedHour: number | null
  habitualWakeHour: number | null
  awakeFractionBaselineMean: number | null
  awakeFractionBaselineSd: number | null
  /** #5246: the nights each normal was worked out from (too few for a null one). No score reads them. */
  hrvBaselineNights: number
  /** #3374: how many of `hrvBaselineNights` carry the source's average rather than our figure. */
  hrvBaselineAverageNights: number
  hrBaselineNights: number
  awakeFractionBaselineNights: number
}

/**
 * #3374: the HRV figure the Sleep Score reads for a night, ours where the night has it, else the
 * source's average, chosen by the one rule readiness' HRV uses (`chooseNightHrv`), with the method
 * that says which it was.
 */
export function sleepNightHrv(s: { overnightHrvMs?: number | null; averageHrvMs?: number | null }) {
  return chooseNightHrv(s.overnightHrvMs, s.averageHrvMs)
}

/**
 * #3374: the same sessions without our overnight figure, so they score on the source's average as
 * before. For what a person trains by that takes the Sleep Score as an input (readiness, Body
 * Battery's fallback anchor, the plan's sleep trend): moving those was not part of the change.
 */
export function onSourceAverageHrv<T extends { overnightHrvMs?: number | null }>(sessions: readonly T[]): T[] {
  return sessions.map(s => (s.overnightHrvMs == null ? s : { ...s, overnightHrvMs: null }))
}

/**
 * #3374: a prior night's figure for judging `scored`. A night without our figure is judged against
 * source averages only, which every night has: the two are read by different rules, and a night that an
 * older server wrote (a rollback) must not be measured against a normal built from ours.
 */
export function priorNightHrv(
  prior: { overnightHrvMs?: number | null; averageHrvMs?: number | null },
  scored?: { overnightHrvMs?: number | null },
) {
  return scored && scored.overnightHrvMs == null ? chooseNightHrv(null, prior.averageHrvMs) : sleepNightHrv(prior)
}

/** Minimal shape `sleepScoreBaselines` needs from a prior session. */
export interface BaselineSessionInput {
  sleepStart: Date
  sleepEnd: Date
  /** #3075 stage 3: when sleep really began and ended, where the night has a usable hypnogram. */
  onsetAt?: Date | null
  finalWakeAt?: Date | null
  durationHours?: number | null
  averageHrvMs?: number | null
  /** #3374: our overnight HRV; see `sleepNightHrv`. */
  overnightHrvMs?: number | null
  avgHeartRate?: number | null
  awakHours?: number | null
  /** #3001: the device behind each reading, so a normal is learned from one device's nights. */
  durationSource?: string | null
  hrvSource?: string | null
  avgHeartRateSource?: string | null
  /** #3075 stage 5: the source's algorithm version for the night; a normal is learned per (device, version). */
  sourceAlgorithmVersion?: string | null
  /** #2265: set when the owner marked the night partial; see `partial-night.ts`. */
  partialNightAt?: Date | string | null
  /** #3075 stage 5: set when the source said its recording of the night is incomplete; partial likewise. */
  recordingIncomplete?: boolean | null
}

/** The night being scored, as far as `sleepScoreBaselines` needs it: which devices measured it, under which algorithm. */
export type ScoredNightDevices = Pick<BaselineSessionInput, 'durationSource' | 'hrvSource' | 'avgHeartRateSource' | 'sourceAlgorithmVersion' | 'overnightHrvMs'>

/** Mean of a set of clock hours, taken on the circle so 23:50 and 00:10 average to midnight. */
function circularMeanHour(hours: number[]): number {
  const t = (2 * Math.PI) / 24
  const x = hours.reduce((s, h) => s + Math.cos(h * t), 0)
  const y = hours.reduce((s, h) => s + Math.sin(h * t), 0)
  if (x === 0 && y === 0) return 0
  return ((Math.atan2(y, x) / t) + 24) % 24
}

/**
 * Derive every personal baseline the Sleep Score's opt-in contributors need, from the sleeper's own
 * prior nights. **One derivation, one place** — every `computeSleepScore` caller goes through this, so
 * the Health screen, the weekly digest, the sleep trend, the body-battery anchor and the score audit
 * cannot produce different scores for the same night (they did: four of six callers passed no baseline
 * at all, which is worth ~3 points on a typical night and more on an outlier one).
 *
 * `priorSessions` must EXCLUDE the night being scored. Naps and rest fragments are filtered out —
 * they carry HRV/HR readings taken awake, and folding them into a sleep baseline drags it off.
 */
export function sleepScoreBaselines(
  priorSessions: BaselineSessionInput[],
  tz: string = DEFAULT_TZ,
  scored?: ScoredNightDevices,
): SleepScoreBaselines {
  // #2265: a night the owner marked partial is a night by their word, however short the ring saw it,
  // so it joins the autonomic normals (HRV and heart rate are real measurements). It never joins the
  // schedule or awake-fraction normals below, whose inputs are the hours and clock times it lacks.
  const allNights = priorSessions.filter(s => isPartialNight(s) || (s.durationHours ?? 0) >= MAIN_SLEEP_MIN_HOURS)
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

  // #3001: each normal is learned from the device that measured the night being scored (the same
  // rule as readiness, #2991), never pooled with another device's nights. Ring and Oura read HRV and
  // heart rate by different definitions, so an Oura night judged against a ring-built normal moves
  // the score for a reason that is not the sleep. While the device has fewer nights than the gate
  // the normal is null and the contributor is left out, as it is for any night without a baseline.
  // The scored night names its device; with no night given, the newest prior night does.
  const newestNight = allNights.length
    ? allNights.reduce((a, b) => (b.sleepEnd.getTime() >= a.sleepEnd.getTime() ? b : a))
    : null
  const nightDevice = scored ? deviceOf(scored.durationSource) : newestNight ? deviceOf(newestNight.durationSource) : null
  // #3075 stage 5: and the source's algorithm version for that night, so a source that changed its
  // algorithm starts these normals again (`per-device-normal.ts`). Absent: the newest it has sent.
  const nightVersion = scored ? scored.sourceAlgorithmVersion ?? null : newestNight?.sourceAlgorithmVersion ?? null
  // Schedule and awake-fraction baselines are the nights of the device that measured the window.
  const nights = (nightDevice == null
    ? allNights
    : rowsInNormalGroup(allNights, s => s.durationSource, s => s.sourceAlgorithmVersion, { source: nightDevice, algorithmVersion: nightVersion }))
    .filter(s => !isPartialNight(s))

  // Trailing window, newest last — see SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS for why these two
  // are not an all-time mean. The min-nights gates still count the windowed sample. The order is the
  // caller's (oldest first, as `nightSessions` returns), so the readings are keyed by position.
  const autonomic = (
    pick: (s: BaselineSessionInput) => number | null | undefined,
    sourceOf: (s: BaselineSessionInput) => string | null | undefined,
    given: string | null | undefined,
    minNights: number,
  ) => perDeviceNormal(
    allNights.map((s, i) => ({
      date: String(i).padStart(6, '0'), value: (pick(s) ?? 0) > 0 ? pick(s) : null, source: sourceOf(s), algorithmVersion: s.sourceAlgorithmVersion,
    })),
    {
      minNights, aggregate: 'median', window: SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS,
      device: scored ? deviceOf(given) : undefined, algorithmVersion: scored ? scored.sourceAlgorithmVersion : undefined,
    },
  )
  /** The HRV figure a prior night brings to the normal, by the one pick the normal and its counts share. */
  const priorPick = (s: BaselineSessionInput) => {
    const h = priorNightHrv(s, scored)
    return h && hrvNightInNormal(h.method) ? h : null
  }
  const hrv = autonomic(s => priorPick(s)?.hrvMs, s => s.hrvSource, scored?.hrvSource, SLEEP_HRV_BASELINE_MIN_NIGHTS)
  // #3374: how many of those nights are on the source's average. The same nights in the same groups and
  // window, each read as 1 (ours) or 2 (average), so the mean above 1 is the average's share.
  const hrvMethods = perDeviceNormal(
    allNights.map((s, i) => {
      const h = priorPick(s)
      return {
        date: String(i).padStart(6, '0'), value: h ? (h.method === 'source_average' ? 2 : 1) : null,
        source: s.hrvSource, algorithmVersion: s.sourceAlgorithmVersion,
      }
    }),
    {
      minNights: 1, aggregate: 'mean', window: SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS,
      device: scored ? deviceOf(scored.hrvSource) : undefined, algorithmVersion: scored ? scored.sourceAlgorithmVersion : undefined,
    },
  )
  const hr = autonomic(s => s.avgHeartRate, s => s.avgHeartRateSource, scored?.avgHeartRateSource, SLEEP_HR_BASELINE_MIN_NIGHTS)
  const localHour = (d: Date) => {
    const [h, m] = formatInTimeZone(d, tz, 'HH:mm').split(':').map(Number)
    return h + m / 60
  }

  const awakeFractions = nights
    .filter(s => s.awakHours != null && s.awakHours >= 0 && (s.durationHours ?? 0) > 0)
    .map(s => s.awakHours! / (s.durationHours! + s.awakHours!))
  const awakeFractionBaselineMean = awakeFractions.length >= SLEEP_AWAKE_FRACTION_BASELINE_MIN_NIGHTS
    ? mean(awakeFractions) : null
  const awakeFractionBaselineSd = awakeFractionBaselineMean != null
    ? Math.sqrt(mean(awakeFractions.map(v => (v - awakeFractionBaselineMean) ** 2)))
    : null

  return {
    hrvBaselineMs: hrv.value,
    hrBaselineBpm: hr.value,
    habitualBedHour: nights.length >= SLEEP_SCHEDULE_MIN_NIGHTS ? circularMeanHour(nights.map(s => localHour(bedAt(s)))) : null,
    habitualWakeHour: nights.length >= SLEEP_SCHEDULE_MIN_NIGHTS ? circularMeanHour(nights.map(s => localHour(wakeAt(s)))) : null,
    awakeFractionBaselineMean,
    awakeFractionBaselineSd,
    hrvBaselineNights: hrv.nights,
    hrvBaselineAverageNights: Math.round(((hrvMethods.value ?? 1) - 1) * hrvMethods.nights),
    hrBaselineNights: hr.nights,
    awakeFractionBaselineNights: awakeFractions.length,
  }
}

/**
 * Compute our own 0–100 Sleep Score from a sleep session. Returns null when there isn't even a
 * duration to score. Contributors are included only when their input is present, and the
 * weighted mean is renormalised over the included weights.
 */
export function computeSleepScore(
  session: SleepSession,
  tz: string = DEFAULT_TZ,
  opts: SleepScoreOptions = {},
): SleepScoreResult | null {
  // #2265: a night the owner marked partial has no sleep to score, only physiology. Its own score
  // would be built from HRV and heart rate alone, which is not a sleep score.
  if (isPartialNight(session)) return null
  const duration = session.durationHours
  if (duration == null || duration <= 0) return null

  const parts: { key: string; weight: number; sub: number }[] = []
  const add = (key: string, weight: number, sub: number) => parts.push({ key, weight, sub: clamp100(sub) })

  add('totalSleep', SLEEP_WEIGHTS.totalSleep, interp(duration, TOTAL_SLEEP))

  if (session.efficiency != null) add('efficiency', SLEEP_WEIGHTS.efficiency, interp(session.efficiency, EFFICIENCY))
  if (session.remSleepHours != null) add('rem', SLEEP_WEIGHTS.rem, interp(session.remSleepHours, REM))
  if (session.deepSleepHours != null) add('deep', SLEEP_WEIGHTS.deep, interp(session.deepSleepHours, DEEP))
  if (session.onsetLatencySec != null) add('latency', SLEEP_WEIGHTS.latency, interp(session.onsetLatencySec / 60, LATENCY))

  add('timing', SLEEP_WEIGHTS.timing, interp(circularDist(midpointHour(bedAt(session), wakeAt(session), tz), IDEAL_MIDPOINT_HOUR), TIMING))

  // Overnight HRV vs the personal baseline — the strongest recovery signal, opt-in via a supplied
  // baseline so it never fabricates a value for callers/nights that lack one.
  const nightHrv = sleepNightHrv(session)
  if (opts.hrvBaselineMs != null && opts.hrvBaselineMs > 0 && nightHrv) {
    add('hrv', SLEEP_WEIGHTS.hrv, interp(nightHrv.hrvMs / opts.hrvBaselineMs, HRV_RATIO))
  }

  // Overnight average HR vs the personal baseline — the other half of the autonomic picture, and the
  // signal that separated the 2026-07-25 night from a normal one. Same opt-in shape as `hrv`.
  if (opts.hrBaselineBpm != null && opts.hrBaselineBpm > 0 && session.avgHeartRate != null && session.avgHeartRate > 0) {
    add('hr', SLEEP_WEIGHTS.hr, interp(session.avgHeartRate / opts.hrBaselineBpm, HR_RATIO))
  }

  // Schedule — how far this night's bed and wake times sat from the sleeper's habitual ones. Catches
  // the early awakening that a duration-only view hides (7.00 h looks fine; waking at 05:19 against a
  // 06:35 habit does not). Circular distance, so a post-midnight bedtime doesn't read as ~24 h off.
  if (opts.habitualBedHour != null && opts.habitualWakeHour != null) {
    const lateBed = signedHourDelta(midpointHourOf(bedAt(session), tz), opts.habitualBedHour)
    const earlyWake = -signedHourDelta(midpointHourOf(wakeAt(session), tz), opts.habitualWakeHour)
    add('schedule', SLEEP_WEIGHTS.schedule, interp(Math.max(0, lateBed, earlyWake), SCHEDULE_DEV))
  }

  // Restfulness — efficiency, less time spent awake inside the window, less time spent moving in it
  // (#3075 stage 4, from the source's movement series). `restlessPeriods` is not read here: see the
  // note on AWAKE_PENALTY above (finding Q-3).
  const awakeFrac = session.awakHours != null && session.awakHours >= 0
    ? session.awakHours / (duration + session.awakHours)
    : null
  const restlessFrac = restlessFractionOf(session)
  if (session.efficiency != null || session.awakHours != null || restlessFrac != null) {
    const base = session.efficiency ?? RESTFULNESS_FALLBACK_BASE
    const awakePenalty = awakeFrac != null ? interp(awakeFrac, AWAKE_PENALTY) : 0
    const restlessPenalty = restlessFrac != null ? interp(restlessFrac, RESTLESS_PENALTY) : 0
    add('restfulness', SLEEP_WEIGHTS.restfulness, base - awakePenalty - restlessPenalty)
  }

  const totalWeight = parts.reduce((s, p) => s + p.weight, 0)
  const blend = parts.reduce((s, p) => s + p.weight * p.sub, 0) / totalWeight
  // Calibration runs BEFORE the fragmentation cap: that cap's anchors (100/88/72/52/32/15) are
  // written on the displayed 0–100 scale, so it has to compare against a calibrated value.
  const { calibration, modelVersion } = sleepScoreCalibrationFor(session.date, opts.v2From)
  const preCapScore = clamp100(Math.round(interp(blend, calibration)))

  const components: Record<string, number> = {}
  for (const p of parts) components[p.key] = Math.round(p.sub)

  // Awake-time fragmentation cap — standalone, see AWAKE_FRAGMENTATION_CAP above. Only ever lowers
  // the score, and only once a mature personal baseline exists; every other night is unaffected.
  let score = preCapScore
  let fragmentationCap: SleepScoreResult['fragmentationCap'] = null
  if (
    awakeFrac != null &&
    opts.awakeFractionBaselineMean != null &&
    opts.awakeFractionBaselineSd != null &&
    opts.awakeFractionBaselineSd > 0
  ) {
    const z = (awakeFrac - opts.awakeFractionBaselineMean) / opts.awakeFractionBaselineSd
    const cap = Math.round(interp(z, AWAKE_FRAGMENTATION_CAP))
    if (cap < preCapScore) {
      score = cap
      fragmentationCap = {
        awakeFraction: Math.round(awakeFrac * 1000) / 1000,
        baselineMean: Math.round(opts.awakeFractionBaselineMean * 1000) / 1000,
        baselineSd: Math.round(opts.awakeFractionBaselineSd * 1000) / 1000,
        z: Math.round(z * 100) / 100,
        cap,
      }
    }
  }

  return { score: clamp100(score), preCapScore, components, fragmentationCap, coverage: sleepScoreCoverage(components), modelVersion }
}

/** Signed hours from `ref` to `h` on a 24-hour clock, in [−12, 12). Positive = later than `ref`.
 *  The +36 keeps the modulo operand positive for any plausible input before recentring on zero. */
function signedHourDelta(h: number, ref: number): number {
  return ((h - ref + 36) % 24) - 12
}

/** Circular distance between two hours on a 24-hour clock (0..12). */
function circularDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 24
  return Math.min(d, 24 - d)
}

// SleepScoreResult.components keys → the Oura Cloud daily_sleep contributor key names
// (the vocabulary oura_daily.sleep_contributors already uses and ContributorBars renders).
// One mapping, one place — both the oura_daily_derived persist and the readiness-score
// response fallback go through this, so own-data bars are indistinguishable from Cloud bars.
const CONTRIBUTOR_KEYS: Record<string, string> = {
  totalSleep: 'total_sleep',
  rem: 'rem_sleep',
  deep: 'deep_sleep',
  efficiency: 'efficiency',
  latency: 'latency',
  timing: 'timing',
  restfulness: 'restfulness',
}

export function sleepComponentsToContributors(components: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(components)) out[CONTRIBUTOR_KEYS[k] ?? k] = v
  return out
}
