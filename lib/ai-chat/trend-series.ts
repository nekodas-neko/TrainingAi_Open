/**
 * #4412 item 2. The series a person asks the Coach to chart (a weekly average of weight, a weekly
 * volume total, a week of calories in against out), computed here in code so the chart shows the
 * server's numbers under the server's dates rather than a mean the model typed.
 *
 * One read, one chartable series: `{ metric, unit, bucket, rows }`, each row a `date` (the day, or the
 * bucket's first day in the user's timezone; for months also a `period` `yyyy-MM`), the value under a
 * field that says what it is, and `daysWithData` so a thin week shows. A bucket with no data has a null
 * value, never zero. Oldest first. The current, unfinished bucket is included and marked `partial`.
 *
 * **No figure is computed here that the app already computes.** Each metric's day values come from the
 * function the screen reads (listed in `docs/module-map.md`, "A Coach trend series"); this file only
 * groups them into buckets and takes the mean or the sum. Volume is `summarizePeriod`, the helper the
 * month-versus-month read uses; calories eaten are `countedNutritionByDay` (lib/health/counted-nutrition.ts), the weekly summary's own
 * count; burned and in-against-out are `computeEnergyBalance` for each day, the one balance every screen
 * shows (so the range is short, `MAX_BURN_DAYS`).
 */
