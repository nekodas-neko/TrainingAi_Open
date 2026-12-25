// Which sleep sessions make up "the night" — One Formula, One Place.
//
// The ring emits one session per uninterrupted sleep window, so a single night can arrive as two or
// more rows, and a daytime nap is indistinguishable from a night fragment by shape alone. Every
// consumer previously answered "which row is the night?" for itself, and all of them answered it the
// same wrong way: sort by `sleepEnd` descending and take the first. On any day with a nap after
// waking, the nap won (audit findings F-1 and Q-1). It produced a Sleep Score of 5 on a 7.86 h night,
// and — because the rollup folds its pick into the checkpointed EMA baselines — it poisoned every
// later z-score too.
//
// ## Why gap-merging alone does not work
//
// The obvious fix, "merge windows closer together than N minutes", fails on this history. Measured
// across every session pair in production:
//
//   05-29 00:38 → 02:23   105 min   a GENUINE fragmented night (2.53 h + 4.02 h, one sleep)
//   06-29 21:14 → 22:21    67 min   an evening NAP followed by the night
//   07-01 20:19 → 21:40    81 min   ditto
//   06-27 20:53 → 22:26    94 min   ditto
//
// The real fragmented night has a *larger* gap than three nap→night transitions, so no threshold
// separates them. What does separate them cleanly is *when* the sleep sat: every real night in the
// history has a midpoint between 01:00 and 04:30, while every nap's midpoint falls outside
// 21:00–10:00 (the closest are an evening nap at 20:53 and a late-morning one at 10:14).
//
// So: classify by circadian position FIRST, then merge fragments within the night band. A nap can
// never be merged into a night because it never enters the band, and a fragmented night reassembles
// however long its wake-up gap was.

import { formatInTimeZone } from 'date-fns-tz'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { isAggregatorSource, scoredOxygenOrBreathing } from './source-rank'

/** Local hour (inclusive) at which the night band opens. A sleep whose MIDPOINT falls at or after
 *  this hour, or before {@link NIGHT_BAND_END_HOUR}, is night sleep rather than a nap. */
export const NIGHT_BAND_START_HOUR = 21
/** Local hour (exclusive) at which the night band closes. */
export const NIGHT_BAND_END_HOUR = 10
/**
 * Longest wake-up gap that still counts as the same night. Generous on purpose: it only ever applies
 * between two windows that are BOTH already inside the night band, so a nap cannot slip through it.
 * The one genuine fragmented night in the history has a 105-minute gap.
 */
export const MAX_INTRA_NIGHT_GAP_HOURS = 3
/**
 * A sleep this long is night sleep wherever it sat on the clock. Naps are short by definition — the
 * longest in the whole history is 1.42 h, while the shortest real night is 5.33 h — so this costs
 * nothing in normal use, and it stops the circadian rule failing catastrophically for anyone whose
 * sleep isn't nocturnal (shift work, jet lag, a daytime recovery sleep). Without it such a sleeper
 * would have every sleep classified as a nap and score nothing at all.
 */
export const ALWAYS_NIGHT_MIN_HOURS = 4

/** The minimum shape this module needs. `SleepSession` satisfies it. */
export interface SleepWindow {
  sleepStart: Date
  sleepEnd: Date
  durationHours?: number | null
  /** Oura Cloud's own type for the period (`oura_cloud_sleep_periods.sleep_type`); see
   *  {@link ouraSecondaryPeriods}. Absent on ring, Health Connect, manual and pre-Cloud rows. */
  ouraSleepType?: string | null
}

/** The fields {@link ouraSecondaryPeriods} reads. Server sessions (Date windows) and the sleep list's
 *  rows (ISO strings) both satisfy it. */
export interface OuraTypedWindow {
  sleepStart: Date | string | null
  sleepEnd: Date | string | null
  ouraSleepType?: string | null
}

