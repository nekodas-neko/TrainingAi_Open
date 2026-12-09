/**
 * #4412. The one place a Coach chart's label is read against a row's own date or month.
 *
 * This is a reader, not a formatter: it takes the words a model wrote ("Tue 1st Dec", "December 1",
 * "01 dec 2026") and says which parts they name, so they can be compared with the parts of the row's
 * date. The app's one date formatter stays `formatDateDisplay`; the source line still prints through it.
 *
 * Accepted for a date: the ISO day with `-` or `/`, and any unambiguous spelling of the day with a month
 * *name*: day and month in either order, month short or long, an optional weekday short or long, an
 * optional year, an optional ordinal ("1st"), an optional leading zero, with or without commas. A weekday
 * alone ("Tue", "Tuesday") names a day by its weekday. A numeric day and month ("1/12") is refused: the app
 * never shows a date that way (`formatDateDisplay` always names the month), and it reads as two different
 * days (1 December or 12 January).
 */

import { capitalize } from '@trainingai/shared/format/capitalize'
import { MONTH_NAMES, WEEKDAY_NAMES } from '@trainingai/shared/date-utils'

export const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

// The names are `date-utils`' (one definition); this reader compares them lower-cased.
const WEEKDAYS = WEEKDAY_NAMES.map(n => n.toLowerCase())
const MONTHS = MONTH_NAMES.map(n => n.toLowerCase())

/** Spellings of a weekday beyond its full name and first three letters. */
const WEEKDAY_ALIASES: Record<string, number> = { tues: 2, weds: 3, wednes: 3, thur: 4, thurs: 4 }

/** `Sun`..`Sat` (index 0..6) by its spelling: short (3 letters, "tues", "weds" and "thurs" too) or long. */
function weekdayIndex(word: string): number {
  const w = word.replace(/\.$/, '')
  if (Object.hasOwn(WEEKDAY_ALIASES, w)) return WEEKDAY_ALIASES[w]
  for (let i = 0; i < 7; i++) {
    const full = WEEKDAYS[i]
    if (w === full || w === full.slice(0, 3)) return i
  }
  return -1
}

/** January..December (0..11) by its spelling: three letters, "sept", or the full name. */
function monthIndex(word: string): number {
  const w = word.replace(/\.$/, '')
  for (let i = 0; i < 12; i++) {
    const full = MONTHS[i]
    if (w === full || w === full.slice(0, 3) || (i === 8 && w === 'sept')) return i
  }
  return -1
}

/** What a label names. `kind: 'none'` is a label that reads as no date at all. */
export type LabelParts =
  | { kind: 'iso'; y: number; m: number; d: number }
  | { kind: 'words'; weekday: number | null; day: number | null; month: number | null; year: number | null; weekOf?: true }
  | { kind: 'none' }

const NONE: LabelParts = { kind: 'none' }

/** Reads a label once. Memoise the result when comparing it with many rows. */
export function readLabel(label: string): LabelParts {
  const text = tidy(label).replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text)
  if (iso) return { kind: 'iso', y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) }
  if (text === '' || !/[a-z]/.test(text)) return NONE
  // "Week of 3 Nov" and "w/c 3 Nov" name a week by its first day; only a week row accepts them (`labelNamesDay`).
  const weekPrefix = /^(?:week of|w\/c) /.exec(text)
  if (weekPrefix) {
    const inner = readLabel(text.slice(weekPrefix[0].length))
    return inner.kind === 'words' && inner.day !== null && inner.weekday === null ? { ...inner, weekOf: true } : NONE
  }
  let weekday: number | null = null
  let day: number | null = null
  let month: number | null = null
  let year: number | null = null
  for (const token of text.split(' ')) {
    if (token === 'of' || token === 'the') continue
    const wd = weekdayIndex(token)
    if (wd >= 0) { if (weekday !== null) return NONE; weekday = wd; continue }
    const mo = monthIndex(token)
    if (mo >= 0) { if (month !== null) return NONE; month = mo; continue }
    const num = /^(\d{1,4})(st|nd|rd|th)?\.?$/.exec(token)
    if (!num) return NONE
    const n = Number(num[1])
    if (num[1].length === 4 && !num[2]) { if (year !== null) return NONE; year = n; continue }
    if (n < 1 || n > 31 || num[1].length > 2) return NONE
    if (day !== null) return NONE
    day = n
  }
  // A day with no month ("1", "Tue 1") or a month with no day ("Dec", "Dec 2026") names no day.
  if ((day === null) !== (month === null)) return NONE
  if (weekday === null && day === null) return NONE
  return { kind: 'words', weekday, day, month, year }
}

/** The parts of a row's own date, computed once per row. */
export type DateParts = { y: number; m: number; d: number; weekday: number }

export function dateParts(iso: string): DateParts | null {
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(iso)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  return { y, m: mo, d, weekday: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() }
}

/** Does a label name this row's day? Every part the label states must be the row's. */
export function labelNamesDay(label: LabelParts, row: DateParts, weekRow = false): boolean {
  if (label.kind === 'iso') return label.y === row.y && label.m === row.m && label.d === row.d
  if (label.kind !== 'words') return false
  if (label.weekOf && !weekRow) return false
  if (label.weekday !== null && label.weekday !== row.weekday) return false
  if (label.day === null && label.month === null) return label.weekday !== null && label.year === null
  if (label.day !== row.d || label.month !== row.m - 1) return false
  return label.year === null || label.year === row.y
}

/** Does a label name this row's month (`yyyy-MM`)? "2026-11", "Nov", "November 2026". */
export function labelNamesMonth(text: string, y: number, m: number): boolean {
  const t = tidy(text).replace(/,/g, ' ').replace(/\s+/g, ' ')
  const iso = /^(\d{4})[-/](\d{1,2})$/.exec(t)
  if (iso) return Number(iso[1]) === y && Number(iso[2]) === m
  let month: number | null = null
  let year: number | null = null
  for (const token of t.split(' ')) {
    const mo = monthIndex(token)
    if (mo >= 0) { if (month !== null) return false; month = mo; continue }
    if (/^\d{4}$/.test(token)) { if (year !== null) return false; year = Number(token); continue }
    return false
  }
  return month === m - 1 && (year === null || year === y)
}

/** A row name that is a weekday ("Fri", from `avgVolumeByWeekday`): the label may spell it long or short. */
export function labelNamesWeekdayOf(label: string, name: string): boolean {
  const a = weekdayIndex(tidy(label))
  return a >= 0 && a === weekdayIndex(tidy(name))
}

const MONTH_SHORT = MONTHS.map(m => capitalize(m.slice(0, 3)))

/** "Nov 2026" for the source line of a month-keyed series. */
export function monthYear(period: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period)
  return m ? `${MONTH_SHORT[Number(m[2]) - 1]} ${m[1]}` : period
}

/** The forms a date label may take, said to the model in a refusal. */
export const ACCEPTED_DATE_FORMS =
  'the row\'s own date, as 2026-12-01 or as day and month with the month named (1 Dec, Dec 1, Tue 1 Dec, 1st December, ' +
  'December 1 2026; weekday, year and ordinal are optional). Not 1/12'