import { z } from 'zod'
import { formatInTimeZone } from 'date-fns-tz'
import type { WorkoutRepository } from '@/lib/data/repository'
import { summarizePeriod } from './period-comparison'
import {
  dateStrMidnightInTz, normalizeDateParamIso, shiftDateStr, weekStartForDay,
} from '@trainingai/shared/date-utils'
import { mean, roundTo } from '@trainingai/shared/stats'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { nightsWithDuration } from '@trainingai/shared/health/partial-night'
import { dayStepCountsByDate } from '@trainingai/shared/health/activity-steps'
import { liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { dailyProteinG } from '@trainingai/shared/health/daily-protein'
import { macroKcal, macroShares } from '@trainingai/shared/nutrition/macro-energy'
import { errorLog } from '@trainingai/shared/logger'
import { createTurnEnergy, EnergyCapReached, EnergyReadFailed, ENERGY_IN_FLIGHT, type TurnEnergy } from './turn-energy'
import { countedNutritionByDay } from '@/lib/health/counted-nutrition'

export const TREND_BUCKETS = ['day', 'week', 'month'] as const
export type TrendBucket = (typeof TREND_BUCKETS)[number]

/** Longest range, in days, a call may cover. One row per day at most, so at most 180 rows. */
export const MAX_TREND_DAYS = 180
/** Burned and in-against-out cost a full energy balance per day, so they read a short range. */
export const MAX_BURN_DAYS = 14
/** A split by muscle group is one row per muscle per week, so it reads 12 weeks at most. */
export const MAX_MUSCLE_DAYS = 84

/** The nutrition conversation's metrics: what it can chart without reading training. */
export const NUTRITION_TREND_METRICS = [
  'calories_eaten', 'calories_burned', 'eaten_vs_burned', 'protein', 'protein_share',
] as const
export const TREND_METRICS = [
  'weight', 'sleep_duration', 'hrv', 'resting_hr', 'readiness',
  'training_volume', 'steps',
  ...NUTRITION_TREND_METRICS,
] as const
export type TrendMetric = (typeof TREND_METRICS)[number]

type Kind = 'mean' | 'sum'
interface Reading { field: string; kind: Kind; digits: number }
interface MetricSpec {
  unit: string
  readings: Reading[]
  /** The longest range this metric may read, when shorter than the general limit. */
  maxDays?: number
  /** Read one day at a time (a full energy balance per day), so only the day bucket and a short range. */
  dayOnly?: boolean
}

const METRICS: Record<TrendMetric, MetricSpec> = {
  weight: { unit: 'kg', readings: [{ field: 'avgWeightKg', kind: 'mean', digits: 1 }] },
  sleep_duration: { unit: 'h', readings: [{ field: 'avgSleepHours', kind: 'mean', digits: 1 }] },
  hrv: { unit: 'ms', readings: [{ field: 'avgHrvMs', kind: 'mean', digits: 1 }] },
  resting_hr: { unit: 'bpm', readings: [{ field: 'avgRestingHrBpm', kind: 'mean', digits: 1 }] },
  readiness: { unit: 'score', readings: [{ field: 'avgReadiness', kind: 'mean', digits: 1 }] },
  training_volume: { unit: 'kg', readings: [{ field: 'totalVolumeKg', kind: 'sum', digits: 0 }] },
  steps: { unit: 'steps', readings: [{ field: 'totalSteps', kind: 'sum', digits: 0 }] },
  calories_eaten: { unit: 'kcal', readings: [{ field: 'totalEatenKcal', kind: 'sum', digits: 0 }] },
  calories_burned: { unit: 'kcal', readings: [{ field: 'burnedKcal', kind: 'sum', digits: 0 }], maxDays: MAX_BURN_DAYS, dayOnly: true },
  eaten_vs_burned: {
    unit: 'kcal', maxDays: MAX_BURN_DAYS, dayOnly: true,
    readings: [{ field: 'eatenKcal', kind: 'sum', digits: 0 }, { field: 'burnedKcal', kind: 'sum', digits: 0 }],
  },
  protein: { unit: 'g', readings: [{ field: 'avgProteinG', kind: 'mean', digits: 1 }] },
  protein_share: { unit: '%', readings: [{ field: 'proteinSharePct', kind: 'mean', digits: 1 }] },
}

export const trendSeriesInput = (metrics: readonly TrendMetric[] = TREND_METRICS) => z.object({
  metric: z.enum(metrics as [TrendMetric, ...TrendMetric[]]),
  bucket: z.enum(TREND_BUCKETS).describe('Monday-to-Sunday weeks, calendar months'),
  days: z.number().int().min(1).max(MAX_TREND_DAYS).nullable()
    .describe(`Days back from today, ${MAX_TREND_DAYS} at most; a week or month bucket starts at the Monday or 1st on or before the range start; the last is cut at the range end (partial). null = 28 for day, 84 week, 180 month; 14 (also the most) for calories_burned and eaten_vs_burned. Ignored with both dates`),
  fromDate: z.string().nullable().describe('YYYY-MM-DD, with fromDate and toDate instead of days; null otherwise'),
  toDate: z.string().nullable().describe('YYYY-MM-DD; null = today'),
  byMuscle: z.boolean().nullable().describe('training_volume by week only: one row per muscle group per week; null = whole body'),
})
export type TrendSeriesInput = z.infer<ReturnType<typeof trendSeriesInput>>

export interface TrendRow {
  date: string
  period?: string
  muscleName?: string
  partial: boolean
  daysWithData: number
  [field: string]: string | number | boolean | null | undefined
}
export type TrendSeriesResult =
  | { metric: TrendMetric; unit: string; bucket: TrendBucket; rows: TrendRow[]; note?: string }
  | { error: string }

const DEFAULT_DAYS: Record<TrendBucket, number> = { day: 28, week: 84, month: 180 }

/** The first day of the bucket a day falls in: the day, its Monday, or the first of its month. */
export function bucketStart(day: string, bucket: TrendBucket): string {
  if (bucket === 'day') return day
  if (bucket === 'week') return weekStartForDay(day)
  return `${day.slice(0, 7)}-01`
}

function nextBucketStart(start: string, bucket: TrendBucket): string {
  if (bucket === 'day') return shiftDateStr(start, 1)
  if (bucket === 'week') return shiftDateStr(start, 7)
  const y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7))
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

/** Bucket starts from the one holding `from` to the one holding `to`, oldest first. */
export function bucketStarts(from: string, to: string, bucket: TrendBucket): string[] {
  const out: string[] = []
  for (let s = bucketStart(from, bucket); s <= to; s = nextBucketStart(s, bucket)) out.push(s)
  return out
}

const isDay = (s: string | null | undefined): s is string => !!s && normalizeDateParamIso(s) !== null

/** The days a call covers, or the sentence saying why it cannot. */
export function resolveWindow(
  input: Pick<TrendSeriesInput, 'bucket' | 'days' | 'fromDate' | 'toDate'>, todayIso: string, maxDays: number, defaultDays: number = DEFAULT_DAYS[input.bucket],
): { from: string; to: string } | { error: string } {
  let from: string, to: string
  if (input.fromDate != null) {
    const f = normalizeDateParamIso(input.fromDate)
    const t = input.toDate == null ? todayIso : normalizeDateParamIso(input.toDate)
    if (!f || !t) return { error: 'fromDate and toDate must be real days, YYYY-MM-DD.' }
    from = f; to = t
  } else {
    if (input.toDate != null) return { error: 'toDate needs fromDate; use days for a range back from today.' }
    to = todayIso
    from = shiftDateStr(todayIso, -((input.days ?? defaultDays) - 1))
  }
  if (to < from) return { error: 'fromDate is after toDate.' }
  if (to > todayIso) return { error: 'The range cannot end after today.' }
  const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  if (span > maxDays) return { error: `That range is ${span} days; this metric reads at most ${maxDays}. Ask for a shorter range.` }
  return { from, to }
}

