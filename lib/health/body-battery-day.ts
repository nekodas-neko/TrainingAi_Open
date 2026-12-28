import type { WorkoutRepository, BodyBatteryDailyRow } from '@/lib/data/repository'
import { READ } from '@trainingai/shared/health/read-names'
import { shiftDateStr, ageFromDob, dateStrMidnightInTz, todayInTz } from '@trainingai/shared/date-utils'
import { reportServerError } from '@/lib/observability'
import { tryEnsureServerOuraConstants } from '@/lib/oura-models/constants-inject'
import { hrMaxFromAge, hrReserve, zoneMaxFromTests } from '@trainingai/shared/health/hr-zones'
import { meanRestingHr } from '@trainingai/shared/health/resting-hr-mean'
import { perDeviceNormal, normalOrCarriedOver, nightAlgorithmVersion } from '@trainingai/shared/health/per-device-normal'
import { BASELINE_MIN_NIGHTS } from '@trainingai/shared/health/readiness-composite'
import { computeObservedHr } from '@trainingai/shared/health/observed-hr'
import { resolveBatteryHrMax, batteryDailyPeaks, batteryConfidence, HR_PEAK_WINDOW_DAYS, type BatteryConfidence } from '@trainingai/shared/health/body-battery-inputs'
import { computeSleepScore, sleepScoreBaselines, onSourceAverageHrv } from '@trainingai/shared/health/sleep-score'
import { bodyBatteryLabelFor, type BodyBatteryLabel } from '@trainingai/shared/health/body-battery-band'
import { nightSessions, nightWokenFrom } from '@trainingai/shared/health/sleep-night'
import { walkBodyBattery, restThresholdFromOffset } from '@trainingai/shared/health/body-battery-walk'
import { beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { buildDaytimeStressSeriesFromModel, summarizeStressDay, type StressPoint, type DhrvBaselines } from '@/lib/health/daytime-stress'
import { resolveAnchor, type AnchorSource } from '@/lib/health/body-battery-anchor'
import { ouraDaytimeHighStress } from '@/lib/oura/cloud/readiness-signals-map'
import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { STORED_ROW_READS } from '@trainingai/shared/health/stored-row-reads'
import { metricAvailability, type MetricAvailability } from '@/lib/health/score-availability'
import { getDailyGoals } from '@trainingai/shared/health/daily-goals'
import { dayStepCount } from '@trainingai/shared/health/activity-steps'
import {
  exerciseDrain, levelWithExerciseDrain, shownBatteryTotals,
  WORKOUT_DRAIN_SHARE, STEP_DRAIN_SHARE, GOAL_RATIO_CAP, PER_MINUTE_COVERAGE_MIN,
} from '@trainingai/shared/health/body-battery-exercise'
import { HR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'
import { logError } from '@/lib/observability/log-error'
import { lostReads } from '@/lib/degraded-reads'
import { readIndoorSteps, TREADMILL_STEPS_READ } from '@/lib/health/indoor-steps'

/**
 * One day of Body Battery, computed from stored inputs. Extracted from `/api/body-battery` for TN-72
 * so the live route and the admin re-derive run the same walk — One Formula, One Place. The route
 * asks for today up to now; the re-derive asks for a finished day, midnight to midnight.
 */

export interface BodyBatteryPoint {
  t: number   // epoch ms
  v: number   // battery 0–100
}

export interface BodyBatteryResponse {
  current: number
  label: BodyBatteryLabel
  trend: 'charging' | 'draining' | 'steady'
  anchor: number
  anchorSource: 'readiness' | 'sleep' | 'default'
  /** True while the anchor is still the pre-readiness fallback and may be replaced today. The
   *  curve is real, but the level it starts from is not settled — the UI says so rather than
   *  presenting a number that will move on its own. */
  anchorProvisional: boolean
  charged: number   // points gained since wake that reached the level: anchor + charged − drained = current (#3658)
  drained: number   // points lost since wake that reached the level
  wakeTime: number | null   // epoch ms
  series: BodyBatteryPoint[]
  hasData: boolean          // true when real HR drove the arc
  /** Whether the HR series was dense enough for the day's arc to describe the body rather than
   *  the sensor. `hasData` says samples exist; this says there were enough of them. */
  confidence: BatteryConfidence
  /** The reserve ceiling the walk actually used, and where it came from. */
  hrMax: { value: number; source: 'observed' | 'estimated'; observedPeak: number | null; peakDays: number }
  // Daytime-stress contribution (dHRV-based). null when there wasn't enough daytime signal to run it.
  stress: {
    current: number | null  // latest bucket's stress level, [−1,+1] (negative = stressed)
    draining: boolean       // stress is currently adding drain
    extraDrained: number    // battery points drained by stress since wake
    series: { t: number; level: number }[]  // 30-min bucket midpoints, level ∈ [−1,+1]
    highMinutes: number | null              // minutes at level ≤ STRESS_HIGH_LEVEL today
  } | null
  /**
   * Why `stress` is null, in the same shape the readiness payload reports its metrics in, so the
   * strip's empty state reads `scoreGapText` rather than carrying a sentence of its own (issue 2423).
   * Optional: a response seeded from the on-device cache predates it, and "no entry" means the
   * surface says nothing rather than guessing.
   */
  availability?: MetricAvailability[]
  /**
   * The exercise drain (#3495, v8): training and steps the heart-rate walk could not see, measured
   * against the user's goals. Already inside `current` and `drained`. Optional: a cached payload
   * from before v8 has none.
   */
  exercise?: {
    drained: number
    workoutDrained: number
    stepDrained: number
    workoutsCounted: number
    workoutsSeenByHr: number
    stepsCounted: boolean
  }
  /**
   * The reads this answer lost (#4548): sorted plain names, present only when a read failed and was
   * answered with its empty value. The number is then built on less than the day holds (no exercise
   * drain, the sleep-score anchor, no stress drain), so it reads higher than the truth and is not
   * stored. Absent on a healthy answer, which is byte-for-byte what it was.
   */
  degraded?: string[]
}

// ── Tuning constants ─────────────────────────────────────────────────────────
// Battery is anchored at the morning readiness score and walked forward minute
// by minute off the heart-rate series. At or below resting HR + WAKING_REST_OFFSET_BPM the tank
// charges at a flat rate; above it, it drains in proportion to intensity.
//
// v7 (issue 2235, owner sign-off 2026-10-05 "start at 9 bpm"): the boundary is anchored to WAKING
// rest as a fixed bpm offset above resting HR, not to 0.05 of HR reserve. The reserve fraction put
// the ceiling ~6 bpm over a resting HR that is measured asleep, so ordinary seated waking HR drained;
// it also moved whenever hrMax was re-estimated. 9 was fitted by replaying 56 finished days through
// `walkBodyBattery` (bracket 8–12; 9 sits closest to the middle of the 55–65 mean-end band — the
// table is on issue 2235). `restThresholdFromOffset` (body-battery-walk.ts) turns it into the
// reserve fraction the walk takes.
//
// This DELIBERATELY parts from HR_REST_THRESHOLD (hr-zones.ts), which the Activity score's "moved
// this hour" signal and the HR grade still use: the owner signed a Body Battery change, not an
// Activity one. Whether those follow is issue 2743.
export const WAKING_REST_OFFSET_BPM = 9
// ⚠ PROVISIONAL, and deliberately so — TN-55, 2026-09-24. These are fitted numbers, but they were
// fitted inside a window the calibration-period rule calls too early: the dose stepped
// 0.5 mg → 1 mg on 2026-09-13, so the earliest honest fit is 2026-10-04. The owner chose on
// 2026-09-22 to ship now and re-sweep then, accepting that the battery re-scores twice rather than
// staying a countdown for another fortnight. Re-run `scripts/tuning/body-battery-replay.cjs` after
// that date and adjust the gain — balance holds at zero across the range, so it is one dial.
//
// They come from a base fit (charge 0.30, drain 0.20, stress 0.05) scaled by a global gain of 0.40,
// which sets day-to-day swing without disturbing balance. What was wrong before was the RATIO, not
// the threshold TN-2 and TN-52 both went after: drain ran 3× charge on top of a charge ramp that
// was near zero wherever this user actually sits, so the battery netted −48/day across 66 replayed
// days and ended at the floor on 67% of them.
const CHARGE_RATE    = 0.120  // battery points per minute at or below the rest threshold
const DRAIN_RATE     = 0.080  // battery points per minute per unit reserve over threshold
const GAP_HOLD_MIN   = 30     // gaps longer than this hold steady (ring not worn)
const SAMPLE_CAP_MIN = 7      // clamp per-sample dt so sparse data can't spike a delta
// Extra drain from daytime stress (dHRV below your daytime norm), added on top of the HR delta —
// so stress depletes the tank even at rest. Scaled by how far below baseline the moment's dHRV is.
//
// ⚠ Cut 10× as a DE-WEIGHTING OF AN UNTRUSTED INPUT, not a calibration of a trusted one. The stress
// term was 61% of all drain and correlated −0.61 with the day's end value, so the battery was
// mostly a rendering of daytime stress — whose SIGN is unvalidated (TN-33, TN-21, TN-22). Do not
// raise it back on the argument that stress "should" matter more until TN-33 settles that sign.
const STRESS_DRAIN_RATE = 0.020 // battery points per minute at a full (100%) below-baseline deviation

// Stamped onto every daily snapshot so tuning analysis never mixes data from
// different constant sets. Bump this whenever the constants above change.
// v5 (2026-08-04, Q-57): charge rate halved and HRmax resolved from observed daily peaks rather
// than 220 − age. `hrmax-observed` is in the string because the reserve now varies per user and
// per window — two days on v5 are not comparable if one fell back to the age estimate.
// v6 (2026-09-24, TN-55): the charge ramp is flat at or below the threshold, and the rates are
// rebalanced. The prefix has to move even though the interpolated constants already changed, because
// they cannot express a change in the walk's SHAPE — a v5 row and a v6 row carrying identical
// constants would still not be comparable.
// v7 (issue 2235): the charge ceiling is resting HR + WAKING_REST_OFFSET_BPM, not 0.05 of reserve.
// `rest+9bpm` replaces `rest0.05` so a reader can tell the two boundary forms apart from the stamp.
// `oura-stress` (#2985): the stress drain can come from Oura's `stress_high`, and Oura's scores no
// longer anchor the day.
// v8 (#3495, owner sign-off 2026-11-03): the goal-based exercise drain
// (`body-battery-exercise.ts`) — finished workouts against the session-volume goal and steps
// against the step goal, wherever a per-minute heart-rate series does not cover them. `exw`/`exs`
// are the workout and step shares of the morning level, `cap` the goal-ratio cap, `pm` the per-minute
// coverage the walk needs to see a span. The walk's own constants are v7's.
// `hrmax-observed-raw` (#5279): finished days' peaks come from the raw series, not the stored
// morning snapshots, and a lone day above the age estimate is left out. The token changes and the
// generation stays v9: the walk is unchanged, and a new prefix would split the tuning checks' window.
// v9 (#3601, approved with #3075 stage 5): the resting-HR mean and the daytime-HRV baseline are keyed
// by (source, the source's algorithm version), so a source that changes its algorithm restarts them
// and the previous version's normal carries over meanwhile. `algv` marks the keying. No day moves
// until a source sends a second version; v8 rows stay as written.
export const BODY_BATTERY_MODEL_VERSION = `v9:rest+${WAKING_REST_OFFSET_BPM}bpm:chg${CHARGE_RATE}:drn${DRAIN_RATE}:str${STRESS_DRAIN_RATE}:hrmax-observed-raw:oura-rule:oura-stress:exw${WORKOUT_DRAIN_SHARE}:exs${STEP_DRAIN_SHARE}:cap${GOAL_RATIO_CAP}:pm${PER_MINUTE_COVERAGE_MIN}:algv`

export interface BodyBatteryDayInput {
  repo: WorkoutRepository
  userId: string
  tz: string
  /** The day, `YYYY-MM-DD` in `tz`. */
  date: string
  /** Where the walk stops: `now` for today, the next midnight for a finished day. */
  until: Date
  /** Today only: compute readiness on demand when no anchor exists yet (Q-42). A past day has
   *  already frozen its anchor, and `buildReadinessPayload` only ever builds today. */
  computeReadinessIfMissing: boolean
}

export interface BodyBatteryDay {
  response: BodyBatteryResponse
  /** The row the route writes through, and the re-derive writes back. */
  snapshot: BodyBatteryDailyRow
  /** Whether the day already had a persisted anchor — the re-derive refuses to invent one. */
  hadPersistedAnchor: boolean
  /**
   * The reads the day lost, the same list the response carries. Every one of them feeds `snapshot`
   * (the level, the drain, or the anchor), so a caller that STORES must not store when it is set.
   */
  degraded?: string[]
}

export async function computeBodyBatteryDay(input: BodyBatteryDayInput): Promise<BodyBatteryDay> {
  const { repo, userId, tz, date, until, computeReadinessIfMissing } = input
  const now = until
  const dayMid = dateStrMidnightInTz(date, tz)
  const from28dIso = shiftDateStr(date, -28)
  const fromPeakWindowIso = shiftDateStr(date, -HR_PEAK_WINDOW_DAYS)
  const reads = lostReads()

  const [ouraRows, derivedRows, bodyMetrics, sleepSessions, hrRows, user, daytimeSignals, snapshotHistory, ouraCloudFrom, daySessions, userGoals, indoorSteps, rawPeaks] = await Promise.all([
    repo.getOuraDaily(userId, date, date),
    repo.getOuraDailyDerived(userId, date, date),
    repo.listBodyMetrics(userId, from28dIso, date),
    repo.listSleepSessions(userId, from28dIso, date),
    repo.getHrForWindow(userId, dayMid, now),
    repo.getUserById(userId),
    repo.getOuraDaytimeSignals(userId, dayMid, now),
    // Widened from today-only to the peak window: the same rows carry today's persisted anchor
    // AND the daily HR peaks used where raw heart rate has none (below).
    repo.getBodyBatteryHistory(userId, fromPeakWindowIso, date),
    repo.getOuraCloudSwitchDay(userId),
    // #3495: the exercise drain's inputs. A failed read costs that input only, so the day falls back
    // to the walk alone (v7's arithmetic) rather than failing the card. #4548: the answer says which
    // input it lost, and the route does not store that day's row from it.
    reads.settle(READ.workouts, async () => repo.getWorkoutSessionsFrom(userId, dayMid), []),
    reads.settle(READ.goals, async () => repo.getUserGoals(userId), null),
    readIndoorSteps(repo, userId, date, date),
    // #5279: finished days' peaks from the whole day's heart rate, kept per local day. Lost, the
    // stored peaks answer and the day is marked, so no row is stored from that maximum (#4548).
    reads.settle(READ.observedHeartRate, async () => repo.getDailyHrPeaks(userId, fromPeakWindowIso, date, tz), null),
  ])
  const dayActivityLogs = indoorSteps.logs
  if (!indoorSteps.ok) reads.lost(TREADMILL_STEPS_READ)

  const ouraDay = ouraRows[0] ?? null
  // #3616: the day's high-stress minutes as the connector maps them (the Oura Cloud mapper here).
  const daytimeHighStress = ouraDaytimeHighStress(ouraRows)
  const derivedDay = derivedRows[0] ?? null

  // ── Resting HR baseline + HRmax (for HR reserve) ──────────────────────────
  // #3001: the mean of the device that measured the newest night (the ring's until Oura has the
  // nights), through the one resting-HR mean the HR zones use, so the two cannot disagree.
  // #3601: and of that device's newest algorithm version, by the same night's sleep, so a source that
  // changes how it measures restarts the mean instead of pooling the two rulers.
  const versionOn = nightAlgorithmVersion(sleepSessions)
  const restingHr = meanRestingHr(bodyMetrics, versionOn) ?? 60
  const age = ageFromDob(user?.dateOfBirth, now)
  // The reserve is resolved from what this body has actually reached, not 220 − age. On the owner's
  // data the estimate reads 190 against a real 90-day peak of 168, and an inflated ceiling makes
  // every heart rate a smaller fraction of reserve — which is why drain almost never triggered.
  // See resolveBatteryHrMax for why this is NOT resolveMaxHr from observed-hr.ts.
  // The newest day the clean-up can have reached: it cuts at an instant, so a day either side of it
  // is part-deleted.
  const prunedThrough = shiftDateStr(todayInTz(tz), -(HR_RETENTION_DAYS - 1))
  const dailyPeaks = batteryDailyPeaks(snapshotHistory, rawPeaks, date, prunedThrough)
  const ageMax = hrMaxFromAge(age)
  let hrMaxResolved = resolveBatteryHrMax(dailyPeaks, ageMax, restingHr)
  // #4260: with too few days of peaks to trust, the fallback is the zones' ceiling, so a Cooper test
  // counts here as it does there. Only the fallback reads the tests: an observed ceiling is unchanged,
  // and bounded to `date` so a re-derive never uses a test done after the day.
  if (hrMaxResolved.source === 'estimated') {
    const tests = await reads.settle(READ.fitnessTests, async () => repo.listFitnessTests(userId, '2000-01-01', date), [])
    hrMaxResolved = resolveBatteryHrMax(dailyPeaks, zoneMaxFromTests(ageMax, tests).maxHr, restingHr, ageMax)
  }
  const hrMax = hrMaxResolved.hrMax
  const reserve = hrReserve(hrMax, restingHr)

  // ── Wake anchor ───────────────────────────────────────────────────────────
  // The night that ended today, with naps excluded and fragments reassembled (findings F-1/Q-1).
  // Sorting the raw sessions by `sleepEnd` and taking the first — what this did — is the same bug
  // that made a nap override the night for the Sleep Score, and here it was worse: an evening nap
  // moved the wake anchor to the END of that nap, so the entire day's HR fell before `wakeTime` and
  // was discarded. On 2026-07-26 that produced a flat battery of 29 all day with
  // `hr_sample_count = 0`, while 164 ring samples sat unused after the real 05:54 wake (Q-17).
  // An evening window on the same date is tonight's sleep starting, not this morning's wake, so it
  // is skipped too (#2230 — see `nightWokenFrom`).
  const nights = nightSessions(sleepSessions, tz)
  const daySleep = nightWokenFrom(nights, date, tz) ?? undefined
  const firstHrTime = hrRows.length ? hrRows[0].timestamp.getTime() : null
  // #3075 stage 3: where the night has a usable hypnogram, the wake is when sleep ended, not when the bed window closed.
  const rawWakeTime = (daySleep?.finalWakeAt ?? daySleep?.sleepEnd)?.getTime()
    ?? firstHrTime
    ?? (dayMid.getTime() + 7 * 3_600_000)   // default 07:00
  // A wake time in the future (the route runs before the night's recorded end — the ring stamps a
  // wake later than the moment the app is opened) would leave the walk with no samples at all and
  // render a flat line that looks like a measurement. Fall back to the first reading of the day.
  const wakeTime = rawWakeTime > now.getTime() ? (firstHrTime ?? dayMid.getTime()) : rawWakeTime

  // Anchor precedence (S2 — data-efficiency review §3.2): our own persisted composite
  // readiness for today, then our own sleep score computed from last night's session, then 50.
  // Oura's readiness and sleep scores are never an anchor (#2985).
  // The derived readiness row only exists once /api/readiness-score has run today, which is
  // exactly why the sleep-score fallback matters in the early morning.
  // Baselines from the prior nights only — same derivation the readiness route uses, so this
  // early-morning fallback anchor can't disagree with the score the Health screen shows later.
  // #3374: an input to energy, so it stays on the source's average HRV.
  const ownSleepScore = daySleep
    ? computeSleepScore(onSourceAverageHrv([daySleep])[0], tz, sleepScoreBaselines(
        onSourceAverageHrv(nights.filter(s => s.sleepEnd.getTime() < daySleep.sleepEnd.getTime())), tz, daySleep,
      ))?.score ?? null
    : null
  // The precedence itself is unchanged; what changed is that a readiness anchor, once today has
  // one, is frozen for the rest of the day. Re-picking on every read shifted the whole curve the
  // moment /api/readiness-score first ran (Q-39). resolveAnchor owns the rule and clamps.
  // getBodyBatteryHistory returns date-ASCENDING, so with the window widened past today-only
  // this must select by date — [0] is now the oldest row in the window, not today's.
  const daySnapshot = snapshotHistory.find(r => r.date === date) ?? null
  // Q-42: readiness is the anchor we actually want, but it only exists once
  // /api/readiness-score has run today and persisted it — so the first Body Battery read of any
  // day used to fall back to the sleep score and paint a *provisional* anchor that later changed
  // under the user. Compute it here instead when it is missing.
  //
  // This is the expensive path (~11 repository reads) and it is entered deliberately: the builder
  // persists what it computes, so it runs at most once per day and every later read on either
  // route hits the stored row. Only taken when there is no persisted snapshot either — once the
  // day's anchor is frozen, resolveAnchor prefers it and readiness would not change the result.
  let derivedReadiness = derivedDay?.readinessScore ?? null
  // Only when readiness could plausibly compute at all — the builder needs some signal to form a
  // composite, and calling it for a user with nothing recorded would be pure cost on every read,
  // since it would never persist and so never stop being retried.
  const readinessPlausible = ouraDay != null || ownSleepScore != null || bodyMetrics.length > 0
  if (computeReadinessIfMissing && derivedReadiness == null && !daySnapshot && readinessPlausible) {
    try {
      const built = await buildReadinessPayload(userId, tz, ouraCloudFrom)
      // #4548: the payload answers instead of throwing when a read behind a stored readiness row is lost,
      // and then stores no row. Taking the re-read below as a clean "no row" would anchor on the sleep
      // score (provisional) and store that. A lost read the readiness row is built on is this card's own lost
      // `readiness` read: the answer is marked and nothing is stored, and the next clean open anchors on
      // readiness like a pass that never failed.
      if (built?.degraded?.some(name => STORED_ROW_READS.readiness.includes(name))) reads.lost(READ.readiness)
      // Deliberately re-read rather than using the returned `score`. The builder persists only when
      // it formed a real composite; with thin data it still returns a number, and treating that as
      // an anchor would replace an honest `default`/`sleep` with a confident-looking wrong one.
      // Re-reading takes exactly the signal the persisted path has always used — no new judgement.
      const [refreshed] = await repo.getOuraDailyDerived(userId, date, date)
      derivedReadiness = refreshed?.readinessScore ?? null
    } catch (err) {
      // Best-effort: a readiness failure must not take Body Battery down with it. Falling through
      // leaves the pre-Q-42 behaviour — the provisional sleep-score anchor.
      logError('[body-battery] on-demand readiness failed (anchoring on sleep instead):', err)
      reads.lost(READ.readiness)
    }
  }

  const { anchor, anchorSource, provisional: anchorProvisional } = resolveAnchor({
    persisted: daySnapshot
      ? { anchor: daySnapshot.anchor, anchorSource: daySnapshot.anchorSource as AnchorSource }
      : null,
    derivedReadiness,
    ownSleepScore,
  })

  // ── Daytime stress series (dHRV) → extra drain ────────────────────────────
  // hr_baseline = resting HR; dhrv_baseline = recent overnight-HRV mean (proxy at cold start);
  // temp_baseline = mean measured skin temp. The stress signal is each bucket's dHRV vs the day's
  // median (self-calibrating), so the overnight-vs-daytime baseline offset doesn't bias it. No
  // daytime signal → empty series → no modifier (battery behaves exactly as before).
  // #3001: per device, like the resting HR above. Oura's overnight HRV is an average and the ring's a
  // median of gated rMSSD, so the stress series is never read against a pooled mean of the two.
  const dhrvBaseline = normalOrCarriedOver(perDeviceNormal(
    bodyMetrics.map(m => ({ date: m.date, value: m.hrvMs != null && m.hrvMs > 0 ? m.hrvMs : null, source: m.hrvSource, algorithmVersion: versionOn(m.date, m.hrvSource) })),
    { minNights: BASELINE_MIN_NIGHTS },
  ))
  // #2985: the Oura API has no per-minute skin temperature, so after the switch the only temperatures
  // are the ring's last minutes before it, overnight. A baseline needs at least one reading from the
  // waking day; without one it is "not enough data" and the dHRV series is not built, never built
  // on a night-time mean.
  const tempBaseline = daytimeSignals.temp.some(t => t.tsMs >= wakeTime)
    ? daytimeSignals.temp.reduce((s, t) => s + t.valueC, 0) / daytimeSignals.temp.length
    : null
  // D5 — own daytime-HRV: a persisted-model lookup + closed-form eval, no ONNX inference and no
  // re-fitting on this live request path (the fit is precomputed, refit-throttled, from the
  // server-side raw-sample aggregation pass — see adapter.ts's maybeRefitDaytimeHrvModel).
  let stressSeries: StressPoint[] = []
  const dhrvModel = await repo.getDaytimeHrvModel(userId)
  if (dhrvModel && dhrvBaseline != null && tempBaseline != null && tempBaseline > 0) {
    const baselines: DhrvBaselines = { dhrvBaseline, hrBaseline: restingHr, tempBaseline }
    // TN-4. Two hardening changes, both "worth doing regardless of root cause" — the 31 × 500 on
    // 2026-08-23 (`daytime-stress: constants not set`, 10:37–20:59 UTC) stopped on its own and is
    // still unexplained.
    //
    // 1. Self-inject rather than assume boot got there. `ensureServerOuraConstants()` runs at boot
    //    from instrumentation-node.ts, and `lib/data/index.ts` calls the swallowing variant when the
    //    repository handle is built — but that one swallows, so it can fail to take without a trace,
    //    which is consistent with what happened. The injector is idempotent and documents this exact
    //    use ("a composition root that is unsure whether boot reached it should just call it");
    //    after the first call it is three boolean checks. The TRY variant deliberately: the throwing
    //    one would turn a missing constants directory back into the 500 this is removing.
    tryEnsureServerOuraConstants()
    try {
      stressSeries = buildDaytimeStressSeriesFromModel(
        daytimeSignals.temp, daytimeSignals.met,
        hrRows.map(r => ({ tsMs: r.timestamp.getTime(), bpm: r.bpm })),
        dhrvModel, baselines, wakeTime, now.getTime(),
        // This window already starts at wake, so it is mostly belt-and-braces — but `wakeTime` falls
        // back to the first HR reading, and to 07:00, when the night has no recorded end, and either
        // fallback can open the window before the owner actually woke. Passing the nights makes the
        // two surfaces agree on what counts (LA-112) rather than agreeing by coincidence of window.
        nights.filter(n => n.sleepEnd != null && n.sleepEnd.getTime() > wakeTime)
          .map(n => ({ sleepStart: n.sleepStart, sleepEnd: n.sleepEnd! })),
      )
    } catch (err) {
      // 2. A stress-model failure must not take Body Battery down with it — the same guard, and the
      //    same reasoning, as the readiness call above. This throw was reaching the outer catch, so
      //    the WHOLE card 500'd when only the stress strip was unavailable. Falling through leaves
      //    `stressSeries` empty, which the walk already handles: `stressAt` returns null and the
      //    STRESS_DRAIN_RATE term is simply not applied.
      //    TN-7: report it as well as logging it. `console.error` reaches no table, so from TN-4's
      //    deploy onward a recurrence of `daytime-stress: constants not set` — the fault that fired
      //    31 times on 2026-08-23 — produced no row anywhere, and LA-20's open verification is
      //    waiting on exactly that count. A hardening change that turns a loud failure into a quiet
      //    degradation also removes the evidence a separate investigation was relying on; the card
      //    must still degrade, what changes is that the degradation leaves a trace.
      logError('[body-battery] daytime stress series failed, continuing without it:', err)
      reportServerError(err, { userId, url: '/api/body-battery#stress' })
      reads.lost(READ.daytimeStress)
    }
  }
  // #2985: where the dHRV series is absent, the source's own high-stress minutes for the day drive the
  // stress drain, from the day the user switched to that source (an older day keeps what it had). It is
  // a day's total with no times, so it is spread evenly over the waking span: the level is the share of
  // the span the source counted as high stress, and a full-deviation minute drains at STRESS_DRAIN_RATE,
  // so the day's stress drain comes to about STRESS_DRAIN_RATE per high-stress minute.
  // #3616: read through the generic `DaytimeHighStress` shape the connector maps, never a field of its own.
  const dayHighStress = daytimeHighStress.find(s => s.date === date) ?? null
  const sourceStressHighMin = stressSeries.length === 0 && !beforeSourceSwitch(date, ouraCloudFrom)
    && dayHighStress != null && dayHighStress.minutes >= 0
    ? Math.round(dayHighStress.minutes)
    : null
  const wakingSpanMin = Math.max(0, (now.getTime() - wakeTime) / 60_000)
  const sourceStressLevel = sourceStressHighMin != null && wakingSpanMin > 0
    ? -Math.min(1, sourceStressHighMin / wakingSpanMin)
    : null
  // Step lookup: stressLevel (∈[−1,1]) of the most recent bucket at/under a time (30-min, held forward).
  const stressAt = (ms: number): number | null => {
    if (sourceStressLevel != null) return sourceStressLevel
    let v: number | null = null
    for (const p of stressSeries) { if (p.t <= ms) v = p.stressLevel; else break }
    return v
  }

  // ── Walk the HR series from wake → until ──────────────────────────────────
  // The arithmetic lives in `walkBodyBattery` (packages/shared/src/health/body-battery-walk.ts) so
  // it can be driven without a database — TN-2 needs the charge-window offset fitted against the
  // shipped TypeScript rather than a SQL replay, and that is impossible while the loop is welded
  // into this function. The constants stay declared HERE and are passed in, so this module remains
  // the one place they are chosen.
  const walk = walkBodyBattery(
    hrRows.map(r => ({ tsMs: r.timestamp.getTime(), bpm: r.bpm })),
    {
      anchor, wakeTime, restingHr, reserve,
      restThreshold: restThresholdFromOffset(WAKING_REST_OFFSET_BPM, reserve),
      chargeRate: CHARGE_RATE,
      drainRate: DRAIN_RATE,
      stressDrainRate: STRESS_DRAIN_RATE,
      gapHoldMin: GAP_HOLD_MIN,
      sampleCapMin: SAMPLE_CAP_MIN,
      stressAt,
    },
  )
  // ── Exercise drain (#3495, v8) ────────────────────────────────────────────
  // Finished workouts against the session-volume goal and the day's steps against the step goal,
  // wherever the heart-rate series is too thin for the walk above to have seen them. The goals and
  // the step count come through the same helpers the Activity score uses.
  const goals = getDailyGoals({ activityLevel: user?.activityLevel ?? null, stepsGoal: userGoals?.stepsGoal ?? null })
  const dayMetrics = bodyMetrics.find(m => m.date === date) ?? null
  const exercise = exerciseDrain({
    anchor, wakeTime, until: now.getTime(),
    hrTimes: hrRows.map(r => r.timestamp.getTime()),
    workouts: daySessions
      .filter(ws => ws.completedAt != null && new Date(ws.startedAt).getTime() >= dayMid.getTime())
      .map(ws => ({
        startMs: new Date(ws.startedAt).getTime(),
        endMs: new Date(ws.completedAt!).getTime(),
        volumeKg: ws.exercises.reduce((s, ex) => s + (ex.volume ?? 0), 0),
      })),
    steps: dayStepCount(dayMetrics?.steps, dayActivityLogs.filter(a => a.date === date)),
    goals,
  })
  const exerciseDrained = exercise.workoutDrained + exercise.stepDrained
  const hasExerciseDrain = exerciseDrained > 0
  const battery = levelWithExerciseDrain(walk.battery, anchor, exerciseDrained, hasExerciseDrain)
  const charged = walk.charged
  const drained = walk.drained + exerciseDrained
  // What the cards print: only the charge and drain that reached the level (#3658).
  const shown = shownBatteryTotals(anchor, battery, charged, drained)
  const stressDrained = walk.stressDrained
  const series: BodyBatteryPoint[] = hasExerciseDrain
    ? walk.series.map(p => ({ t: p.t, v: Math.round(levelWithExerciseDrain(p.v, anchor, exercise.drainedBy(p.t), true)) }))
    : walk.series
  const wakingRowCount = walk.sampleCount

  const hasData = wakingRowCount > 0
  // Sparse days are unmeasured days, not calm ones — the ring power-gates its PPG when worn and
  // idle. Seven of 36 measured production days carried under 100 waking samples and the battery
  // travelled 8 points across the whole day, rendered as confidently as a 2,541-sample day.
  const confidence = batteryConfidence(wakingRowCount, (now.getTime() - wakeTime) / 60_000)
  // Carry the line to "now" so the chart ends at the present moment.
  if (series[series.length - 1].t < now.getTime()) {
    series.push({ t: now.getTime(), v: Math.round(battery) })
  }

  // ── Trend over the last ~20 minutes ───────────────────────────────────────
  const twentyAgo = now.getTime() - 20 * 60_000
  const past = [...series].reverse().find(p => p.t <= twentyAgo) ?? series[0]
  const diff = battery - past.v
  const trend: BodyBatteryResponse['trend'] =
    diff > 1 ? 'charging' : diff < -1 ? 'draining' : 'steady'

  const current = Math.round(battery)

  // BF-81. The live read still COMPUTES a stress summary for today's response — that is what the
  // strip and the number are drawn from — but it no longer PERSISTS one. Its series is built from
  // `restingHr` + a 28-day HRV mean; the rollup's from `latest.rhrLowBpm` + `nightHrvMs`. Storing
  // both put two numbers behind one metric, and they disagreed: measured in production over the
  // eight days that had both, the sign differed on **6** and high-stress minutes by 4–8×. The
  // rollup owns persistence because it is the only path that can re-derive history from the packed
  // raw tier, so a wide pass fills the past instead of starting from today.
  const stressSummary = summarizeStressDay(stressSeries)

  // Daily snapshot (for model tuning — see docs/body-battery-tuning.md). Corroborated, not a bare
  // Math.max: `hrMaxObserved` is persisted per day and was being read as an all-time max-HR
  // override, so a single motion artefact became a permanent ceiling that pushed every derived
  // target upward.
  const values = series.map(p => p.v)
  const snapshot: BodyBatteryDailyRow = {
    date,
    anchor:        Math.round(anchor),
    anchorSource,
    endValue:      current,
    dayMin:        Math.min(...values),
    dayMax:        Math.max(...values),
    totalCharged:  Math.round(charged),
    totalDrained:  Math.round(drained),
    restingHr,
    hrMax,
    hrMaxObserved: computeObservedHr(hrRows.map(r => r.bpm)).max,
    hrSampleCount: wakingRowCount,
    modelVersion:  BODY_BATTERY_MODEL_VERSION,
  }

  const response: BodyBatteryResponse = {
    current,
    label: bodyBatteryLabelFor(current),
    trend,
    anchor: Math.round(anchor),
    anchorSource,
    anchorProvisional,
    charged: shown.charged,
    drained: shown.drained,
    // The anchor the curve was actually walked from — re-deriving it here let the reported wake
    // time disagree with the one the series starts at.
    wakeTime,
    series,
    hasData,
    confidence,
    hrMax: {
      value: hrMax,
      source: hrMaxResolved.source,
      observedPeak: hrMaxResolved.observedPeak,
      peakDays: hrMaxResolved.peakDays,
    },
    stress: sourceStressHighMin != null
      ? {
          // The source's figure is a day's total: no moment-to-moment level, so no current reading or curve.
          current: null,
          draining: false,
          extraDrained: Math.round(stressDrained * 10) / 10,
          series: [],
          highMinutes: sourceStressHighMin,
        }
      : stressSeries.length
      ? {
          current: Math.round(stressSeries[stressSeries.length - 1].stressLevel * 100) / 100,
          draining: (stressAt(now.getTime()) ?? 0) < 0,
          extraDrained: Math.round(stressDrained * 10) / 10,
          series: stressSeries.map(p => ({ t: p.t, level: Math.round(p.stressLevel * 100) / 100 })),
          highMinutes: stressSummary?.stressHighMinutes ?? null,
        }
      : null,
    availability: [metricAvailability('daytimeStress', stressSeries.length > 0 ? stressSeries.length : sourceStressHighMin)],
    exercise: {
      drained: Math.round(exerciseDrained),
      workoutDrained: Math.round(exercise.workoutDrained),
      stepDrained: Math.round(exercise.stepDrained),
      workoutsCounted: exercise.workoutsCounted,
      workoutsSeenByHr: exercise.workoutsSeenByHr,
      stepsCounted: exercise.stepsCounted,
    },
    ...reads.mark(),
  }

  return { response, snapshot, hadPersistedAnchor: daySnapshot != null, ...reads.mark() }
}