/**
 * **On an Oura Cloud night, Oura's `long_sleep` period is the night (#3058).** Returns the Oura
 * periods that are NOT the night: a `sleep`, `late_nap` or `rest` period with a `long_sleep` period
 * within {@link MAX_INTRA_NIGHT_GAP_HOURS} of it. Those are naps, never grouped into the night, for
 * the score ({@link groupSleepPeriods}) or for the sleep list (`mergeByDate` in
 * `lib/sleep/merge-sessions.ts`). Both call this, so the card and the score cannot disagree.
 *
 * Oura has already classified its periods, and #2860 takes Oura's values as Oura calculated them.
 * Without this, a 20-minute `sleep` fragment 37 minutes before the main period (19 Oct, #3057) joined
 * the night: the window started an hour early, its awake time was added, and the card printed its
 * 10% efficiency.
 *
 * **Only beside a `long_sleep`.** A short night Oura typed `sleep` because nothing longer happened
 * has no main period to defer to, so it groups exactly as before and never disappears from the list
 * or the score. The proximity bar is the same gap that joins two windows into one night.
 *
 * A row with no type (ring `ble:`, Health Connect, manual, an Oura row from before the Cloud feed)
 * is never returned, so those nights keep the circadian grouping unchanged. Nor is an untimed row,
 * which cannot be placed beside anything.
 */
export function ouraSecondaryPeriods<T extends OuraTypedWindow>(windows: readonly T[]): Set<T> {
  const span = (w: T): [number, number] | null => {
    const s = instantMs(w.sleepStart)
    const e = instantMs(w.sleepEnd)
    return s == null || e == null ? null : [s, e]
  }
  const mains = windows.filter(w => w.ouraSleepType === 'long_sleep').map(span).filter(x => x != null)
  const maxGapMs = MAX_INTRA_NIGHT_GAP_HOURS * 3_600_000
  const out = new Set<T>()
  for (const w of windows) {
    if (w.ouraSleepType == null || w.ouraSleepType === 'long_sleep') continue
    const ws = span(w)
    if (!ws) continue
    // The gap between the two windows; zero or negative when they touch or overlap.
    if (mains.some(([ms, me]) => Math.max(ms - ws[1], ws[0] - me) <= maxGapMs)) out.add(w)
  }
  return out
}

/**
 * True when a row records any sleep at all. Exported because the sleep list's own merge
 * (`lib/sleep/merge-sessions.ts`) needs the same answer, and a second copy there is how the two
 * drift — this module is where "does this row record sleep" is decided.
 *
 * Production carries rows with `duration_hours = 0.00` — a bed period the recorder never resolved
 * into sleep. They are not short nights; they are non-nights, and `computeSleepScore` returns null
 * for exactly this case (`duration == null || duration <= 0`). Left in, such a row can become the
 * most recent "night", which nulls the readiness composite's `previousNight` contributor and
 * renormalises a real night's sleep out of the score entirely (Q-10).
 *
 * The bar is deliberately zero, not twenty minutes. Q-10's entry suggested skipping sub-20-minute
 * sessions, but a short window is legitimate — `groupSleepPeriods` merges them into fragmented
 * nights on purpose, and `computeSleepScore` scores a 15-minute session perfectly happily (badly,
 * which is correct). Only a window with NO duration is meaningless, and it is the only one that can
 * produce the null this fixes.
 */
export function recordsSleep(durationHours: number | null | undefined): boolean {
  return durationHours != null && durationHours > 0
}

/** The fields {@link preferDeviceNights} reads. A server `SleepSession` (Date windows) and a local
 *  store row (ISO-string windows, null before SQLite v50) both satisfy it. */
export interface RankableSleepRow {
  date: string
  sleepStart: Date | string | null
  sleepEnd: Date | string | null
  durationHours?: number | null
  /** #2338 — true on a night the user entered by hand. Absent or false is a device night. */
  manualEntry?: boolean | null
  updatedAt?: Date | string | null
}

const instantMs = (v: Date | string | null | undefined): number | null => {
  if (v == null) return null
  const ms = (v instanceof Date ? v : new Date(v)).getTime()
  return Number.isFinite(ms) ? ms : null
}

