import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz'

export const DEFAULT_TZ = 'Australia/Brisbane'

// Returns the UTC Date representing midnight in `tz` for a given calendar date.
// Normalizes day/month overflow first (e.g. callers passing `d + 1` on the last
// day of a month would otherwise build an invalid string like "2026-06-31",
// which throws "Invalid time value" when serialized). Date.UTC rolls Jun 31 → Jul 1.
export function aestMidnight(y: number, m: number, d: number, tz = DEFAULT_TZ): Date {
  const norm = new Date(Date.UTC(y, m - 1, d))
  return fromZonedTime(
    `${norm.getUTCFullYear()}-${String(norm.getUTCMonth() + 1).padStart(2, '0')}-${String(norm.getUTCDate()).padStart(2, '0')}T00:00:00`,
    tz,
  )
}

// Converts a UTC Date to "YYYY/MM/DD" in `tz`.
export function toAestDateStr(d: Date, tz = DEFAULT_TZ): string {
  return formatInTimeZone(d, tz, 'yyyy/MM/dd')
}

// Converts a UTC Date to "YYYY-MM-DD" in `tz`.
export function toAestDay(d: Date, tz = DEFAULT_TZ): string {
  return formatInTimeZone(d, tz, 'yyyy-MM-dd')
}

// Returns today's date as "YYYY-MM-DD" in `tz`.
export function todayInTz(tz = DEFAULT_TZ): string {
  return formatInTimeZone(new Date(), tz, 'yyyy-MM-dd')
}

// Returns the current moment as "YYYY/MM/DD HH:MM" in `tz` — the user-timezone
// analogue of the device-local localDatetimeString() in lib/utils. Use for any
// date/datetime a workout write stamps so a log made near midnight on a device set
// to a different tz lands on the user's calendar day, not the device's (WK-16).
export function nowDatetimeInTz(tz = DEFAULT_TZ): string {
  return formatInTimeZone(new Date(), tz, 'yyyy/MM/dd HH:mm')
}

// Returns 0=Mon … 6=Sun for the current moment in `tz`.
export function todayDayOfWeek(tz = DEFAULT_TZ): number {
  return (toZonedTime(new Date(), tz).getDay() + 6) % 7
}

// Returns the Monday of the current week as "YYYY-MM-DD" in `tz`.
export function startOfWeekInTz(tz = DEFAULT_TZ): string {
  const today = todayInTz(tz)
  const dow = todayDayOfWeek(tz) // 0=Mon … 6=Sun
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - dow)
  return formatInTimeZone(d, 'UTC', 'yyyy-MM-dd')
}

// Returns the Monday on/before an arbitrary "YYYY-MM-DD" day string — the same Mon-Sun week
// convention as startOfWeekInTz, but for a historical date rather than "now". Used to bucket a
// day-by-day range into weekly totals (cardio trends).
export function weekStartForDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7 // 0=Mon … 6=Sun
  d.setUTCDate(d.getUTCDate() - dow)
  return formatInTimeZone(d, 'UTC', 'yyyy-MM-dd')
}

/**
 * A UTC millisecond timestamp as a time of day in `tz` — now exactly `formatTimeOfDay` (RV-208 ①).
 * It used its own `h:mmaaa`, so Health → Day read "7:35am" beside Home's "7:35 AM" and the activity
 * list's "7:35 am": three renderings of one moment. Kept as a name so its callers need no edit.
 */
export function fmtAest(ms: number, tz = DEFAULT_TZ): string {
  return formatTimeOfDay(ms, tz)
}

/**
 * Formats an instant as a time of day — "7:05 am" — in `tz`, NOT the device's timezone.
 *
 * `toLocaleTimeString` without an explicit `timeZone` renders in whatever zone the *device* is set
 * to, which silently disagrees with every stored value the moment the two differ — the same class of
 * bug as `new Date().toISOString().slice(0,10)`, and just as invisible while you are sitting in the
 * zone the data was recorded in. Six user-facing screens formatted times that way; this is the one
 * place that decides how a clock time is rendered.
 *
 * `h:mm aaa` is byte-identical to the `en-AU` output it replaced, so adopting it changes the zone
 * without changing the look.
 *
 * Accepts an ISO string or epoch millis. Returns '' for an unparseable input rather than
 * "Invalid Date" — a broken timestamp should render as absent, not as a word.
 */