/** One day's value per date, for the metrics that are a reading of the day. */
type DayValues = Map<string, number>
interface Ctx { repo: WorkoutRepository; userId: string; tz: string; todayIso: string; from: string; to: string; energy: TurnEnergy }

async function dayValues(metric: TrendMetric, c: Ctx): Promise<Record<string, DayValues>> {
  const { repo, userId, tz, from, to } = c
  const one = (field: string, m: Map<string, number>) => ({ [field]: m })
  const numeric = <T extends { date: string }>(rows: T[], pick: (r: T) => number | null | undefined, floor = Number.NEGATIVE_INFINITY): DayValues =>
    new Map(rows.flatMap(r => { const v = pick(r); return typeof v === 'number' && Number.isFinite(v) && v > floor ? [[r.date, v] as const] : [] }))
  // A weight, HRV or resting heart rate of 0 is no reading (`latest-weight.ts` ignores it too), so it is not averaged in.
  const reading = <T extends { date: string }>(rows: T[], pick: (r: T) => number | null | undefined) => numeric(rows, pick, 0)
  switch (metric) {
    case 'weight':
      return one('avgWeightKg', reading(await repo.listBodyMetrics(userId, from, to), r => r.weightKg))
    case 'hrv':
      return one('avgHrvMs', reading(await repo.listBodyMetrics(userId, from, to), r => r.hrvMs))
    case 'resting_hr':
      return one('avgRestingHrBpm', reading(await repo.listBodyMetrics(userId, from, to), r => r.restingHeartRate))
    case 'steps': {
      const [metrics, activities] = await Promise.all([
        repo.listBodyMetrics(userId, from, to), repo.listActivityLogs(userId, from, to),
      ])
      return one('totalSteps', dayStepCountsByDate(metrics, activities))
    }
    case 'sleep_duration': {
      // One night per date, the app's own (`nightSessions`); a night the person marked partial has no duration to count.
      const nights = nightsWithDuration(nightSessions(await repo.listSleepSessions(userId, from, to), tz))
      return one('avgSleepHours', numeric(nights, n => n.durationHours))
    }
    case 'readiness':
      return one('avgReadiness', new Map(liveReadinessByDayOnCurrentScale(await repo.getOuraDailyDerived(userId, from, to))))
    case 'calories_eaten': {
      const failedReads = new Set<string>()
      const days = await countedNutritionByDay(repo, userId, from, to, read => { failedReads.add(read) })
      // A failed estimate read leaves a day that holds only an estimate reading 0 or short: an error, not a figure.
      if (failedReads.size > 0) throw new Error(`calories eaten read failed: ${[...failedReads].join(', ')}`)
      return one('totalEatenKcal', new Map([...days].map(([d, v]) => [d, v.calories])))
    }
    case 'protein': {
      const [days, logged, metrics] = await Promise.all([
        countedNutritionByDay(repo, userId, from, to), loggedFoodDates(repo, userId, from, to), repo.listBodyMetrics(userId, from, to),
      ])
      const imported = new Map(metrics.map(m => [m.date, m.proteinG]))
      const dates = new Set([...days.keys(), ...imported.keys()])
      // A day whose food is only a calorie estimate has no protein figure: the estimate carries no macros, so it is no 0 g.
      return one('avgProteinG', numeric([...dates].map(date => ({ date })), r => dailyProteinG(logged.has(r.date) ? days.get(r.date)?.proteinG : undefined, imported.get(r.date))))
    }
    case 'protein_share': {
      const [days, logged] = await Promise.all([countedNutritionByDay(repo, userId, from, to), loggedFoodDates(repo, userId, from, to)])
      // The app's own split (`macroShares`, the Energy card's): protein's share of the calories the macros account for.
      return one('proteinSharePct', numeric([...days.values()].filter(d => logged.has(d.date)), d => macroKcal(d).total > 0 ? macroShares(d).protein * 100 : null))
    }
    case 'calories_burned':
    case 'eaten_vs_burned': {
      // The balance every screen shows, one day at a time, through the turn's shared reader (#4496): a day
      // another tool already read is not read again, and at most a few balances run at once across the turn.
      const days: string[] = []
      for (let d = from; d <= to; d = shiftDateStr(d, 1)) days.push(d)
      const eaten: DayValues = new Map(), burned: DayValues = new Map()
      // Never a partial series: past the turn's cap the call is refused whole, before any day is read.
      const over = c.energy.capMessage(days)
      if (over) throw new EnergyCapReached(over)
      // A few days at a time, and no further once one fails: while the database is failing a trend stops
      // at its first failed days instead of starting all fourteen. Each group settles before an error is
      // raised, so no read is left running behind a refused call.
      for (let i = 0; i < days.length; i += ENERGY_IN_FLIGHT) {
        const settled = await Promise.allSettled(days.slice(i, i + ENERGY_IN_FLIGHT).map(async day => {
          const { balance } = await c.energy.energyFor(day)
          if (!balance) return
          eaten.set(day, Math.round(balance.intakeKcal))
          burned.set(day, Math.round(balance.expenditureKcal))
        }))
        // A balance that lost a read rejects; here that is an error, not "nothing logged".
        const lost = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
        // Another call used up the allowance between two groups: say what this series still needs, not one day.
        if (lost?.reason instanceof EnergyCapReached) throw new EnergyCapReached(c.energy.capMessage(days) ?? lost.reason.message)
        if (lost) throw lost.reason
      }
      return metric === 'calories_burned' ? { burnedKcal: burned } : { eatenKcal: eaten, burnedKcal: burned }
    }
    default:
      return {}
  }
}

