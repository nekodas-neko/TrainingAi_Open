/**
 * Display formatters for the quantities the app renders in more than one place (RV-90).
 *
 * Each of these existed only as a per-site decision, so the same stored number read differently
 * depending on which screen you were on. Measured on the tree, for one weigh-in of **82.45 kg**:
 * Home showed `82.45 kg`, day detail `82.5 kg`, the week-day sheet `82.45kg` (raw *and* no space),
 * and the stats grid `82 kg`. The scale ingest applies no rounding — `app/api/scale-ble/samples`
 * range-validates and stores the load cell's own resolution — so the spread is the renderers', not
 * the data's.
 *
 * **Unit spacing is the part that has to live here rather than at the call site.** It is the
 * decision nobody makes deliberately: `${kg} kg` and `${kg}kg` are one keystroke apart and both
 * look right in isolation.
 */

import { formatCount, formatFixed } from './number'

/**
 * Round half away from zero, on the decimal the number READS as.
 *
 * Shifting the exponent through the string form rather than multiplying: `1.005 * 100` is
 * `100.49999999999999` in binary, so the obvious `Math.round(v * f) / f` rounds a clean-looking
 * half DOWN and a caller asking for two decimals gets `1.00`. `Number('1.005e2')` parses to exactly
 * `100.5`. Normalising the literal first does not help — `Number((1.005).toPrecision(15))` is
 * `1.005` and multiplying it lands back on the same artefact; the multiply is where it comes from.
 *
 * `Math.abs` before the shift and the sign after it, because `Math.round(-100.5)` is `-100` — JS
 * rounds halves toward +∞, which would make a negative round the opposite way from its positive.
 */
function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value
  const shifted = Math.round(Number(`${Math.abs(value)}e${decimals}`))
  return Math.sign(value) * Number(`${shifted}e-${decimals}`)
}

/**
 * A body weight, as `82.5 kg`.
 *
 * One decimal by default: the scale's own resolution is finer, but a tenth is the smallest change
 * that means anything day to day, and it is what four of the seven sites already showed. Pass
 * `decimals` for a surface that genuinely wants more or less — the stats grid's whole-number
 * summary is a deliberate choice, not drift, so it asks for `0` rather than being overridden here.
 */
export function formatKg(kg: number, opts?: { decimals?: number; unit?: boolean; trim?: boolean }): string {
  const decimals = opts?.decimals ?? 1
  const fixed = roundTo(kg, decimals).toFixed(decimals)
  // `trim` drops trailing zeros AFTER rounding: 68.0 → "68", 67.50 → "67.5". Off by default, because
  // a tabular column of body weights wants the padding (see the tests).
  const value = opts?.trim ? String(Number(fixed)) : fixed
  return opts?.unit === false ? value : `${value} kg`
}

/**
 * A lifted load, as `68 kg` / `67.5 kg` / `71.25 kg` (RV-208 ②).
 *
 * Not `formatKg`'s default: a padded tenth turns a set's `68kg` into `68.0 kg`, which is worse, and
 * rounding to one decimal turns a 1.25 kg plate step into `71.3`. Two decimals, trimmed, is exact for
 * every plate increment and shows none that are not there.
 */
export function formatLoadKg(kg: number, opts?: { unit?: boolean }): string {
  return formatKg(kg, { decimals: 2, trim: true, unit: opts?.unit })
}

/**
 * An activity duration in whole minutes, as `42 min`.
 *
 * **Whole minutes, and the done screen is the one that has to change.** It showed
 * `durationMin.toFixed(1)` while every other surface rounded, so a 42.4-minute run read **42.4**
 * on the screen you see once and **42** every time you reopened it. A tenth of a minute is six
 * seconds — below the resolution anyone reads a run at, and the disagreement is what costs.
 */
export function formatMinutes(min: number, opts?: { unit?: boolean }): string {
  const value = String(Math.round(min))
  return opts?.unit === false ? value : `${value} min`
}

/**
 * A duration as `1h 05m`, falling back to `45m` under an hour.
 *
 * Five hand-rolled variants existed in three shapes — `1h05m`, `1h 5m` and `1h 05m` — so the same
 * sleep or zone total read differently on adjacent cards. The minute is zero-padded because these
 * sit in `tabular-nums` columns where an unpadded `1h 5m` shifts the digits out of line.
 */