/**
 * **The ranked source merge for whole nights (#2338): a night the user typed in loses to any device
 * night for the same sleep.** The owner's condition when he approved manual entry (2026-10-05).
 *
 * Every row-level reader goes through this before it groups, merges or scores — the server's
 * `listSleepSessions` and the device's `getSleepSessions` both return its output — so a manual night
 * reaches a consumer only when no device saw that night. It cannot be left to the night pickers
 * downstream: `groupSleepPeriods` would treat a typed 23:00-07:00 and a measured 23:20-06:40 as two
 * fragments of one night and SUM them into a 15-hour night, and `mergeByDate` adds same-source rows
 * the same way (a manual row and a Health Connect row both have a null `ouraId`).
 *
 * A manual row is dropped when a device row that records sleep
 * - **overlaps its window** — the device saw part of the very sleep the user describes. It wins even
 *   when it saw only part of it: the owner's rule is "device data wins", and a remembered bedtime for
 *   a night the ring caught late has its own field (`manualSleepStart`, Q-519);
 * - **is on the same wake date and is a night on any clock** — at least
 *   {@link ALWAYS_NIGHT_MIN_HOURS}, the classifier's own bar, so a short daytime nap on that date
 *   does not erase the night the user entered; or
 * - **is on the same wake date and has no window** — a local row pulled before SQLite v50 cannot be
 *   placed, and a device row of unknown shape still outranks a typed one.
 *
 * Deliberately timezone-free, so the two repositories can apply it without loading the user. And it
 * is not `SOURCE_RANK`: that ladder ranks `manual` HIGHEST, because it is about a user correcting one
 * measured field — the opposite question.
 *
 * Two manual rows for one date (two devices that each entered the night before either synced; the
 * server's unique index stops it there) keep only the newest by `updatedAt`. Order is preserved.
 */
export function preferDeviceNights<T extends RankableSleepRow>(rows: readonly T[]): T[] {
  const devices = rows.filter(r => !r.manualEntry && recordsSleep(r.durationHours))
  const newestManualByDate = new Map<string, T>()
  for (const r of rows) {
    if (!r.manualEntry) continue
    const incumbent = newestManualByDate.get(r.date)
    if (!incumbent || (instantMs(r.updatedAt) ?? 0) >= (instantMs(incumbent.updatedAt) ?? 0)) {
      newestManualByDate.set(r.date, r)
    }
  }
  const shadowed = (m: T): boolean => {
    const ms = instantMs(m.sleepStart)
    const me = instantMs(m.sleepEnd)
    return devices.some(d => {
      const ds = instantMs(d.sleepStart)
      const de = instantMs(d.sleepEnd)
      if (ds == null || de == null) return d.date === m.date
      if (ms != null && me != null && ds < me && de > ms) return true
      return d.date === m.date && (d.durationHours ?? 0) >= ALWAYS_NIGHT_MIN_HOURS
    })
  }
  return rows.filter(r => !r.manualEntry || (newestManualByDate.get(r.date) === r && !shadowed(r)))
}

/** {@link recordsSleep} for a whole window. */
function hasSleep(w: SleepWindow): boolean {
  return recordsSleep(w.durationHours)
}

/** Local hour-of-day (0–24, fractional) of an instant. */
function localHour(at: Date, tz: string): number {
  const [h, m] = formatInTimeZone(at, tz, 'HH:mm').split(':').map(Number)
  return h + m / 60
}

/** True when this window is night sleep rather than a nap: its midpoint sits inside the night band,
 *  OR it is simply long enough that it cannot be a nap wherever it sat (see ALWAYS_NIGHT_MIN_HOURS). */
export function isNightWindow(w: SleepWindow, tz: string = DEFAULT_TZ): boolean {
  if ((w.durationHours ?? 0) >= ALWAYS_NIGHT_MIN_HOURS) return true
  const mid = localHour(new Date((w.sleepStart.getTime() + w.sleepEnd.getTime()) / 2), tz)
  // The band wraps midnight, so "inside" means at/after the start OR before the end.
  return mid >= NIGHT_BAND_START_HOUR || mid < NIGHT_BAND_END_HOUR
}

/** One night's worth of sleep: the windows that compose it, in chronological order. */
export interface SleepPeriod<T extends SleepWindow> {
  /** Wake day (YYYY-MM-DD, local) — the local date the LAST window ended on. */
  date: string
  windows: T[]
  /** Wall-clock gaps between consecutive windows, in hours. Empty for an unfragmented night. */
  gapHours: number[]
}

/**
 * Group a set of sleep windows into nights. Naps (anything whose midpoint falls outside the night
 * band, and any Oura period that sits beside a `long_sleep`, see {@link ouraSecondaryPeriods}) are
 * returned separately and never join a night.
 *
 * Night windows are merged when the gap between them is at most {@link MAX_INTRA_NIGHT_GAP_HOURS};
 * a longer gap starts a new night. Periods are returned oldest-first.
 */
