import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, toAestDay, todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { bucketize, correlationInsight, buildExercise1rmBaseline, sessionMean1RmPct, type BucketDef, type CorrelationBucket, type CorrelationStats, type WithheldReason } from '@trainingai/shared/health/correlation'
import { restAdherencePct, restAdherenceSets } from '@trainingai/shared/workout/rest-adherence'
import { energyBalanceByDay } from '@trainingai/shared/health/energy-balance'
import { countedIntakeKcal } from '@trainingai/shared/nutrition/counted-intake'
import { countedEstimatesForRange, sharedEstimateReads } from '@/lib/health/energy-balance-service'
import { foodLoggingCoverage } from '@/lib/nutrition/logging-completeness'
import { liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { SCORE_BAND_MODERATE_MIN, SCORE_BAND_HIGH_MIN } from '@trainingai/shared/health/score-band'
import { REST_DAY_RECOVERED_MIN } from '@trainingai/shared/health/readiness-decision-thresholds'
import { median as medianOfValues } from '@trainingai/shared/stats'
import { sorenessVsVolumePoints } from '@trainingai/shared/health/soreness-volume'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { nightsWithDuration } from '@trainingai/shared/health/partial-night'
import { answeredMorningScales } from '@trainingai/shared/health/self-report'
import { minutesFromNoon } from '@trainingai/shared/health/sleep-consistency'
import { sessionEffort, type SessionRpeSource } from '@trainingai/shared/workout/derive-session-rpe'
import { isPlausibleSessionDuration } from '@trainingai/shared/health/workout-energy'
import { sessionActiveMin } from '@trainingai/shared/workout/active-duration'
import { rowsOfDeviceInUse } from '@trainingai/shared/health/per-device-normal'
import { ouraTemperatureDeviations } from '@/lib/oura/cloud/readiness-signals-map'
import { withNoStore } from '@/lib/api/no-store'

export interface TrendsResponse {
  view: string
  insight: string
  buckets: { label: string; avg: number; count: number }[]
  hasSufficientData: boolean
  series?: { date: string; sessionRpe: number; sessionLoad: number; source: SessionRpeSource }[]
  /** n / r / p behind the claim (Q-75). Absent for views with no paired series. */
  stats?: CorrelationStats
  /** Set when a sentence was deliberately withheld, and why. */
  withheld?: WithheldReason
  /**
   * `rest-adherence` only (LB-98). Per-set **logged** rest pairs — what the plan asked when the set
   * was logged, and what was actually taken — so the Rest-vs-plan card has a read path when the
   * local store is absent (a browser, and therefore CI). Shaped as `RestSet` so the card's fallback
   * is a swap into the same `restByPrescription`, not a second aggregate that could disagree.
   *
   * Snapshot-only, while `buckets` also falls back to the live style for sets with no snapshot. See
   * the comment at the emit site.
   */
  restSets?: { plannedRestSec: number; restTimeSec: number }[]
  /**
   * `energy-balance` only (#4532). The reads this answer lost and fell back on, sorted; present only
   * when one failed, so an unmarked answer is byte-for-byte what it was. The phone keeps a good saved
   * copy of the view rather than a marked one.
   */
  degraded?: string[]
}

// Cut on the CURRENT readiness scale (v18, centre 75; #3778), read from that scale's own band
// constants: the Moderate and High band floors (`SCORE_BAND_*`), plus the top cut-off, 80, which is
// `REST_DAY_RECOVERED_MIN`, the rest-day "Recovered" threshold and not a band constant. The old
// fixed 50/65/80 were v17 cut-offs.
const RECOVERY_BUCKETS: BucketDef[] = [
  { label: `<${SCORE_BAND_MODERATE_MIN}`, min: 0, max: SCORE_BAND_MODERATE_MIN },
  { label: `${SCORE_BAND_MODERATE_MIN}–${SCORE_BAND_HIGH_MIN}`, min: SCORE_BAND_MODERATE_MIN, max: SCORE_BAND_HIGH_MIN },
  { label: `${SCORE_BAND_HIGH_MIN}–${REST_DAY_RECOVERED_MIN}`, min: SCORE_BAND_HIGH_MIN, max: REST_DAY_RECOVERED_MIN },
  { label: `${REST_DAY_RECOVERED_MIN}+`, min: REST_DAY_RECOVERED_MIN, max: 200 },
]

const REST_ADHERENCE_BUCKETS: BucketDef[] = [
  { label: '<70%',    min: 0,   max: 70   },
  { label: '70–90%',  min: 70,  max: 90   },
  { label: '90–115%', min: 90,  max: 115  },
  { label: '115%+',   min: 115, max: 1000 },
]

const PCT_BASELINE_BUCKETS: BucketDef[] = [
  { label: '<-10%',   min: 0,  max: 90  },
  { label: '-10–0%',  min: 90, max: 100 },
  { label: '0–10%',   min: 100, max: 110 },
  { label: '10%+',    min: 110, max: 1000 },
]

const TEMP_BUCKETS: BucketDef[] = [
  { label: '<-0.2°C',  min: -10,  max: -0.2 },
  { label: '-0.2–0.2°C', min: -0.2, max: 0.2 },
  { label: '0.2°C+',   min: 0.2,  max: 10 },
]

const MEAL_TIMING_BUCKETS: BucketDef[] = [
  { label: '<1h',   min: 0,   max: 60  },
  { label: '1–2h',  min: 60,  max: 120 },
  { label: '2–3h',  min: 120, max: 180 },
  { label: '3h+',   min: 180, max: 1440 },
]

const ENERGY_BALANCE_BUCKETS: BucketDef[] = [
  { label: '<-400',   min: -100000, max: -400 },
  { label: '-400–0',  min: -400,    max: 0     },
  { label: '0–400',   min: 0,       max: 400   },
  { label: '400+',    min: 400,     max: 100000 },
]

// Bedtime buckets in MINUTES FROM NOON, never clock hours — see the coding note on the view below.
// 22:00 → 600, 23:00 → 660. The boundaries are the ones the production measurement used, so the
// shipped buckets and the evidence behind them describe the same split.
const BEDTIME_BUCKETS: BucketDef[] = [
  { label: 'before 22:00', min: 0,   max: 600  },
  { label: '22–23',        min: 600, max: 660  },
  { label: 'after 23:00',  min: 660, max: 1440 },
]

const MUSCLE_VOLUME_BUCKETS: BucketDef[] = [
  { label: '<2000kg',    min: 0,    max: 2000   },
  { label: '2–4000kg',   min: 2000, max: 4000   },
  { label: '4–6000kg',   min: 4000, max: 6000   },
  { label: '6000kg+',    min: 6000, max: 1000000 },
]

function toBucketResponse(buckets: CorrelationBucket[]) {
  return buckets.map(b => ({ label: b.label, avg: b.avg, count: b.count }))
}

async function getHandler(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:health-trends`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const url = new URL(req.url)
  const view = url.searchParams.get('view')
  const metric = url.searchParams.get('metric') as 'hrv' | 'rhr' | 'temp' | null

  const repo = await getRepository()
  const tz = session.user?.timezone ?? DEFAULT_TZ
  const todayIso    = todayInTz(tz)
  const from90dIso  = shiftDateStr(todayIso, -90)
  const from90dDate = dateStrMidnightInTz(from90dIso, tz)
  const from28dIso  = shiftDateStr(todayIso, -28)
  // Day index for the confounder control (Q-75). Overnight HRV correlates with the calendar at
  // r = 0.79 in this user's data, so anything else drifting with date correlates with HRV for free
  // — every pair here is a candidate, not just the HRV ones.
  const dayIndex = (dateIso: string) => Math.round((Date.parse(dateIso) - Date.parse(from90dIso)) / 86_400_000)

  let result: TrendsResponse

  if (view === 'subjective-recovery') {
    const [checkins, derivedDaily] = await Promise.all([
      repo.listDayCheckins(userId, from90dIso, todayIso, 'morning'),
      repo.getOuraDailyDerived(userId, from90dIso, todayIso),
    ])
    // Our readiness only, matching /api/health/trends. Oura's readiness is never ours, so a day we
    // did not score drops out of the pairing rather than pairing on Oura's number (#3000).
    // Every day on the current scale (#3824): a pre-v18 day is converted, one that cannot be is left out.
    const readinessByDate = liveReadinessByDayOnCurrentScale(derivedDaily)
    // TN-57: `perceivedRecoveryTouched`, not just non-null. This is a user-facing correlation
    // against a series with a standard deviation of 0.286 across two distinct values, none of them
    // answered — a coefficient that cannot mean anything, presented as though it did.
    const paired = checkins
      .map(c => ({ ...c, perceivedRecovery: answeredMorningScales(c).perceivedRecovery }))
      .filter(c => c.perceivedRecovery != null && readinessByDate.get(c.logDate) != null)
      .map(c => ({ x: readinessByDate.get(c.logDate)!, y: c.perceivedRecovery!, d: dayIndex(c.logDate) }))
    const points = paired.map(({ x, y }) => ({ x, y }))
    const buckets = bucketize(points, RECOVERY_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `You feel most recovered (perceived recovery ${worst.avg}/5, 1 = best) after ${worst.label} readiness nights, vs ${best.avg}/5 after ${best.label} nights.`,
      undefined, undefined,
      { points, control: paired.map(pt => pt.d) },
    )
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld }

  } else if (view === 'session-rpe') {
    const workoutSessions = await repo.getWorkoutSessionsFrom(userId, from90dDate)
    // Q-420. The sessions are already hydrated with their exercise and set logs, so deriving costs
    // nothing here — no extra query, and no stored column that could drift from the sets it came
    // from. A self-reported rating always wins; `source` travels with the point because the two are
    // different instruments on different scales (see `sessionEffort`), and a chart that draws them
    // as one line should at least be able to say which is which.
    const series = workoutSessions
      .filter(ws => ws.completedAt != null)
      .map(ws => {
        const effort = sessionEffort(ws.sessionRpe, ws.exercises.flatMap(e => e.sets.map(set => set.rpe)))
        if (!effort) return null
        // #3266: the active span, less any pause, as every other duration surface reads it.
        const durationMin = sessionActiveMin(ws.startedAt, ws.completedAt!, ws.pausedSec)
        // LA-21, owner-decided: a session left running is culled from statistics rather than clamped.
        // `sessionLoad` is `rpe × durationMin`, so one 14-hour row is a 10× point in a series that
        // feeds the acute:chronic ratio — and a ratio distorted upward reads as "you are training far
        // too hard", which is the direction that would change someone's programme.
        if (!isPlausibleSessionDuration(durationMin)) return null
        return {
          date: toAestDay(ws.startedAt, tz),
          sessionRpe: effort.rpe,
          sessionLoad: Math.round(effort.rpe * durationMin),
          source: effort.source,
        }
      })
      .filter((p): p is NonNullable<typeof p> => p != null)
      .sort((a, b) => a.date.localeCompare(b.date))
    const hasSufficientData = series.length >= 3
    const derived = series.filter(p => p.source === 'derived').length
    const insight = hasSufficientData
      ? `${series.length} sessions rated so far${derived > 0 ? ` (${derived} from set ratings)` : ''} — average effort ${(series.reduce((a, s) => a + s.sessionRpe, 0) / series.length).toFixed(1)}/10.`
      : 'Not enough rated sessions yet.'
    result = { view, insight, buckets: [], hasSufficientData, series }

  } else if (view === 'rest-adherence') {
    const [workoutSessions, styles] = await Promise.all([
      repo.getWorkoutSessionsFrom(userId, from90dDate),
      repo.listProgressionStyles(userId),
    ])
    const restSecByStyleSet = new Map<string, number>()
    for (const style of styles) {
      for (const s of style.sets) restSecByStyleSet.set(`${style.id}:${s.setNumber}`, s.restSec)
    }
    const baseline = buildExercise1rmBaseline(workoutSessions)
    const points: { x: number; y: number }[] = []
    const control: number[] = []
    for (const ws of workoutSessions) {
      // #2181: each set against the plan of its own day — the logged snapshot, the live style only
      // where a set has none. Owner-decided 2026-10-05; it re-buckets past sessions on purpose.
      const adherence = restAdherencePct(restAdherenceSets(ws.exercises, restSecByStyleSet))
      const meanPct = sessionMean1RmPct(ws, baseline)
      if (adherence == null || meanPct == null) continue
      points.push({ x: adherence, y: meanPct })
      control.push(dayIndex(toAestDay(ws.startedAt, tz)))
    }
    const buckets = bucketize(points, REST_ADHERENCE_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `Sessions with ${best.label} rest adherence average ${best.avg >= 0 ? '+' : ''}${best.avg}% vs baseline, vs ${worst.avg >= 0 ? '+' : ''}${worst.avg}% at ${worst.label}.`,
      undefined, undefined,
      { points, control },
    )

    // LB-98: the per-set pairs the Rest-vs-plan card needs, so it has a read path off the device.
    // Local-only data cannot be exercised in CI — the card renders its empty state in a browser and
    // ships owing a device check — and this is the swap that closes it.
    //
    // **These are the LOGGED columns only.** A later style edit would silently rewrite what
    // "prescribed" meant for every past set, so the card never reads the live style. The buckets
    // above read the same snapshot (#2181) but fall back to the live style where a set has none,
    // because only about half the window's sets carry one (measured below). The card needs no such
    // fallback: on the device it reads the snapshot from the local store, and these pairs have to
    // match that read.
    //
    // Only sets carrying both are emitted: `restByPrescription` discards the rest anyway (a
    // prescription of 0 is "no rest planned", not a target), so sending them would be payload for
    // nothing. Measured in production 2026-09-09: 442 of 841 sets in the 90-day window carry both.
    const restSetPairs: { plannedRestSec: number; restTimeSec: number }[] = []
    for (const ws of workoutSessions) {
      for (const ex of ws.exercises) {
        for (const set of ex.sets) {
          const planned = set.plannedRestSec
          const actual = set.restTimeSec
          if (typeof planned !== 'number' || !Number.isFinite(planned) || planned <= 0) continue
          if (typeof actual !== 'number' || !Number.isFinite(actual) || actual < 0) continue
          restSetPairs.push({ plannedRestSec: planned, restTimeSec: actual })
        }
      }
    }

    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld, restSets: restSetPairs }

  } else if (view === 'hrv-volume') {
    // Measured over production before it was built: overnight HRV → same-day tonnage r|t = +0.495,
    // p = 0.006, n = 30. Split at the median (48 ms), 4,376 kg mean tonnage below vs 5,799 kg above
    // — a 33 % difference. Night RHR points the same way (r = −0.491) but does not clear the trend
    // control (p|t = 0.079), so it is not offered as a metric here.
    //
    // Deliberately separate from `recovery-vs-strength`, which scores the same HRV against mean
    // 1RM-percent. Volume is where the response actually shows, and it is the stronger signal.
    //
    // Observation only. n = 30 does not survive Bonferroni across the ~60 pairs the review tested,
    // so nothing here feeds the prescription engine — re-measure at n ≥ 60 before automating on it.
    const [workoutSessions, bodyMetrics] = await Promise.all([
      repo.getWorkoutSessionsFrom(userId, from90dDate),
      repo.listBodyMetrics(userId, from90dIso, todayIso),
    ])
    // Percent-of-baseline, matching the sibling HRV view: a raw-ms bucket boundary is meaningless to
    // anyone but the user it was tuned on, and r is unchanged by the rescale.
    // #4275: the nights of the device in use, for the points and the baseline alike, so an earlier
    // device's nights are not scored against the new device's normal in the month after a switch.
    const hrvRows = rowsOfDeviceInUse(bodyMetrics, m => m.hrvMs, m => m.hrvSource)
    const hrvByDate = new Map(hrvRows.map(m => [m.date, m.hrvMs!]))
    // #4254: the normal of the device in use, never a pool of the ring's nights and Oura's, whose
    // HRVs sit at different levels. The same rule the HRV card's baseline follows.
    const hrvWindow = hrvRows.filter(m => m.date >= from28dIso).map(m => m.hrvMs!)
    const hrvBaseline = hrvWindow.length >= 5
      ? hrvWindow.reduce((a, v) => a + v, 0) / hrvWindow.length
      : null

    // One point per DAY, not per session — "same-day tonnage" is the day's total, and two sessions
    // on one date share the single overnight HRV reading that precedes them.
    const tonnesByDate = new Map<string, number>()
    for (const ws of workoutSessions) {
      const date = toAestDay(ws.startedAt, tz)
      const kg = ws.exercises.reduce((sum, ex) => sum + (ex.volume ?? 0), 0)
      if (kg <= 0) continue
      tonnesByDate.set(date, (tonnesByDate.get(date) ?? 0) + kg / 1000)
    }

    const points: { x: number; y: number }[] = []
    const control: number[] = []
    if (hrvBaseline != null) {
      for (const [date, tonnes] of tonnesByDate) {
        const hrv = hrvByDate.get(date)
        if (hrv == null) continue
        points.push({ x: (hrv / hrvBaseline) * 100, y: parseFloat(tonnes.toFixed(2)) })
        control.push(dayIndex(date))
      }
    }
    const buckets = bucketize(points, PCT_BASELINE_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `You lift ${best.avg} t on days your overnight HRV is ${best.label} baseline, vs ${worst.avg} t at ${worst.label}.`,
      undefined,
      { insufficient: 'Log workouts on days with recorded sleep to unlock this.' },
      { points, control },
    )
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld }

  } else if (view === 'recovery-vs-strength') {
    const [workoutSessions, bodyMetrics, ouraDaily, ringSummaries] = await Promise.all([
      repo.getWorkoutSessionsFrom(userId, from90dDate),
      repo.listBodyMetrics(userId, from90dIso, todayIso),
      repo.getOuraDaily(userId, from90dIso, todayIso),
      repo.getOuraDailySummary(userId, from90dIso, todayIso),
    ])
    const baseline = buildExercise1rmBaseline(workoutSessions)

    const points: { x: number; y: number }[] = []
    const control: number[] = []
    let buckets: CorrelationBucket[]
    let insight: string
    let hasSufficientData: boolean
    let stats: CorrelationStats | undefined
    let withheld: WithheldReason | undefined

    if (metric === 'temp') {
      // #4254: the night's temperature in the generic shape, as readiness reads it: the ring's summary
      // where it has one, else the cloud source's deviation (`DailyTemperatureDeviation`). It used to
      // read `oura_daily` alone, which left the ring's nights out.
      // The mix of ring and cloud deviations is intentional: the ring wins on a night with both, as in readiness.
      const tempByDate = new Map<string, number>(ouraTemperatureDeviations(ouraDaily).filter(t => !t.superseded).map(t => [t.date, t.deviationC]))
      for (const r of ringSummaries) if (r.tempDevC != null) tempByDate.set(r.date, r.tempDevC)
      for (const ws of workoutSessions) {
        const date = toAestDay(ws.startedAt, tz)
        const temp = tempByDate.get(date)
        const meanPct = sessionMean1RmPct(ws, baseline)
        if (temp == null || meanPct == null) continue
        points.push({ x: temp, y: meanPct })
        control.push(dayIndex(date))
      }
      buckets = bucketize(points, TEMP_BUCKETS)
      ;({ insight, hasSufficientData, stats, withheld } = correlationInsight(
        buckets,
        (best, worst) => `Lifts average ${best.avg >= 0 ? '+' : ''}${best.avg}% at ${best.label} body temperature vs ${worst.avg >= 0 ? '+' : ''}${worst.avg}% at ${worst.label}.`,
        undefined, undefined,
        { points, control },
      ))
    } else {
      const field = metric === 'rhr' ? 'restingHeartRate' : 'hrvMs'
      // #4328: the nights of the device in use, as `hrv-volume` above does (#4254, #4275). Pooling
      // devices put two insights on different HRV baselines in the month after a switch.
      const deviceRows = metric === 'rhr'
        ? rowsOfDeviceInUse(bodyMetrics, m => m.restingHeartRate, m => m.restingHeartRateSource)
        : rowsOfDeviceInUse(bodyMetrics, m => m.hrvMs, m => m.hrvSource)
      const valueByDate = new Map(deviceRows.map(m => [m.date, m[field] ?? null]))
      const baselineWindow = deviceRows.filter(m => m.date >= from28dIso && m[field] != null).map(m => m[field] as number)
      const metricBaseline = baselineWindow.length >= 5
        ? baselineWindow.reduce((a, v) => a + v, 0) / baselineWindow.length
        : null
      if (metricBaseline != null) {
        for (const ws of workoutSessions) {
          const date = toAestDay(ws.startedAt, tz)
          const value = valueByDate.get(date)
          const meanPct = sessionMean1RmPct(ws, baseline)
          if (value == null || meanPct == null) continue
          points.push({ x: (value / metricBaseline) * 100, y: meanPct })
          control.push(dayIndex(date))
        }
      }
      buckets = bucketize(points, PCT_BASELINE_BUCKETS)
      const metricLabel = metric === 'rhr' ? 'RHR' : 'HRV'
      ;({ insight, hasSufficientData, stats, withheld } = correlationInsight(
        buckets,
        (best, worst) => `Lifts average ${best.avg >= 0 ? '+' : ''}${best.avg}% when ${metricLabel} is ${best.label} baseline vs ${worst.avg >= 0 ? '+' : ''}${worst.avg}% at ${worst.label}.`,
        undefined, undefined,
        { points, control },
      ))
    }
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld }

  } else if (view === 'meal-timing') {
    const [mealTimes, sleepSessions] = await Promise.all([
      repo.listLatestMealTimes(userId, from90dIso, todayIso),
      repo.listSleepSessions(userId, from90dIso, todayIso),
    ])
    const mealByDate = new Map(mealTimes.map(m => [m.date, new Date(m.latestLoggedAt)]))
    const points: { x: number; y: number }[] = []
    const control: number[] = []
    // Nights, not rows (Q-76) — an evening nap's `sleepStart` sits minutes after dinner and carries
    // its own efficiency, which is the single strongest way to manufacture a "late meal ruins your
    // sleep" gradient out of nothing.
    for (const sleep of nightsWithDuration(nightSessions(sleepSessions, tz))) {
      if (sleep.efficiency == null) continue
      const prevDate = shiftDateStr(toAestDay(sleep.sleepStart, tz), -1)
      const candidates = [mealByDate.get(sleep.date), mealByDate.get(prevDate)].filter((d): d is Date => d != null)
      const lastMeal = candidates
        .filter(d => d.getTime() <= sleep.sleepStart.getTime())
        .sort((a, b) => b.getTime() - a.getTime())[0]
      if (!lastMeal) continue
      const minutesBefore = (sleep.sleepStart.getTime() - lastMeal.getTime()) / 60_000
      if (minutesBefore > 12 * 60) continue
      points.push({ x: minutesBefore, y: sleep.efficiency })
      control.push(dayIndex(sleep.date))
    }
    const buckets = bucketize(points, MEAL_TIMING_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `Sleep efficiency averages ${best.avg}% when your last meal is ${best.label} before bed, vs ${worst.avg}% at ${worst.label}.`,
      undefined, undefined,
      { points, control },
    )
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld }

  } else if (view === 'bedtime-sleep') {
    // Measured over production before it was built: bedtime → sleep duration is the strongest
    // relationship in the whole dataset (r|t = −0.534, p < 0.001, n = 52), a slope of −0.70 h of
    // sleep per hour later to bed, and the wake time does not compensate. It is also the only
    // finding here that survives Bonferroni across the ~60 pairs that were tested.
    //
    // ⚠ x MUST be minutes-from-noon, never a clock hour. Bedtimes wrap at midnight, so a raw hour
    // puts 00:30 (0.5) below 22:30 (22.5) and inverts the whole scale — that coding yields r = +0.75
    // against efficiency and reads as "later bedtime → better sleep", the opposite of the truth, at
    // high apparent significance. `minutesFromNoon` exists precisely for this.
    const sleepSessions = await repo.listSleepSessions(userId, from90dIso, todayIso)
    const points: { x: number; y: number }[] = []
    const control: number[] = []
    for (const night of nightsWithDuration(nightSessions(sleepSessions, tz))) {
      if (night.durationHours == null) continue
      points.push({ x: minutesFromNoon(night.sleepStart.toISOString(), tz), y: night.durationHours })
      control.push(dayIndex(night.date))
    }
    const buckets = bucketize(points, BEDTIME_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `You sleep ${best.avg} h on nights you're in bed ${best.label}, vs ${worst.avg} h ${worst.label}.`,
      undefined,
      { insufficient: 'Not enough nights recorded yet to compare bedtimes.' },
      { points, control },
    )
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld }

  } else if (view === 'energy-balance') {
    const [workoutSessions, bodyMetrics] = await Promise.all([
      repo.getWorkoutSessionsFrom(userId, from90dDate),
      repo.listBodyMetrics(userId, from90dIso, todayIso),
    ])
    const baseline = buildExercise1rmBaseline(workoutSessions)
    // Counted intake (#2863) on days the user marked food logging finished, against a device active
    // kcal reading. A day missing either is skipped, never read as zero.
    const dates = bodyMetrics.map(m => m.date).sort()
    // #4532. The reads below that fall back to a lesser answer when they fail, named so the answer can
    // say so. A lost check-ins read changes which days count as finished, a lost estimate or
    // completeness read changes what was eaten on them: the chart's median moves with no other sign.
    // Every other read in this view is loud (a failure is a 500).
    const failed = new Set<string>()
    const [foodSummary, dayCheckins] = await Promise.all([
      repo.listFoodLogsSummary(userId, from90dIso, todayIso),
      repo.listDayCheckins(userId, from90dIso, todayIso, 'evening')
        .catch(() => { failed.add(READ.checkIns); return [] as Awaited<ReturnType<typeof repo.listDayCheckins>> }),
    ])
    const loggedByDate = new Map(foodSummary.map(r => [r.date, r.calories]))
    const allDates = [...new Set([...dates, ...loggedByDate.keys()])].sort()
    const [estimatesByDate, { complete }] = await Promise.all([
      countedEstimatesForRange(repo, userId, allDates, sharedEstimateReads(repo, userId), read => { failed.add(read) }),
      foodLoggingCoverage(repo, userId, from90dIso, todayIso,
        dayCheckins.filter(c => c.foodLoggingCompletedAt != null).map(c => c.logDate),
        () => { failed.add(READ.loggingCompleteness) }),
    ])
    const balanceByDate = energyBalanceByDay(bodyMetrics.map(m => {
      const logged = loggedByDate.get(m.date)
      const estimates = estimatesByDate.get(m.date) ?? []
      return {
        date: m.date,
        intakeKcal: logged == null && estimates.length === 0 ? null
          : countedIntakeKcal({ loggedKcal: logged ?? 0, estimates }),
        activeCalories: m.activeCalories,
        loggingComplete: complete.has(m.date),
      }
    }))
    const median = medianOfValues([...balanceByDate.values()])

    const points: { x: number; y: number }[] = []
    const control: number[] = []
    if (median != null) {
      for (const ws of workoutSessions) {
        const date = toAestDay(ws.startedAt, tz)
        const balance = balanceByDate.get(date)
        const meanPct = sessionMean1RmPct(ws, baseline)
        if (balance == null || meanPct == null) continue
        points.push({ x: balance - median, y: meanPct })
        control.push(dayIndex(date))
      }
    }
    const buckets = bucketize(points, ENERGY_BALANCE_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `Your lifts average ${best.avg >= 0 ? '+' : ''}${best.avg}% vs baseline on days you eat ${best.label} kcal vs your usual, compared with ${worst.avg >= 0 ? '+' : ''}${worst.avg}% at ${worst.label}.`,
      undefined,
      { insufficient: 'Log food and workouts on the same days to unlock this.' },
      { points, control },
    )
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld, ...(failed.size > 0 ? { degraded: [...failed].sort() } : {}) }

  } else if (view === 'soreness-volume') {
    const [workoutSessions, checkins] = await Promise.all([
      repo.getWorkoutSessionsFrom(userId, from90dDate),
      repo.listDayCheckins(userId, from90dIso, todayIso, 'morning'),
    ])
    const points = sorenessVsVolumePoints(workoutSessions, checkins, tz)
    const buckets = bucketize(points, MUSCLE_VOLUME_BUCKETS)
    const { insight, hasSufficientData, stats, withheld } = correlationInsight(
      buckets,
      (best, worst) => `Muscles you train with ${best.label} are sore next morning ${best.avg}% of the time, vs ${worst.avg}% at ${worst.label}.`,
      undefined,
      { insufficient: 'Log workouts and morning check-ins to unlock this.' },
      // No control: sorenessVsVolumePoints returns bare pairs with no date attached, so the
      // calendar confounder cannot be tested for this view yet. Significance still applies.
      { points },
    )
    result = { view, insight, buckets: toBucketResponse(buckets), hasSufficientData, stats, withheld }

  } else {
    return NextResponse.json({ error: 'Invalid view' }, { status: 400 })
  }

  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export const GET = withNoStore(getHandler)