export function formatTimeOfDay(at: string | number | Date, tz = DEFAULT_TZ): string {
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  return formatInTimeZone(d, tz, 'h:mm aaa')
}

/**
 * An instant as its calendar day and time of day in `tz` — "15 Sept, 7:05 am". The two halves are
 * `formatDateDisplay(…, 'short')` of the day in `tz` and `formatTimeOfDay`, so it reads the same as
 * either on its own. For a timestamp shown with its date (a last-sync time, a record's span), where
 * `toLocaleString()` would have rendered the device's zone. '' for an unparseable input.
 */
export function formatDayAndTime(at: string | number | Date, tz = DEFAULT_TZ): string {
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  return `${formatDateDisplay(toAestDay(d, tz), 'short')}, ${formatTimeOfDay(d, tz)}`
}

// Formats an instant as "HH:MM" (24-hour) in `tz` — for a clock time that gets PERSISTED
// (activity_logs.start_time/end_time). Four sites built this from the device's own getHours(),
// which stores whatever the phone's clock said rather than the user's wall time; unlike a
// rendering bug, that value is wrong in the database forever.
export function msToHHMMInTz(at: string | number | Date, tz = DEFAULT_TZ): string {
  const d = at instanceof Date ? at : new Date(at)
  return formatInTimeZone(d, tz, 'HH:mm')
}

/**
 * A clock time given as minutes since local midnight, in the app's one time-of-day form: "6:40 am".
 *
 * LB-183. `formatTimeOfDay` takes an INSTANT and is right for those. A value that is already a
 * wall-clock minute (a sleep onset, a chart axis) must not be turned back into a Date to reuse it,
 * because that re-applies a timezone to a number that has none, which is the bug this file exists to
 * stop. This is the sibling for that shape, and it matches `formatTimeOfDay`'s output exactly.
 *
 * Rounds the whole value BEFORE splitting it, so 419.6 reads "7:00 am", never "6:60 am". Wraps into
 * one day, so -20 is "11:40 pm" and 1450 is "12:10 am".
 */