export function groupSleepPeriods<T extends SleepWindow>(
  sessions: T[],
  tz: string = DEFAULT_TZ,
): { nights: SleepPeriod<T>[]; naps: T[] } {
  const naps: T[] = []
  const nightWindows: T[] = []
  const secondary = ouraSecondaryPeriods(sessions)
  for (const s of sessions) {
    if (!hasSleep(s)) continue
    ;(!secondary.has(s) && isNightWindow(s, tz) ? nightWindows : naps).push(s)
  }
  nightWindows.sort((a, b) => a.sleepStart.getTime() - b.sleepStart.getTime())

  const nights: SleepPeriod<T>[] = []
  for (const w of nightWindows) {
    const open = nights[nights.length - 1]
    const prev = open?.windows[open.windows.length - 1]
    const gapH = prev ? (w.sleepStart.getTime() - prev.sleepEnd.getTime()) / 3_600_000 : Infinity
    if (open && gapH <= MAX_INTRA_NIGHT_GAP_HOURS) {
      open.windows.push(w)
      open.gapHours.push(Math.max(0, gapH))
      open.date = formatInTimeZone(w.sleepEnd, tz, 'yyyy-MM-dd')
    } else {
      nights.push({ date: formatInTimeZone(w.sleepEnd, tz, 'yyyy-MM-dd'), windows: [w], gapHours: [] })
    }
  }
  return { nights, naps }
}

/** Total sleep across a period's windows. */
export function totalSleepHours<T extends SleepWindow>(period: SleepPeriod<T>): number {
  return period.windows.reduce((s, w) => s + (w.durationHours ?? 0), 0)
}

/**
 * One period per wake date — **the longer wins, total sleep rather than recency.**
 *
 * A wake-day can carry two night periods: a night that ended in the morning, and a later window the
 * classifier also called night (`ALWAYS_NIGHT_MIN_HOURS` promotes anything over four hours wherever
 * it sat on the clock). Which of the two is "that day's night" is one decision, and this is where it
 * is made.
 *
 * **It is a function because it was a duplicated rule, and the copy was wrong (PS-17).** The BLE
 * rollup resolved its own per-date map with a bare `.set()` in a loop, which is last-wins — so on
 * 2026-08-27 a 4.75 h daytime window (HRV 26.5 and RHR 74, i.e. awake values) replaced the real
 * 7.42 h night in `oura_daily_summary`, and readiness for that day scored on a nap that did not
 * happen. `nightForDate` below had the correct rule the whole time. Both now call this.
 *
 * **A short evening period is no date's night (#2487).** The same {@link isDatesNight} rule the
 * aggregated pickers apply (#2456), read off the period as a whole: total sleep across its windows,
 * from the first window's start to the last one's end — exactly the session {@link aggregateNight}
 * would hand `canonicalNightForDate`. Without it, a date whose only night-band period was a one-hour
 * evening bout got that bout as its night here, and the BLE rollup wrote it to `oura_daily_summary`
 * with its evening HRV, heart rate and BDI. Such a date now has no night, the same as a date with no
 * ring overnight; an evening sleep of {@link ALWAYS_NIGHT_MIN_HOURS} or more still counts.
 */
export function nightPeriodsByDate<T extends SleepWindow>(
  periods: SleepPeriod<T>[],
  tz: string,
): Map<string, SleepPeriod<T>> {
  const byDate = new Map<string, SleepPeriod<T>>()
  for (const period of periods) {
    if (!isDatesNight(periodAsNight(period), tz)) continue
    const incumbent = byDate.get(period.date)
    if (incumbent && totalSleepHours(incumbent) >= totalSleepHours(period)) continue
    byDate.set(period.date, period)
  }
  return byDate
}

/** A period seen as the one session {@link aggregateNight} would make of it — the shape
 *  {@link isDatesNight} reads. */
function periodAsNight<T extends SleepWindow>(period: SleepPeriod<T>): DatedNight {
  return {
    date: period.date,
    sleepStart: period.windows[0].sleepStart,
    sleepEnd: period.windows[period.windows.length - 1].sleepEnd,
    durationHours: totalSleepHours(period),
  }
}