export function formatHoursMinutes(totalMinutes: number): string {
  const m = Math.round(totalMinutes)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/**
 * How long a session lasted or is planned to: `45 min` under an hour, `1h 05m` from an hour up.
 *
 * The one form for a session's length (#4560). Totals of sleep or time in a zone stay on
 * `formatHoursMinutes`, and a running clock or a rest time is not a session length.
 */
export function formatSessionLength(totalMinutes: number): string {
  const m = Math.round(totalMinutes)
  if (m === 0 && totalMinutes > 0) return '<1 min'
  return m < 60 ? formatMinutes(m) : formatHoursMinutes(m)
}

/** A planned session's span: `40–55 min`, or `55 min–1h 10m` once it reaches an hour. */
export function formatSessionLengthRange(lowMinutes: number, highMinutes: number): string {
  const low = Math.round(lowMinutes)
  const high = Math.round(highMinutes)
  if (low === high) return formatSessionLength(low)
  return `${high < 60 ? low : formatSessionLength(low)}–${formatSessionLength(high)}`
}

const counted = (n: number, unit: string) => `${n} ${n === 1 ? unit : `${unit}s`}`

/**
 * The same text as a screen reader should say it: `1h 05m` as "1 hour 5 minutes", `45 min` as
 * "45 minutes". Takes a whole line, so a label built around a duration needs no second wording.
 */
export function spokenDurations(text: string): string {
  return text
    .replace(/<1 min\b/g, 'under a minute')
    .replace(/(\d+)h (\d{2})m\b/g, (_, h, m) =>
      Number(m) === 0 ? counted(Number(h), 'hour') : `${counted(Number(h), 'hour')} ${counted(Number(m), 'minute')}`)
    .replace(/(\d+) min\b/g, (_, m) => counted(Number(m), 'minute'))
    .replace(/(\d+)–(?=\d+ (?:hour|minute))/g, '$1 to ')
    .replace(/(minutes?|hours?)–(?=\d)/g, '$1 to ')
}

/** A heart rate, `48 bpm`: whole beats, a space before the unit. `—` when there is none. */
export function formatBpm(bpm: number | null | undefined): string {
  return typeof bpm === 'number' && Number.isFinite(bpm) ? `${Math.round(bpm) + 0} bpm` : '—'
}

/**
 * A time in milliseconds (HRV, intervals), `64 ms`: a space before the unit, whole ms unless the caller
 * asks for places (`decimals: 1` reads `64.3 ms` and keeps the trailing zero, as `toFixed(1)` did).
 * `—` when there is none.
 */
export function formatMs(ms: number | null | undefined, opts?: { decimals?: number }): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—'
  const decimals = opts?.decimals ?? 0
  return `${decimals > 0 ? formatFixed(ms, decimals) : formatCount(ms)} ms`
}

/** A respiratory rate, `13.2 /min`: up to one place, "/min" in the one spelling. `—` when there is none. */
export function formatBreathingRate(perMin: number | null | undefined): string {
  return typeof perMin === 'number' && Number.isFinite(perMin) ? `${formatCount(perMin, { decimals: 1 })} /min` : '—'
}

/**
 * A distance covered, as `5.23 km` under 10 km and `12.3 km` from 10 km (#3755).
 *
 * The same run read `5.2` on the running screen and `5.23` on the activity screen, because each
 * site picked its own `toFixed`. Two decimals while the figure is short: 10 m is what a walk or a
 * 1 km repeat is judged at. One decimal from 10 km, where the hundredth is GPS noise and a fourth
 * digit crowds a tile. The band is chosen on the ROUNDED value, so 9.996 reads `10.0`, never
 * `10.00`.
 */
export function formatDistanceKm(km: number, opts?: { unit?: boolean }): string {
  const twoDp = roundTo(km, 2)
  const value = Math.abs(twoDp) < 10 ? twoDp.toFixed(2) : roundTo(km, 1).toFixed(1)
  return opts?.unit === false ? value : `${value} km`
}