export function formatMinutesOfDay(minutes: number): string {
  if (!Number.isFinite(minutes)) return ''
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h24 = Math.floor(wrapped / 60)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(wrapped % 60).padStart(2, '0')} ${h24 < 12 ? 'am' : 'pm'}`
}

// Formats a "HH:MM" 24-hour time string in the app's one time-of-day form, "8:30 am".
// LB-183: it used to print "8:30am", a fourth form beside formatTimeOfDay's; it now delegates.
export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return formatMinutesOfDay(h * 60 + m)
}

// Returns the UTC Date for midnight-in-tz today (used for accurate i-days-ago arithmetic).
// e.g. at 9 AM AEST, Date.now() - 86400000 is NOT "yesterday AEST midnight" — this is.
// On a midnight-gap day (Cairo 24 Apr 2026, Havana) it is the first instant of the day (01:00), the
// same instant `dateStrMidnightInTz` gives, never 23:00 the evening before (#4287).
export function todayMidnightUtc(tz = DEFAULT_TZ): Date {
  return dateStrMidnightInTz(todayInTz(tz), tz)
}

// Converts a "YYYY-MM-DD" date string into the UTC Date for the first instant of that local day in `tz`.
// That is 00:00 everywhere except where the clocks skip midnight on the change day (Africa/Cairo on
// 24 Apr 2026, America/Havana): 00:00 does not exist there, `fromZonedTime` answers with 23:00 on the
// day before, and a window or label built from it names the wrong day (#4268). The day then begins at
// the instant the clock first reads the asked date (01:00).
export function dateStrMidnightInTz(dateStr: string, tz = DEFAULT_TZ): Date {
  const t = fromZonedTime(`${dateStr}T00:00:00`, tz)
  if (!(t.getTime() === t.getTime()) || formatInTimeZone(t, tz, 'yyyy-MM-dd') >= dateStr) return t
  // Skipped midnight: find the first instant whose local date has reached `dateStr`. A gap is at most
  // a few hours, so the answer lies within 6 h after the (early) answer above.
  let lo = t.getTime()
  let hi = lo + 6 * 3_600_000
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (formatInTimeZone(new Date(mid), tz, 'yyyy-MM-dd') >= dateStr) hi = mid
    else lo = mid
  }
  return new Date(hi)
}

/** Minutes the zone sits ahead of UTC at an instant (`formatInTimeZone`, i.e. Intl, is exact at a
 *  transition; date-fns-tz's `getTimezoneOffset` is not). */
export function utcOffsetMin(atMs: number, tz: string): number {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(formatInTimeZone(new Date(atMs), tz, 'xxx'))
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
}

/**
 * Reads an instant as the wall-clock minute of the local day it falls on (minutes since the clock read
 * 00:00), where `dayStartMs` is that day's local midnight. Minutes elapsed since midnight are an hour
 * out after a daylight-saving change, so a chart whose x-axis is the clock face needs this one. A
 * 25-hour day reads its repeated hour twice (the same minute value) and a 23-hour day skips the missing
 * one. An instant outside the day lands outside 0–1439, as it does in elapsed minutes: where the change
 * falls at midnight (Havana), `dayStartMs` is the first instant of the day, which reads 01:00 and so
 * reads 60 (#4268). Only a day that is not 24 hours long pays for the zone lookup.
 *
 * `dayStartMs` must be the first instant of its local day (`dateStrMidnightInTz` or `todayMidnightUtc`),
 * not a hand-built 00:00 that a midnight-gap day does not have.
 */
export function wallClockMinuteReader(dayStartMs: number, tz = DEFAULT_TZ): (atMs: number) => number {
  const startOffset = utcOffsetMin(dayStartMs, tz)
  const DAY_MIN = 1440
  const wallAtStart = Math.floor(dayStartMs / 60_000) + startOffset
  const wallOfDay = ((wallAtStart % DAY_MIN) + DAY_MIN) % DAY_MIN
  if (wallOfDay === 0 && utcOffsetMin(dayStartMs + 86_400_000, tz) === startOffset) {
    return atMs => Math.floor((atMs - dayStartMs) / 60_000)
  }
  // Where the change falls at local midnight (Havana, 00:00 -> 01:00) the day starts at 01:00, not 00:00.
  // Anchor on what the clock reads there (60) instead of assuming 0, so 01:00 on the clock is minute 60
  // and not 0. (A start that reads late the evening before, as this helper's callers once got, anchors
  // negative.)
  const clockAtStart = wallOfDay > DAY_MIN / 2 ? wallOfDay - DAY_MIN : wallOfDay
  const byQuarterHour = new Map<number, number>()
  return atMs => {
    const key = Math.floor(atMs / 900_000)
    let offset = byQuarterHour.get(key)
    if (offset === undefined) {
      offset = utcOffsetMin(atMs, tz)
      byQuarterHour.set(key, offset)
    }
    return clockAtStart + Math.floor((atMs - dayStartMs) / 60_000) + (offset - startOffset)
  }
}

/** The wall-clock minutes a day's clock jumps over: `[fromMin, toMin)` never reads on the clock. */
export interface ClockSkip { fromMin: number; toMin: number }

/**
 * The hour the clock skips on a spring-forward day (02:00 → 03:00 reads `{ fromMin: 120, toMin: 180 }`),
 * or null on any other day. A series on `wallClockMinuteReader` minutes jumps by that much across the
 * transition though no time passed, so a "no data for N minutes" test must close the skip first
 * (`closeClockSkip`). A fall-back day needs nothing: its minutes only step backward, never a false gap.
 * `dayStartMs` is the day's first instant. Where the change falls at midnight itself (Havana, 00:00 →
 * 01:00) there is no 00:00: `dateStrMidnightInTz` returns the instant the day begins, which reads 01:00,
 * and the skip is the day's first hour (`{ fromMin: 0, toMin: 60 }`). Like `wallClockMinuteReader`, it
 * expects `dayStartMs` to be the first instant of its local day, from `dateStrMidnightInTz` or
 * `todayMidnightUtc`.
 */
export function clockSkipOnDay(dayStartMs: number, tz = DEFAULT_TZ): ClockSkip | null {
  const startOffset = utcOffsetMin(dayStartMs, tz)
  const startClock = formatInTimeZone(new Date(dayStartMs), tz, 'HH:mm')
  if (startClock !== '00:00' && startClock < '12:00') {
    const [h, m] = startClock.split(':').map(Number)
    return { fromMin: 0, toMin: h * 60 + m }
  }
  if (utcOffsetMin(dayStartMs + 86_400_000, tz) === startOffset) return null
  const STEP = 900_000 // transitions fall on a quarter hour
  const before = startOffset
  for (let t = dayStartMs + STEP; t <= dayStartMs + 26 * 3_600_000; t += STEP) {
    const offset = utcOffsetMin(t, tz)
    if (offset !== before) {
      if (offset < before) return null
      if (formatInTimeZone(new Date(dayStartMs), tz, 'HH:mm') !== '00:00') return { fromMin: 0, toMin: offset - before }
      return { fromMin: Math.floor((t - dayStartMs) / 60_000) + (before - startOffset), toMin: Math.floor((t - dayStartMs) / 60_000) + (offset - startOffset) }
    }
  }
  return null
}

/** A wall-clock minute with the skipped hour taken out, so a difference of two is the time elapsed. */
export function closeClockSkip(minute: number, skip: ClockSkip | null | undefined): number {
  return skip && minute >= skip.toMin ? minute - (skip.toMin - skip.fromMin) : minute
}

/** An ISO date-time as an instant. With an offset it is that instant; without one it is the wall clock
 *  in `tz`. */
export function localDateTimeToDate(dateTime: string, tz = DEFAULT_TZ): Date {
  return /(Z|[+-]\d{2}:?\d{2})$/i.test(dateTime) ? new Date(dateTime) : fromZonedTime(dateTime, tz)
}

/** The instant a local wall-clock "HH:MM" on `dateStr` names in `tz` (so DST-correct), or null when
 *  `hhmm` is not a time of day. The inverse of `msToHHMMInTz` for a known date. */
export function localClockTimeToDate(dateStr: string, hhmm: string | null | undefined, tz = DEFAULT_TZ): Date | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '')
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return fromZonedTime(`${dateStr}T${String(h).padStart(2, '0')}:${m[2]}:00`, tz)
}

// Seconds elapsed since local-midnight-today in `tz`, clamped to [0, 86400].
// Used to treat "today" as a partial day for cumulative per-day metrics
// (e.g. Oura non-wear time) instead of assuming a full 86,400 s.
export function secondsSinceLocalMidnight(tz = DEFAULT_TZ): number {
  return Math.min(86400, Math.max(0, (Date.now() - todayMidnightUtc(tz).getTime()) / 1000))
}

// Parses a "YYYY-MM-DD" or "YYYY/MM/DD" date string, validates it is a real
// calendar date, and returns it normalized to "YYYY/MM/DD" (or null if invalid).
// Guards route params against malformed input (wrong separator, "2026-06-31",
// month 00/13) that would otherwise build an invalid Date and throw
// "Invalid time value" deep in downstream date arithmetic.
export function normalizeDateParam(input: string): string | null {
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(input)
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (
    probe.getUTCFullYear() !== y ||
    probe.getUTCMonth() !== mo - 1 ||
    probe.getUTCDate() !== d
  ) return null
  return `${m[1]}/${m[2]}/${m[3]}`
}

// Same validation as normalizeDateParam but returns the DASH form ('YYYY-MM-DD').
// Use for consumers that do dash-based arithmetic (string.split('-'), dash-keyed DB
// rows) — feeding them normalizeDateParam's slash output is how zone-minutes and
// training-stress went feature-dead (J-8/J-9). Kept separate from normalizeDateParam
// so its 10 existing importers keep the slash form they expect.
export function normalizeDateParamIso(input: string): string | null {
  const slash = normalizeDateParam(input)
  return slash === null ? null : slash.replace(/\//g, '-')
}

/**
 * Is this a real calendar day, not merely a date-SHAPED string?
 *
 * The `^\d{4}[-/]\d{2}[-/]\d{2}$` regexes scattered through the route schemas bound the shape and
 * nothing else, so `2026-13-45`, `2026-02-31` and `0000-00-00` all pass and then fail at the
 * Postgres driver as `[pg 22008]` — a client input error recorded as a server fault (Q-496).
 * Measured: `POST /api/day-checkin {"date":"2026-13-45"}` answered **500** and wrote an
 * `error_events` row; the same value through `/api/sync/push` echoed the whole INSERT statement back
 * to the caller.
 *
 * `Date` will not refuse those — it normalises Feb 31 to March 3 — so the test is a round trip:
 * a value that is not its own zero-day shift was never that day.
 */
export function isCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(dateStr)) return false
  const iso = dateStr.replace(/\//g, '-')
  return shiftDateStr(iso, 0) === iso
}

// Shifts a YYYY-MM-DD string by N calendar days without touching toISOString().
//
// The year is padded to four digits (Q-497). Month and day always were; the year was the one field
// without it, so a year under 1000 emitted `999-01-01` — three digits, which sorts BEFORE
// `1000-01-01` in any string comparison and silently reorders a range.
//
// **This does NOT make the output safe to compare as a string in a loop bound**, and it is worth
// being exact about why, because the obvious reading is that it does. `padStart` cannot help at the
// TOP of the range: one day after `9999-12-31` is `10000-01-01`, five digits, and
// `'10000-01-01' <= '9999-12-31'` is `true` because `'1' < '9'`. Two admin routes looped ~29M times
// on exactly that. A `YYYY-MM-DD` contract cannot express a five-digit year, so the fix belongs at
// the call site: iterate a validated day COUNT, never `for (d = start; d <= end; …)`.
//
// The 0–99 year range is corrected inside the function (Q-329) — `Date.UTC` would otherwise read it
// as 1900+y and move a first-century date by ~1,900 years.
export function shiftDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const shifted = new Date(Date.UTC(y, m - 1, d + days))
  // `Date.UTC` applies the legacy two-digit-year mapping: a year of 0–99 is read as 1900+y, so
  // `shiftDateStr('0001-01-01', -1)` returned **1900-12-31** instead of 0000-12-31 — off by ~1,900
  // years, silently (Q-329). Undo it for exactly that range and leave every ordinary year on the
  // path all the existing tests cover.
  //
  // Deliberately a correction rather than a rebuild: constructing in a safe year and re-stamping
  // was tried first and is WRONG — anchoring on 2000 (a leap year) makes `2026-03-01` minus a day
  // return March 1 again, because the intermediate lands on Feb 29 and re-stamping a non-leap year
  // rolls it forward. The conditional keeps that whole class out of the common path.
  if (y >= 0 && y < 100) shifted.setUTCFullYear(shifted.getUTCFullYear() - 1900)
  return [
    String(shifted.getUTCFullYear()).padStart(4, '0'),
    String(shifted.getUTCMonth() + 1).padStart(2, '0'),
    String(shifted.getUTCDate()).padStart(2, '0'),
  ].join('-')
}

/**
 * A slash-separated calendar-day key (`YYYY/MM/DD`) in the given timezone, optionally N days back.
 *
 * This is the key the calendar/week-strip surfaces bucket by, and it must match how the server
 * buckets day summaries — which since Q-144 is the **user's** zone, not `DEFAULT_TZ`. It existed as
 * two identical copies hardcoded to `DEFAULT_TZ` (`session-select-content.tsx`,
 * `workout-select-content.tsx`), which is how Q-163's four listed sites turned out to be six. One
 * copy, taking the zone explicitly, so a caller cannot silently get Brisbane's day.
 *
 * `at` is injectable so a test can pin BOTH sides of the comparison — a zone-straddling
 * assertion against the real clock only fails during the hours it straddles.
 */
export function dayKeyInTz(tz: string, daysAgo = 0, at: Date = new Date()): string {
  return shiftDateStr(formatInTimeZone(at, tz, 'yyyy-MM-dd'), -daysAgo).replace(/-/g, '/')
}

/**
 * The instant of local midnight `daysAgo` calendar days before `at`'s day in `tz` — the start of a
 * "last N days" window, so it begins at the user's midnight rather than `now − N×24h` (#3117).
 * DST-correct because the day is shifted as a calendar date before it is turned back into an instant.
 */
export function midnightDaysAgoInTz(tz: string, daysAgo: number, at: Date = new Date()): Date {
  return dateStrMidnightInTz(dayKeyInTz(tz, daysAgo, at).replace(/\//g, '-'), tz)
}

/**
 * The instant of the local midnight that ENDS the day `at` falls on in `tz`: the start of the next
 * local day. DST-correct for the same reason as `midnightDaysAgoInTz`: the calendar date is
 * shifted first, then turned back into an instant, so a 23- or 25-hour day still ends at 00:00
 * local and never at `at + 86400000` (#3700).
 */
export function nextMidnightInTz(tz: string, at: Date = new Date()): Date {
  return dateStrMidnightInTz(shiftDateStr(formatInTimeZone(at, tz, 'yyyy-MM-dd'), 1), tz)
}

// Whole calendar days between two date strings ('YYYY-MM-DD' or 'YYYY/MM/DD', either
// separator). UTC-day arithmetic on pure date keys — matches shiftDateStr's semantics.
// Positive when `toStr` is after `fromStr`.
export function daysBetweenDateStrs(fromStr: string, toStr: string): number {
  const norm = (s: string) => s.replace(/\//g, '-') + 'T00:00:00Z'
  const from = new Date(norm(fromStr)).getTime()
  const to = new Date(norm(toStr)).getTime()
  return Math.round((to - from) / 86_400_000)
}

/** How long ago a calendar day was, counted in days: "today", "yesterday", "3 days ago". */
export const daysAgoText = (days: number): string =>
  days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`