/**
 * The night belonging to a given wake day, or null. When a day somehow carries more than one night
 * period (a very early night plus a very late one), the longer wins — total sleep, not recency. A
 * short evening period never counts (see {@link nightPeriodsByDate}).
 */
export function nightForDate<T extends SleepWindow>(
  sessions: T[],
  date: string,
  tz: string,
): SleepPeriod<T> | null {
  const { nights } = groupSleepPeriods(sessions, tz)
  return nightPeriodsByDate(nights, tz).get(date) ?? null
}

/**
 * The most recent night, or null. Used where a caller wants "last night".
 *
 * ⚠ **`nights[nights.length - 1]` is NOT this**, and the difference is the whole of RV-163. A wake
 * date can hold two night periods, because `ALWAYS_NIGHT_MIN_HOURS` promotes any window over four
 * hours wherever it sat on the clock. The last element is then whichever ran LATER — so a long
 * afternoon rest beats the night it followed. Measured in production on 2026-09-23: an overnight of
 * 21:27–06:01 (7.92 h) lost to a 10:42–17:25 window (6.17 h), the sleep score came out 42 instead
 * of about 76, and readiness took that 42 as the previous night and scored 44.
 *
 * So the latest DATE is resolved first, and `nightPeriodsByDate` then picks that date's real night.
 * A latest date holding only a short evening period is passed over for the date before it, as
 * {@link canonicalLatestNight} does (#2487).
 */
export function latestNight<T extends SleepWindow>(
  sessions: T[],
  tz: string,
): SleepPeriod<T> | null {
  const { nights } = groupSleepPeriods(sessions, tz)
  let latest: SleepPeriod<T> | null = null
  for (const period of nightPeriodsByDate(nights, tz).values()) {
    if (!latest || period.date > latest.date) latest = period
  }
  return latest
}

/**
 * The same two questions, for a caller holding the AGGREGATED output of {@link nightSessions}
 * rather than the raw sessions.
 *
 * `nightSessions` maps EVERY night period to a session, so a two-period date comes back as two
 * entries and every caller has had to break the tie itself. Six did, by four different rules
 * (RV-163) — longest, latest, latest-for-date and earliest — which is why one date could be graded
 * as a nap by one surface and as a real night by the next.
 *
 * Deliberately NOT fixed inside `nightSessions`: eighteen call sites read it, most of them summing
 * weekly and trend totals, and collapsing a date there would also decide whether a long daytime
 * rest counts as sleep at all. That is a different question and nobody asked it.
 *
 * **A short evening window is never a date's night (#2456).** A window that began and ended on the
 * evening of its own date ({@link opensFollowingNight}) and is shorter than
 * {@link ALWAYS_NIGHT_MIN_HOURS} is a broken onset or an evening nap the band calls night. On a date
 * with no other night it used to be returned here, so the sleep score, the day audit and the
 * derived-score backfill graded a one-hour evening bout as the date's night (2026-08-31's derived
 * row: sleep 56 → 15, readiness 55 → 25). It is skipped, and such a date has no graded night, the
 * same as a date with no ring overnight. An evening sleep of four hours or more still counts: that
 * is a main sleep on any clock (readiness-tree edge case 13, the night-shift sleeper), and it is the
 * same bar the classifier uses to call a window night wherever it sat.
 */
export function canonicalNightForDate<T extends DatedNight>(
  nights: T[],
  date: string,
  tz: string,
): T | null {
  let best: T | null = null
  for (const n of nights) {
    if (n.date !== date || !isDatesNight(n, tz)) continue
    if (!best || (n.durationHours ?? 0) > (best.durationHours ?? 0)) best = n
  }
  return best
}

/**
 * One canonical night per wake date ({@link canonicalNightForDate}), oldest date first, from
 * {@link nightSessions}'s output. Readiness, the night temperature, the day audit and every reader that
 * keys nights by date build it here, so no reader breaks a two-night date its own way (#3077, #3662).
 */
export function canonicalNightsByDate<T extends DatedNight>(nights: T[], tz: string): T[] {
  return [...new Set(nights.map(n => n.date))]
    .map(d => canonicalNightForDate(nights, d, tz))
    .filter((n): n is NonNullable<typeof n> => n != null)
}