/** A bucket is partial while it is still running (it reaches today) and when the range ends before its last day. */
function rowFor(start: string, bucket: TrendBucket, todayIso: string, to: string): TrendRow {
  const end = shiftDateStr(nextBucketStart(start, bucket), -1)
  return { date: start, ...(bucket === 'month' ? { period: start.slice(0, 7) } : {}), partial: end >= todayIso || to < end, daysWithData: 0 }
}

/** The days with food logged in the app (not only a counted estimate). */
async function loggedFoodDates(repo: WorkoutRepository, userId: string, from: string, to: string): Promise<Set<string>> {
  return new Set((await repo.listFoodLogsSummary(userId, from, to)).map(r => r.date))
}

/** Mean or sum of a field's day values per bucket; a bucket with none is null. `daysWithData` is the most days any field had. */
export function bucketDayValues(
  values: Record<string, DayValues>, readings: Reading[], bucket: TrendBucket, from: string, to: string, todayIso: string,
): TrendRow[] {
  return bucketStarts(from, to, bucket).map(start => {
    const row = rowFor(start, bucket, todayIso, to)
    const end = shiftDateStr(nextBucketStart(start, bucket), -1)
    for (const r of readings) {
      const inBucket: number[] = []
      for (const [day, v] of values[r.field] ?? []) if (day >= start && day <= end && day >= from && day <= to) inBucket.push(v)
      row.daysWithData = Math.max(row.daysWithData, inBucket.length)
      const total = r.kind === 'sum' ? (inBucket.length ? inBucket.reduce((a, b) => a + b, 0) : null) : mean(inBucket)
      row[r.field] = total == null ? null : roundTo(total, r.digits)
    }
    return row
  })
}

/** Training volume per bucket: `summarizePeriod`, the sum the month-versus-month read uses, over each bucket's local days. */
async function volumeRows(c: Ctx, bucket: TrendBucket): Promise<TrendRow[]> {
  const { repo, userId, tz, todayIso, from, to } = c
  const starts = bucketStarts(from, to, bucket)
  const sessions = await repo.getWorkoutSessionsFrom(userId, dateStrMidnightInTz(starts[0], tz))
  return starts.map(start => {
    const next = nextBucketStart(start, bucket)
    // Never past the range's last day, as every other metric treats it.
    const lo = dateStrMidnightInTz(start, tz), hi = dateStrMidnightInTz(next <= shiftDateStr(to, 1) ? next : shiftDateStr(to, 1), tz)
    const inBucket = sessions.filter(s => s.startedAt >= lo && s.startedAt < hi && s.exercises.length > 0)
    const row = rowFor(start, bucket, todayIso, to)
    row.daysWithData = new Set(inBucket.map(s => formatInTimeZone(s.startedAt, tz, 'yyyy-MM-dd'))).size
    row.totalVolumeKg = inBucket.length ? summarizePeriod(sessions, lo, hi).totalVolumeKg : null
    return row
  })
}