export type DateDisplayStyle =
  | 'short'
  | 'long'
  | 'weekday'
  | 'weekday-date'
  | 'weekday-date-long'

// The option bag for each style, in one place so a call site never spells its own (LB-125).
const DATE_DISPLAY_OPTIONS: Record<DateDisplayStyle, Intl.DateTimeFormatOptions> = {
  short: { month: 'short', day: 'numeric' },
  long: { weekday: 'long', day: 'numeric', month: 'long' },
  weekday: { weekday: 'short' },
  'weekday-date': { weekday: 'short', day: 'numeric', month: 'short' },
  'weekday-date-long': { weekday: 'long', day: 'numeric', month: 'short' },
}

/**
 * Display formatter for a raw 'YYYY-MM-DD' or 'YYYY/MM/DD' date string. Returns the raw input
 * unchanged if it doesn't parse as a date.
 *
 * **The strings below are measured, not described** — every one is pinned in
 * `__tests__/date-utils.test.ts`, because the previous version of this comment claimed `'short'`
 * gave "Jan 5" and `'long'` gave "Monday, 5 January", and a review quoted it as evidence of what
 * a screen rendered (LB-125). `en-AU` produces neither. For 2026-09-15, a Tuesday:
 *
 * - `short`             → `15 Sept`            — sheet/card labels
 * - `long`              → `Tuesday 15 September` — detail headers
 * - `weekday`           → `Tue`
 * - `weekday-date`      → `Tue, 15 Sept`
 * - `weekday-date-long` → `Tuesday 15 Sept`
 *
 * Three things about `en-AU` that are easy to get wrong from memory. It is **day-first**, so the
 * month never leads. Its `month: 'short'` is **not** a uniform three-letter abbreviation — June,
 * July and Sept are four characters, so these labels are ragged-width in a column. And it emits a
 * comma after a **short** weekday but not after a long one, which is the likeliest origin of the
 * "Monday, 5 January" that was in this comment for months.
 *
 * **Deliberately device-local, with no timezone parameter.** The input is a date *string* — a
 * calendar day already resolved in the user's timezone by whoever produced it — not an instant, so
 * there is nothing left to convert. Re-rendering the local Date below under an explicit `timeZone`
 * would reintroduce Q-130 rather than prevent it: on a device ahead of that zone, local midnight
 * falls on the previous day there.
 */