/** The fields the per-date pickers read from an aggregated night. */
export type DatedNight = { date: string; sleepStart: Date; sleepEnd: Date; durationHours?: number | null }

/**
 * True when a night can be graded as its date's night: anything except a window shorter than
 * {@link ALWAYS_NIGHT_MIN_HOURS} on the evening side of its own date. See
 * {@link canonicalNightForDate} (#2456).
 */
export function isDatesNight(night: DatedNight, tz: string): boolean {
  return (night.durationHours ?? 0) >= ALWAYS_NIGHT_MIN_HOURS || !opensFollowingNight(night, tz)
}

/**
 * True when a night sits on the EVENING side of the band on its own wake date: its midpoint falls
 * on that same local date, at or after {@link NIGHT_BAND_START_HOUR}. Such a night began and ended
 * that evening, after the day's waking hours. It is the start of the following night (a broken
 * onset, or an evening nap the classifier calls night), never the sleep that date woke from.
 *
 * A normal night's midpoint sits in the small hours of its wake date, or late on the date before,
 * so this is never true of one.
 */
export function opensFollowingNight(
  night: { date: string; sleepStart: Date; sleepEnd: Date },
  tz: string = DEFAULT_TZ,
): boolean {
  const mid = new Date((night.sleepStart.getTime() + night.sleepEnd.getTime()) / 2)
  return formatInTimeZone(mid, tz, 'yyyy-MM-dd') === night.date && localHour(mid, tz) >= NIGHT_BAND_START_HOUR
}

/**
 * The night a date WOKE FROM: {@link canonicalNightForDate}, skipping any night that
 * {@link opensFollowingNight}. Body Battery anchors the day's wake on it.
 *
 * #2230. Without the skip, on a date with no longer night, an evening window (21:30–22:30, say)
 * was the only night for the date and became the wake anchor. Every reading before 22:30 fell
 * outside the day. A read late that evening, or a re-derive any time after, walked a handful of
 * samples, and because they still moved the battery the write guard let them replace a measured
 * day. That is TN-20's flattened-day shape, reached a different way.
 *
 * Stricter than `canonicalNightForDate`, which keeps an evening sleep of four hours or more as
 * the date's graded night (#2456, edge case 13): a sleep that ended that evening still did not
 * start the date's waking day, so it never anchors the wake, however long it was.
 */
export function nightWokenFrom<T extends DatedNight>(
  nights: T[],
  date: string,
  tz: string = DEFAULT_TZ,
): T | null {
  return canonicalNightForDate(nights.filter(n => !opensFollowingNight(n, tz)), date, tz)
}

/**
 * The canonical night of the most recent date that HAS one — see {@link canonicalNightForDate}.
 * A latest date carrying only a short evening window is passed over for the date before it, which
 * is what "last night" read before that window was recorded (#2456).
 */
export function canonicalLatestNight<T extends DatedNight>(
  nights: T[],
  tz: string,
): T | null {
  let latestDate: string | null = null
  for (const n of nights) {
    if (isDatesNight(n, tz) && (!latestDate || n.date > latestDate)) latestDate = n.date
  }
  return latestDate ? canonicalNightForDate(nights, latestDate, tz) : null
}

// ── Aggregating a fragmented night into one scoreable session ────────────────

/** The subset of `SleepSession` fields aggregation reads and writes. */
export interface AggregatableSleep extends SleepWindow {
  date: string
  deepSleepHours?: number | null
  remSleepHours?: number | null
  lightSleepHours?: number | null
  awakHours?: number | null
  efficiency?: number | null
  onsetLatencySec?: number | null
  averageHrvMs?: number | null
  /** #3374: our overnight HRV, held by the night's main period only; see `SleepSession`. */
  overnightHrvMs?: number | null
  avgHeartRate?: number | null
  lowestHeartRate?: number | null
  restlessPeriods?: number | null
  respiratoryRate?: number | null
  /** The device behind `respiratoryRate`, where the reader knows it. */
  respiratoryRateSource?: string | null
  timeInBedHours?: number | null
  /** #3075 stage 3: when sleep really began and ended (computed, never stored); see `SleepSession`. */
  onsetAt?: Date | null
  finalWakeAt?: Date | null
  computedAwakenings?: number | null
  /** #3075 stage 4: minutes moving and measured inside the sleep window (computed, never stored); see `SleepSession`. */
  restlessMin?: number | null
  movementMeasuredMin?: number | null
  /** #3075 stage 5: the source's own flags for the night; see `SleepSession`. */
  recordingIncomplete?: boolean | null
  sourceAlgorithmVersion?: string | null
  /** #2265: the owner's partial-night mark. A reassembled night is marked when any window is. */
  partialNightAt?: Date | string | null
}