/** Weekly volume per muscle group: the query the muscle tonnage trend draws, weeks anchored on the Monday. */
async function muscleVolumeRows(c: Ctx): Promise<TrendRow[]> {
  const { repo, userId, tz, todayIso, from, to } = c
  const starts = bucketStarts(from, to, 'week')
  const found = await repo.getMuscleTonnageByWeek(userId, starts[0], to, tz)
  const totals = new Map<string, Map<string, number>>()
  for (const r of found) {
    const byWeek = totals.get(r.muscle) ?? new Map<string, number>()
    byWeek.set(r.weekStart, (byWeek.get(r.weekStart) ?? 0) + r.tonnageKg)
    totals.set(r.muscle, byWeek)
  }
  const muscles = [...totals.keys()].sort()
  return starts.flatMap(start => muscles.map(muscleName => {
    const v = totals.get(muscleName)?.get(start)
    const row = rowFor(start, 'week', todayIso, to)
    row.muscleName = muscleName
    // The query returns a week's tonnage per muscle, not the days it was trained on, so this is 1 or 0: the tool text says so.
    row.daysWithData = v == null ? 0 : 1
    row.totalVolumeKg = v == null ? null : Math.round(v)
    return row
  }))
}

/** The metric's series for the signed-in person. Never throws: bad input and a failed read both answer `{ error }`. */
export async function trendSeries(
  repo: WorkoutRepository, userId: string, tz: string, todayIso: string, input: TrendSeriesInput,
  energy: TurnEnergy = createTurnEnergy(repo, userId, tz),
): Promise<TrendSeriesResult> {
  // A failed read is an error the model can say in words, never an exception: the SDK would hand it the SQL and the person's id.
  try {
    return await readSeries(repo, userId, tz, todayIso, input, energy)
  } catch (err) {
    // The turn's cap is an answer the model can act on, not a failed read: no log, and the sentence says how many days remain.
    if (err instanceof EnergyCapReached) return { error: err.message }
    // The turn's energy reader has already logged a balance that lost a read, once per read.
    if (!(err instanceof EnergyReadFailed)) errorLog(err, '[trend-series] read failed')
    return { error: 'Could not read that series just now.' }
  }
}

async function readSeries(
  repo: WorkoutRepository, userId: string, tz: string, todayIso: string, input: TrendSeriesInput, energy: TurnEnergy,
): Promise<TrendSeriesResult> {
  const spec = METRICS[input.metric]
  if (!spec) return { error: `Unknown metric "${String(input.metric)}".` }
  if (spec.dayOnly && input.bucket !== 'day') {
    return { error: `${input.metric} is read one day at a time; use bucket "day" and at most ${spec.maxDays ?? MAX_BURN_DAYS} days.` }
  }
  if (input.byMuscle && (input.metric !== 'training_volume' || input.bucket !== 'week')) {
    return { error: 'byMuscle is for training_volume with bucket "week".' }
  }
  if ((input.fromDate != null && !isDay(input.fromDate)) || (input.toDate != null && !isDay(input.toDate))) {
    return { error: 'fromDate and toDate must be real days, YYYY-MM-DD.' }
  }
  const win = resolveWindow(input, todayIso, input.byMuscle ? MAX_MUSCLE_DAYS : spec.maxDays ?? MAX_TREND_DAYS, spec.maxDays ?? DEFAULT_DAYS[input.bucket])
  if ('error' in win) return win
  // The first bucket is whole: the range starts at its first day, which is at most a week (a month) earlier than asked.
  const ctx: Ctx = { repo, userId, tz, todayIso, from: bucketStart(win.from, input.bucket), to: win.to, energy }
  let rows: TrendRow[]
  if (input.metric === 'training_volume') {
    rows = input.byMuscle ? await muscleVolumeRows(ctx) : await volumeRows(ctx, input.bucket)
  } else {
    rows = bucketDayValues(await dayValues(input.metric, ctx), spec.readings, input.bucket, ctx.from, ctx.to, todayIso)
  }
  const partial = rows.some(r => r.partial)
  return {
    metric: input.metric, unit: spec.unit, bucket: input.bucket, rows,
    ...(partial ? { note: 'The last row is still in progress (partial: true), so its figure will change.' } : {}),
  }
}