export function formatDateDisplay(raw: string, style: DateDisplayStyle = 'short'): string {
  // Component-wise, for the reason this function used to ignore: `new Date('2026-07-06')` parses
  // as UTC midnight, so west of UTC it renders the previous day (Q-130). Correct on the owner's
  // Brisbane device, off by one everywhere behind UTC.
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(raw)
  if (!m) return raw
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (isNaN(d.getTime())) return raw
  // A runtime whose `Intl` is missing or ignores the options (Hermes on the phone) hands back the
  // input's own digits, or throws, and the screen printed the raw "2026-11-23" (#4223). Every style
  // names a month or a weekday, so a result with no letter in it did not format: spell it out.
  try {
    const shown = d.toLocaleDateString('en-AU', DATE_DISPLAY_OPTIONS[style])
    if (/[A-Za-z]/.test(shown)) return shown
  } catch {
    // fall through to the plain spelling
  }
  return spellDateDisplay(d, style)
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** `formatDateDisplay` without `Intl`: the same word order as en-AU, months and weekdays in three letters where it abbreviates. */
function spellDateDisplay(d: Date, style: DateDisplayStyle): string {
  const day = d.getDate()
  const month = MONTH_NAMES[d.getMonth()]
  const weekday = WEEKDAY_NAMES[d.getDay()]
  switch (style) {
    case 'short': return `${day} ${month.slice(0, 3)}`
    case 'long': return `${weekday} ${day} ${month}`
    case 'weekday': return weekday.slice(0, 3)
    case 'weekday-date': return `${weekday.slice(0, 3)}, ${day} ${month.slice(0, 3)}`
    case 'weekday-date-long': return `${weekday} ${day} ${month.slice(0, 3)}`
  }
}

/**
 * 'YYYY-MM-DD' → `6 July`. **Not "Jul 6"** — that is what this comment claimed until LB-125, and
 * the string is unreachable: see `formatDateDisplay` above for why `en-AU` renders neither that
 * order nor that abbreviation.
 *
 * Kept as a named alias rather than a second implementation: it carried a byte-identical copy of
 * the `'short'` option bag, which is the duplication this entry is about. Delegating also means it
 * now accepts slash-separated input and passes a non-date through, as `formatDateDisplay` does.
 */
export function formatDayShort(isoDay: string): string {
  return formatDateDisplay(isoDay, 'short')
}

/** Whole years from a 'YYYY-MM-DD' date of birth to `now`. null when unknown or
 *  out of a sane human range. Used for age-predicted HRmax. */
export function ageFromDob(dob: string | undefined | null, now: Date): number | null {
  if (!dob) return null
  const birth = new Date(dob)
  if (isNaN(birth.getTime())) return null
  let age = now.getFullYear() - birth.getFullYear()
  const m = now.getMonth() - birth.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age--
  return age > 0 && age < 120 ? age : null
}