const sum = (xs: (number | null | undefined)[]): number | null => {
  const v = xs.filter((x): x is number => x != null)
  return v.length ? v.reduce((a, b) => a + b, 0) : null
}
/** Duration-weighted mean — a 6 h segment should count for more than a 1 h one. */
const weightedMean = (
  parts: { value: number | null | undefined; weight: number }[],
): number | null => {
  const v = parts.filter(p => p.value != null && p.weight > 0)
  if (!v.length) return null
  const wsum = v.reduce((s, p) => s + p.weight, 0)
  return wsum > 0 ? v.reduce((s, p) => s + p.value! * p.weight, 0) / wsum : null
}

/**
 * A reassembled night's breathing rate, under the source of a window that has one: the first window
 * may have none. A device's windows win over an aggregator's (#4928), since averaged together the
 * value could be scored as that device's. With only aggregator readings, the night says so.
 */
function nightBreathing<T extends AggregatableSleep & { respiratoryRateSource?: string | null }>(
  windows: T[],
  weighted: (pick: (x: T) => number | null | undefined) => number | null,
): { respiratoryRate: number | null; respiratoryRateSource?: string | null } {
  const rated = windows.filter(x => x.respiratoryRate != null)
  if (!rated.length) return { respiratoryRate: null }
  const device = rated.find(x => !isAggregatorSource(x.respiratoryRateSource))
  return {
    respiratoryRate: device
      ? weighted(x => scoredOxygenOrBreathing(x.respiratoryRate, x.respiratoryRateSource))
      : weighted(x => x.respiratoryRate),
    respiratoryRateSource: (device ?? rated[0]).respiratoryRateSource,
  }
}

/**
 * Collapse a night's windows into a single session. A one-window night is returned **unchanged** —
 * this deliberately does not recompute anything for the overwhelmingly common case, so the change
 * is confined to genuinely fragmented nights and to which row gets picked at all.
 *
 * For a fragmented night: sleep hours and stages sum, time-in-bed spans the whole period *including*
 * the wake-up gap, efficiency is recomputed from those two (so a fragmented night scores lower than
 * an unbroken one of the same total sleep — which is the point), each gap counts as an awakening, and
 * the autonomic readings are duration-weighted.
 */
