import { formatDistanceKm } from '../format/units'
import { formatPaceValue } from '../health/vdot'

/**
 * Run pace planner (#4816): the arithmetic between a distance, a time, a pace and a speed, the split table, and
 * the slower-start option. Pure and unit-free in its inputs (kilometres and seconds); a mile is a display unit
 * only, so the same plan reads in either. Nothing here is a prediction or a prescription: it is multiplication.
 * Nonsense (zero, negative, not finite, a pace no one runs, a distance outside the limits) answers null.
 */
export const KM_PER_MILE = 1.609344
/** Faster than this is 30 km/h, beyond a sprint held for a distance: a typo, not a goal. */
export const MIN_PLAN_PACE_SEC_PER_KM = 120
/** Slower than an hour a kilometre is not a run. */
export const MAX_PLAN_PACE_SEC_PER_KM = 3600
export const MIN_PLAN_DISTANCE_KM = 0.1
/** Up to 100 km, so a split table is never more than 100 rows in kilometres or 63 in miles. */
export const MAX_PLAN_DISTANCE_KM = 100
/** The most the first half may be slower than the second, in whole seconds a unit. */
export const MAX_SLOWER_START_SEC = 30

export type PaceUnit = 'km' | 'mi'
export const unitLengthKm = (unit: PaceUnit): number => (unit === 'mi' ? KM_PER_MILE : 1)
export const unitWord = (unit: PaceUnit): string => (unit === 'mi' ? 'mile' : 'km')

/** The one figure the person gives with the distance. */
export type GivenFigure = { kind: 'time'; sec: number } | { kind: 'pace'; secPerKm: number } | { kind: 'speed'; kmh: number }

export type PaceFigures = { distanceKm: number; timeSec: number; paceSecPerKm: number; speedKmh: number }

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** Distance with one of time, pace or speed gives the other two; null when anything is not a usable figure. */
export function solvePace(distanceKm: number, given: GivenFigure): PaceFigures | null {
  if (!positive(distanceKm) || distanceKm < MIN_PLAN_DISTANCE_KM || distanceKm > MAX_PLAN_DISTANCE_KM) return null
  let paceSecPerKm: number
  if (given.kind === 'time') {
    if (!positive(given.sec)) return null
    paceSecPerKm = given.sec / distanceKm
  } else if (given.kind === 'pace') {
    if (!positive(given.secPerKm)) return null
    paceSecPerKm = given.secPerKm
  } else {
    if (!positive(given.kmh)) return null
    paceSecPerKm = 3600 / given.kmh
  }
  if (!Number.isFinite(paceSecPerKm) || paceSecPerKm < MIN_PLAN_PACE_SEC_PER_KM || paceSecPerKm > MAX_PLAN_PACE_SEC_PER_KM) return null
  return { distanceKm, timeSec: paceSecPerKm * distanceKm, paceSecPerKm, speedKmh: 3600 / paceSecPerKm }
}

/**
 * A typed clock: "m:ss", "h:mm:ss", or a whole number of minutes. Seconds (and minutes after an hour) are under
 * 60. Null for anything else, and for zero.
 */
export function parseClock(text: string): number | null {
  const value = text.trim()
  if (/^\d{1,3}$/.test(value)) {
    const sec = Number(value) * 60
    return sec > 0 ? sec : null
  }
  const parts = value.split(':')
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null
  const numbers = parts.map(Number)
  const secs = numbers[numbers.length - 1]
  const mins = numbers[numbers.length - 2]
  const hours = numbers.length === 3 ? numbers[0] : 0
  if (secs > 59 || (numbers.length === 3 && mins > 59) || mins > 999 || hours > 999) return null
  const total = hours * 3600 + mins * 60 + secs
  return total > 0 ? total : null
}