export function aggregateNight<T extends AggregatableSleep>(period: SleepPeriod<T>): T {
  const w = period.windows
  // Single-window fast path: nothing is recomputed, but the wake day is always restamped from the
  // window's own end time. Production carries rows whose stored `date` disagrees with their Brisbane
  // wake day, and a consumer looking a night up by date must not miss it because of that.
  if (w.length === 1) return { ...w[0], date: period.date }

  const first = w[0]
  const last = w[w.length - 1]
  const durations = w.map(x => x.durationHours ?? 0)
  const totalSleep = durations.reduce((a, b) => a + b, 0)
  const gapTotal = period.gapHours.reduce((a, b) => a + b, 0)
  const timeInBed = (last.sleepEnd.getTime() - first.sleepStart.getTime()) / 3_600_000
  const weighted = (pick: (x: T) => number | null | undefined) =>
    weightedMean(w.map((x, i) => ({ value: pick(x), weight: durations[i] })))

  return {
    ...first,
    date: period.date,
    sleepStart: first.sleepStart,
    sleepEnd: last.sleepEnd,
    durationHours: totalSleep,
    timeInBedHours: timeInBed,
    efficiency: timeInBed > 0 ? Math.min(100, Math.round((totalSleep / timeInBed) * 100)) : null,
    deepSleepHours: sum(w.map(x => x.deepSleepHours)),
    remSleepHours: sum(w.map(x => x.remSleepHours)),
    lightSleepHours: sum(w.map(x => x.lightSleepHours)),
    // Time awake inside the period = each window's own awake time plus every wake-up gap.
    awakHours: (sum(w.map(x => x.awakHours)) ?? 0) + gapTotal,
    // Falling asleep is something you do once, at the start of the night.
    onsetLatencySec: first.onsetLatencySec ?? null,
    averageHrvMs: weighted(x => x.averageHrvMs),
    // #3374: ours is not averaged over windows. It is the main period's figure, the one readiness reads,
    // so the longest window that holds one gives it. Added only when set, as below.
    ...(w.some(x => x.overnightHrvMs != null)
      ? { overnightHrvMs: w.filter(x => x.overnightHrvMs != null).reduce((a, b) => ((b.durationHours ?? 0) > (a.durationHours ?? 0) ? b : a)).overnightHrvMs }
      : {}),
    avgHeartRate: weighted(x => x.avgHeartRate),
    ...nightBreathing(w, weighted),
    lowestHeartRate: (() => {
      const v = w.map(x => x.lowestHeartRate).filter((x): x is number => x != null)
      return v.length ? Math.min(...v) : null
    })(),
    // Every gap is by definition a wake-up, on top of whatever each window already counted.
    restlessPeriods: (sum(w.map(x => x.restlessPeriods)) ?? 0) + period.gapHours.length,
    // #3075 stage 3: the night's real onset is its first window's and its real wake its last's, each
    // only where that window has one; the bed window above stays the whole span. Added only when set,
    // so a night with no hypnogram is exactly the object it was.
    ...(first.onsetAt != null ? { onsetAt: first.onsetAt } : {}),
    ...(last.finalWakeAt != null ? { finalWakeAt: last.finalWakeAt } : {}),
    ...(w.some(x => x.computedAwakenings != null)
      ? { computedAwakenings: (sum(w.map(x => x.computedAwakenings)) ?? 0) + period.gapHours.length } : {}),
    // #3075 stage 4: restlessness sums only when every window has a usable series. A night with one
    // window unmeasured would state a fragment's share as the night's, so it has none, like a night
    // whose single window had no series. Overrides what `...first` carried.
    ...(w.every(x => x.restlessMin != null && x.movementMeasuredMin != null)
      ? { restlessMin: sum(w.map(x => x.restlessMin)), movementMeasuredMin: sum(w.map(x => x.movementMeasuredMin)) }
      : first.restlessMin != null || first.movementMeasuredMin != null ? { restlessMin: undefined, movementMeasuredMin: undefined } : {}),
    // #3075 stage 5: a window the source recorded incompletely makes the night incomplete; the
    // algorithm version is the first window's that has one. Added only when set, as below.
    ...(w.some(x => x.recordingIncomplete === true) ? { recordingIncomplete: true } : {}),
    ...(w.some(x => x.sourceAlgorithmVersion != null) ? { sourceAlgorithmVersion: w.find(x => x.sourceAlgorithmVersion != null)!.sourceAlgorithmVersion } : {}),
    // #2265: the mark is on the night, not on a window. Added only when set, so an unmarked night is
    // exactly the object it was before the mark existed.
    ...(w.some(x => x.partialNightAt != null) ? { partialNightAt: w.find(x => x.partialNightAt != null)!.partialNightAt } : {}),
  }
}

/**
 * Every night in `sessions`, aggregated into one session each, oldest first. Naps are dropped.
 * This is what score consumers want: a clean nightly series with fragmented nights reassembled and
 * daytime sleep excluded, so `.at(-1)` is last night and `.slice(0, -1)` is its baseline history.
 */
export function nightSessions<T extends AggregatableSleep>(sessions: T[], tz: string = DEFAULT_TZ): T[] {
  return groupSleepPeriods(sessions, tz).nights.map(aggregateNight)
}

/**
 * The night a wake date is graded on, from raw sessions: the night the Sleep score scores and the
 * sleep card shows (`scoreSleepForDate`, `mergeByDate`). Naps and daytime rests never win, a split
 * night comes back joined, and a date with two night periods takes the longer real night, never
 * whichever row the database listed first (#3662).
 *
 * Pass every row that could belong to the night: a night is grouped by its windows, and its first
 * window can carry the date before (a fragment that ended before midnight).
 */
export function gradedNightForDate<T extends AggregatableSleep>(sessions: T[], date: string, tz: string): T | null {
  return canonicalNightForDate(nightSessions(sessions, tz), date, tz)
}