/** A time as `52:00`, or `1:05:30` from an hour; the total is rounded before it is split. */
export function formatClockTime(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec < 0) return '—'
  const total = Math.round(totalSec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

/** A pace per kilometre read per mile, in seconds. */
export const paceSecPerMile = (paceSecPerKm: number): number => paceSecPerKm * KM_PER_MILE
/** A speed to one decimal: `11.5 km/h`. */
export const formatSpeedKmh = (kmh: number): string => `${(Math.round(kmh * 10) / 10).toFixed(1)} km/h`

export type Split = {
  /** 1 for the first kilometre or mile. */
  index: number
  /** How much of a unit this split is: 1, except the last when the distance is not a whole number of units. */
  units: number
  timeSec: number
  cumulativeSec: number
  /** The split's own pace, per kilometre. */
  paceSecPerKm: number
}

/**
 * The split table for `distanceKm` at an average of `paceSecPerKm`. With `slowerStartSec` (whole seconds a unit,
 * 0 to 30) the first half of the distance is that much slower than the average and the second half that much
 * faster, so the total time is the same as running it even; the half-way point falls inside a split when the
 * distance is not an even number of units, and that split carries both paces by the part of it on each side.
 * Null when the figures are unusable or the faster half would pass `MIN_PLAN_PACE_SEC_PER_KM`.
 */
export function splitTable(args: { distanceKm: number; paceSecPerKm: number; unit: PaceUnit; slowerStartSec?: number }): Split[] | null {
  const { distanceKm, paceSecPerKm, unit } = args
  const slower = args.slowerStartSec ?? 0
  const solved = solvePace(distanceKm, { kind: 'pace', secPerKm: paceSecPerKm })
  if (!solved || !Number.isInteger(slower) || slower < 0 || slower > MAX_SLOWER_START_SEC) return null
  const length = unitLengthKm(unit)
  const delta = slower / length
  const fast = paceSecPerKm - delta
  if (fast < MIN_PLAN_PACE_SEC_PER_KM) return null
  const slow = paceSecPerKm + delta
  const half = distanceKm / 2
  // Seconds elapsed at `km` into the run, the pace changing once at the half-way point.
  const at = (km: number) => (km <= half ? km * slow : half * slow + (km - half) * fast)
  const out: Split[] = []
  const count = Math.ceil(distanceKm / length - 1e-9)
  for (let i = 1; i <= count; i += 1) {
    const from = (i - 1) * length
    const to = Math.min(i * length, distanceKm)
    const timeSec = at(to) - at(from)
    out.push({ index: i, units: (to - from) / length, timeSec, cumulativeSec: at(to), paceSecPerKm: timeSec / (to - from) })
  }
  return out
}

/** A distance in a unit, up to two decimals with no trailing zero: `10`, `6.21`, `0.4`. */
export function formatUnits(value: number): string {
  return String(Math.round(value * 100) / 100)
}

const perUnitPace = (paceSecPerKm: number, unit: PaceUnit) => formatPaceValue(unit === 'mi' ? paceSecPerMile(paceSecPerKm) : paceSecPerKm)

/** "10.0 km in 52:00: 5:12 per km, 11.5 km/h, 8:23 per mile." */
export function readoutText(figures: PaceFigures): string {
  return `${formatDistanceKm(figures.distanceKm)} in ${formatClockTime(figures.timeSec)}: ${formatPaceValue(figures.paceSecPerKm)} per km, ${formatSpeedKmh(figures.speedKmh)}, ${formatPaceValue(paceSecPerMile(figures.paceSecPerKm))} per mile.`
}

/**
 * The even plan and the slower-start plan in words: "Even: 5:12 each km. Start 6 s slower: 5:18 for the first
 * 5 km, 5:06 for the last 5 km." The slower line is null at 0 s or when the faster half is not a pace.
 */
export function planLines(args: { distanceKm: number; paceSecPerKm: number; unit: PaceUnit; slowerStartSec: number }): { even: string; slower: string | null } {
  const { distanceKm, paceSecPerKm, unit, slowerStartSec } = args
  const even = `Even: ${perUnitPace(paceSecPerKm, unit)} each ${unitWord(unit)}.`
  if (slowerStartSec <= 0 || !splitTable({ distanceKm, paceSecPerKm, unit, slowerStartSec })) return { even, slower: null }
  const delta = slowerStartSec / unitLengthKm(unit)
  const half = formatUnits(distanceKm / 2 / unitLengthKm(unit))
  const word = unit === 'mi' ? 'miles' : 'km'
  return {
    even,
    slower: `Start ${slowerStartSec} s slower: ${perUnitPace(paceSecPerKm + delta, unit)} for the first ${half} ${word}, ${perUnitPace(paceSecPerKm - delta, unit)} for the last ${half} ${word}.`,
  }
}
