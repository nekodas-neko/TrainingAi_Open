import { describe, it, expect, vi, afterEach } from 'vitest'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { isCalendarDate, shiftDateStr, aestMidnight, toAestDay, normalizeDateParam, normalizeDateParamIso, dateStrMidnightInTz, todayMidnightUtc, todayInTz, ageFromDob, weekStartForDay, formatDateDisplay, formatDayShort, dayKeyInTz, midnightDaysAgoInTz, clockSkipOnDay, closeClockSkip, wallClockMinuteReader, formatDayAndTime } from '../date-utils'

describe('ageFromDob', () => {
  const today = new Date('2026-07-22T00:00:00Z')
  it('computes whole years and handles the pre-birthday case', () => {
    expect(ageFromDob('1996-01-10', today)).toBe(30)
    expect(ageFromDob('1996-12-31', today)).toBe(29) // birthday not yet reached this year
  })
  it('returns null for a missing or invalid DOB', () => {
    expect(ageFromDob(null, today)).toBeNull()
    expect(ageFromDob('not-a-date', today)).toBeNull()
  })
})

describe('isCalendarDate (Q-496)', () => {
  // The shape regexes in the route schemas accept all three of these, and Postgres then refuses
  // them as `[pg 22008]` — a client input error recorded as a server fault. Measured:
  // `POST /api/day-checkin {"date":"2026-13-45"}` answered 500 and wrote an `error_events` row.
  it('rejects a date-shaped string that is not a real day', () => {
    expect(isCalendarDate('2026-13-45')).toBe(false)
    expect(isCalendarDate('2026-02-31')).toBe(false)
    expect(isCalendarDate('0000-00-00')).toBe(false)
    expect(isCalendarDate('2026-00-10')).toBe(false)
  })

  it('accepts a real day in either separator, because the client emits slashes', () => {
    expect(isCalendarDate('2026-08-17')).toBe(true)
    expect(isCalendarDate('2026/08/17')).toBe(true)
    expect(isCalendarDate('2024-02-29')).toBe(true)   // a real leap day
  })

  it('rejects the non-leap Feb 29 that Date would silently roll to March 1', () => {
    expect(isCalendarDate('2026-02-29')).toBe(false)
  })

  it('rejects anything that is not date-shaped at all', () => {
    expect(isCalendarDate('')).toBe(false)
    expect(isCalendarDate('not-a-date')).toBe(false)
    expect(isCalendarDate('2026-8-1')).toBe(false)
  })
})

describe('shiftDateStr', () => {
  it('adds positive days', () => {
    expect(shiftDateStr('2026-06-28', 1)).toBe('2026-06-29')
    expect(shiftDateStr('2026-06-28', 6)).toBe('2026-07-04')
  })

  it('subtracts negative days', () => {
    expect(shiftDateStr('2026-06-29', -1)).toBe('2026-06-28')
    expect(shiftDateStr('2026-07-01', -30)).toBe('2026-06-01')
  })

  it('handles month boundaries', () => {
    expect(shiftDateStr('2026-01-31', 1)).toBe('2026-02-01')
    expect(shiftDateStr('2026-03-01', -1)).toBe('2026-02-28')
  })

  // Q-497. The year was the one field without width padding, so a year under 1000 emitted three
  // digits — and '999-01-01' sorts BEFORE '1000-01-01', silently reordering any string comparison.
  it('pads the year to four digits, so a low year still sorts correctly', () => {
    expect(shiftDateStr('1000-01-01', -1)).toBe('0999-12-31')
    expect(shiftDateStr('0999-12-31', 1)).toBe('1000-01-01')
    expect(shiftDateStr('0999-12-31', 1) > shiftDateStr('1000-01-01', -1)).toBe(true)
  })

  // Q-329. `Date.UTC` reads a year of 0–99 as 1900+y, so this returned 1900-12-31 — off by ~1,900
  // years, silently, on a value `normalizeDateParamIso` accepts (`\d{4}` matches `0050`). The
  // admin backfill route COMMITS, so it would have written recomputed scores onto 1950s dates.
  it('does not shift a first-century date by ~1,900 years', () => {
    expect(shiftDateStr('0001-01-01', -1)).toBe('0000-12-31')
    expect(shiftDateStr('0050-06-15', 1)).toBe('0050-06-16')
    expect(shiftDateStr('0099-12-31', 1)).toBe('0100-01-01')
  })

  // The boundary either side of the legacy mapping's range.
  it('leaves years at and above 100 alone', () => {
    expect(shiftDateStr('0100-01-01', -1)).toBe('0099-12-31')
    expect(shiftDateStr('0100-01-01', 1)).toBe('0100-01-02')
  })

  // The correction must not reach the common path — this is the case that killed the tempting
  // "construct in a safe year and re-stamp" rewrite, which returned March 1 here.
  it('still handles an ordinary non-leap February boundary', () => {
    expect(shiftDateStr('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftDateStr('2024-03-01', -1)).toBe('2024-02-29')
  })

  // The other half of Q-497, pinned so nobody reads the padding above as making string comparison
  // safe. It does not, and cannot: a 'YYYY-MM-DD' contract has no room for a five-digit year, and
  // padStart is a no-op on one. This is why the two admin range loops iterate a validated day COUNT
  // instead of `for (d = start; d <= end; …)` — that comparison ran ~29M times.
  it('cannot keep a five-digit year orderable — the reason range loops must not compare strings', () => {
    expect(shiftDateStr('9999-12-31', 1)).toBe('10000-01-01')
    expect('10000-01-01' <= '9999-12-31').toBe(true)
  })

  it('handles year boundaries', () => {
    expect(shiftDateStr('2025-12-31', 1)).toBe('2026-01-01')
    expect(shiftDateStr('2026-01-01', -1)).toBe('2025-12-31')
  })

  it('zero shift returns same date', () => {
    expect(shiftDateStr('2026-06-15', 0)).toBe('2026-06-15')
  })
})

describe('aestMidnight day overflow', () => {
  // Callers build an exclusive upper bound as aestMidnight(y, m, d + 1). On the
  // last day of a month that produces an invalid calendar date (e.g. Jun 31),
  // which previously threw "Invalid time value" when serialized — breaking
  // /api/workout-data and /api/progress-summary on every month-end day.
  it('rolls a day past month end into the next month without throwing', () => {
    expect(() => aestMidnight(2026, 6, 31)).not.toThrow()
    expect(toAestDay(aestMidnight(2026, 6, 31))).toBe('2026-07-01')
  })

  it('rolls past year end', () => {
    expect(toAestDay(aestMidnight(2026, 12, 32))).toBe('2027-01-01')
  })

  it('handles February correctly (non-leap year)', () => {
    expect(toAestDay(aestMidnight(2026, 2, 29))).toBe('2026-03-01')
  })

  it('leaves valid dates unchanged', () => {
    expect(toAestDay(aestMidnight(2026, 6, 30))).toBe('2026-06-30')
    expect(toAestDay(aestMidnight(2026, 1, 1))).toBe('2026-01-01')
  })
})

describe('normalizeDateParam', () => {
  it('accepts both hyphen and slash separators, normalizing to slash', () => {
    expect(normalizeDateParam('2026-07-06')).toBe('2026/07/06')
    expect(normalizeDateParam('2026/07/06')).toBe('2026/07/06')
  })

  it('rejects impossible calendar dates', () => {
    expect(normalizeDateParam('2026-06-31')).toBeNull() // June has 30 days
    expect(normalizeDateParam('2026-13-01')).toBeNull() // month 13
    expect(normalizeDateParam('2026-00-05')).toBeNull() // month 00
    expect(normalizeDateParam('2026-02-30')).toBeNull() // Feb 30
  })

  it('rejects malformed shapes', () => {
    expect(normalizeDateParam('2026-7-6')).toBeNull()   // unpadded
    expect(normalizeDateParam('06/07/2026')).toBeNull() // wrong order
    expect(normalizeDateParam('not-a-date')).toBeNull()
    expect(normalizeDateParam('')).toBeNull()
  })
})

describe('normalizeDateParamIso', () => {
  // Regression for J-8/J-9: dash-consuming routes (zone-minutes eachDay split('-'),
  // training-stress dateStrMidnightInTz) require the dash form; the slash form is
  // what made both features dead in production.
  it('returns the dash form for both input separators', () => {
    expect(normalizeDateParamIso('2026-07-06')).toBe('2026-07-06')
    expect(normalizeDateParamIso('2026/07/06')).toBe('2026-07-06')
  })

  it('rejects the same impossible/malformed dates as normalizeDateParam', () => {
    expect(normalizeDateParamIso('2026-06-31')).toBeNull()
    expect(normalizeDateParamIso('2026-13-01')).toBeNull()
    expect(normalizeDateParamIso('2026-7-6')).toBeNull()
    expect(normalizeDateParamIso('not-a-date')).toBeNull()
    expect(normalizeDateParamIso('')).toBeNull()
  })

  it('produces a value that feeds dateStrMidnightInTz without an Invalid Date', () => {
    const iso = normalizeDateParamIso('2026/07/19')!
    const midnight = dateStrMidnightInTz(iso, 'Australia/Brisbane')
    expect(Number.isNaN(midnight.getTime())).toBe(false)
  })
})

describe('formatDateDisplay (Q-130)', () => {
  // It did exactly what the comment on formatDayShort, the function directly below it, calls
  // forbidden: new Date(raw) parses as UTC midnight, so any device behind UTC rendered the day
  // before. Correct on the owner's Brisbane device, off by one in London or New York.
  //
  // Note the limit of this guard: CI runs in UTC, where the old implementation also produced the
  // right day, so these assertions only bite west of UTC. Verified by running this file under
  // `TZ=America/New_York` — 2 failed before the fix, 27 passed after.
  it('renders the same calendar day formatDayShort does, for both separators', () => {
    expect(formatDateDisplay('2026-07-06')).toBe(formatDayShort('2026-07-06'))
    expect(formatDateDisplay('2026/07/06')).toBe(formatDayShort('2026-07-06'))
  })

  // LB-125 folded formatDayShort into this function rather than leaving a byte-identical copy of
  // the 'short' option bag beside it. These are what that delegation newly buys; the equality
  // assertion above is what it must not break.
  it('formatDayShort now takes slashes and passes a non-date through', () => {
    expect(formatDayShort('2026/07/06')).toBe('6 July')
    expect(formatDayShort('not-a-date')).toBe('not-a-date')
  })

  it('names the right weekday in long form', () => {
    // 2026-07-06 is a Monday. Asserted whole rather than with toContain: the loose version passed
    // happily while this function's own header comment claimed it produced "Monday, 5 January",
    // and a review then quoted that comment as evidence of what a screen rendered (LB-125).
    expect(formatDateDisplay('2026-07-06', 'long')).toBe('Monday 6 July')
  })

  // #4223. The cause on the phone is not confirmed: the input is already a bare day, and a Node
  // run with real Intl passes with or without the fallback. This pins the fallback itself, with the
  // formatter stubbed to what a runtime without working Intl returns; the phone check pins the cause.
  it('spells the date out when the runtime formatter returns digits or throws', () => {
    const spy = vi.spyOn(Date.prototype, 'toLocaleDateString')
    try {
      spy.mockReturnValue('2026-11-23')
      expect(formatDateDisplay('2026-11-23', 'short')).toBe('23 Nov')
      spy.mockImplementation(() => { throw new RangeError('Incorrect locale information provided') })
      expect(formatDateDisplay('2026/09/15', 'long')).toBe('Tuesday 15 September')
      expect(formatDateDisplay('2026-09-15', 'weekday-date')).toBe('Tue, 15 Sep')
      expect(formatDateDisplay('2026-09-15', 'weekday')).toBe('Tue')
    } finally {
      spy.mockRestore()
    }
  })

  // LB-125. Every style's exact output, so the doc comment above the function can be checked
  // against something that runs. A comment that gets quoted as evidence is worse than none, and
  // that is precisely what happened to the old one.
  it('pins the exact string of every style', () => {
    const tue = '2026-09-15' // a Tuesday
    expect(formatDateDisplay(tue, 'short')).toBe('15 Sept')
    expect(formatDateDisplay(tue, 'long')).toBe('Tuesday 15 September')
    expect(formatDateDisplay(tue, 'weekday')).toBe('Tue')
    expect(formatDateDisplay(tue, 'weekday-date')).toBe('Tue, 15 Sept')
    expect(formatDateDisplay(tue, 'weekday-date-long')).toBe('Tuesday 15 Sept')
  })

  it('emits a comma after a short weekday but not after a long one', () => {
    // Surprising, and worth its own case: this asymmetry is the likeliest source of the
    // "Monday, 5 January" that sat in the doc comment. en-AU really does produce a comma here.
    expect(formatDateDisplay('2026-09-15', 'weekday-date')).toContain(', ')
    expect(formatDateDisplay('2026-09-15', 'weekday-date-long')).not.toContain(',')
    expect(formatDateDisplay('2026-09-15', 'long')).not.toContain(',')
  })

  it('is day-first, and month:short is not uniformly three letters', () => {
    // June, July and Sept are four characters in en-AU, so a column of these labels is
    // ragged-width. The old comment's "Jan 5" was wrong about the order AND unreachable for
    // three months of the year.
    expect(formatDateDisplay('2026-01-05', 'short')).toBe('5 Jan')
    expect(formatDateDisplay('2026-06-05', 'short')).toBe('5 June')
    expect(formatDateDisplay('2026-07-05', 'short')).toBe('5 July')
    expect(formatDateDisplay('2026-09-05', 'short')).toBe('5 Sept')
  })

  it('every style passes a non-date through unchanged', () => {
    const styles = ['short', 'long', 'weekday', 'weekday-date', 'weekday-date-long'] as const
    for (const style of styles) expect(formatDateDisplay('not-a-date', style)).toBe('not-a-date')
  })

  it('returns the raw input unchanged when it is not a date string', () => {
    expect(formatDateDisplay('not-a-date')).toBe('not-a-date')
    expect(formatDateDisplay('')).toBe('')
  })
})

describe('weekStartForDay', () => {
  it('returns the same date when it is already a Monday', () => {
    expect(weekStartForDay('2026-07-20')).toBe('2026-07-20') // a Monday
  })

  it('returns the preceding Monday for a mid-week date', () => {
    expect(weekStartForDay('2026-07-23')).toBe('2026-07-20') // Thursday -> Monday
  })

  it('returns the preceding Monday for a Sunday', () => {
    expect(weekStartForDay('2026-07-26')).toBe('2026-07-20') // Sunday -> Monday
  })

  it('handles a month boundary correctly', () => {
    expect(weekStartForDay('2026-08-02')).toBe('2026-07-27') // Sunday -> Monday, crossing months
  })
})

// Mirrors the [weekStartTz, weekEndNextTz) window built by
// getWeeklySetsByMuscleGroup (lib/data/postgres/slices/periodization.ts) —
// a session logged just after user-local Monday midnight must fall inside
// the new week's window, not the previous UTC-midnight-anchored week.
describe('user-local week window boundaries (AEST)', () => {
  const tz = 'Australia/Brisbane'
  const weekStart = '2026-07-13' // Monday
  const weekEnd = '2026-07-19'   // Sunday

  it('includes a session at Monday 08:00 AEST in the new week', () => {
    const weekStartTz = dateStrMidnightInTz(weekStart, tz)
    const weekEndNextTz = dateStrMidnightInTz(shiftDateStr(weekEnd, 1), tz)
    const mondayMorningAest = new Date('2026-07-12T22:00:00Z') // Mon 08:00 AEST (UTC+10)

    expect(mondayMorningAest.getTime() >= weekStartTz.getTime()).toBe(true)
    expect(mondayMorningAest.getTime() < weekEndNextTz.getTime()).toBe(true)
  })

  it('excludes a session at Sunday 23:00 AEST from the following week', () => {
    const weekStartTz = dateStrMidnightInTz(weekStart, tz)
    const sundayNightAest = new Date('2026-07-12T13:00:00Z') // Sun 13:00 UTC = Sun 23:00 AEST, the day before weekStart

    expect(sundayNightAest.getTime() < weekStartTz.getTime()).toBe(true)
  })

  it('excludes a session that lands on the next Monday just before local midnight', () => {
    const weekEndNextTz = dateStrMidnightInTz(shiftDateStr(weekEnd, 1), tz)
    const almostNextMonday = new Date('2026-07-19T13:59:00Z') // one minute before Mon 00:00 AEST

    expect(almostNextMonday.getTime() < weekEndNextTz.getTime()).toBe(true)
  })
})

describe('dateStrMidnightInTz in far-east zones and across a daylight-saving change (#3445)', () => {
  // A noon-UTC probe is already the next day at UTC+12..+14.
  it('is the start of the named day in Pacific/Auckland (UTC+13 in summer)', () => {
    expect(dateStrMidnightInTz('2026-12-15', 'Pacific/Auckland').toISOString()).toBe('2026-12-14T11:00:00.000Z')
  })

  it('is the start of the named day in Pacific/Kiritimati (UTC+14)', () => {
    expect(dateStrMidnightInTz('2026-12-15', 'Pacific/Kiritimati').toISOString()).toBe('2026-12-14T10:00:00.000Z')
  })

  it('bounds the 23 h spring-forward day in Sydney', () => {
    const ms = dateStrMidnightInTz('2026-10-05', 'Australia/Sydney').getTime() - dateStrMidnightInTz('2026-10-04', 'Australia/Sydney').getTime()
    expect(ms).toBe(23 * 3_600_000)
  })
})

describe('dateStrMidnightInTz where local midnight does not exist (#4268)', () => {
  const day = (iso: Date, tz: string) => formatInTimeZone(iso, tz, 'yyyy-MM-dd')
  it('is the first instant of the day in Cairo on its change day, not the evening before', () => {
    const d = dateStrMidnightInTz('2026-04-24', 'Africa/Cairo')
    expect(day(d, 'Africa/Cairo')).toBe('2026-04-24')
    expect(formatInTimeZone(d, 'Africa/Cairo', 'HH:mm')).toBe('01:00')
    expect(d.toISOString()).toBe('2026-04-23T22:00:00.000Z')
    expect(day(new Date(d.getTime() - 1), 'Africa/Cairo')).toBe('2026-04-23')
  })
  it('is the first instant of the day in Havana on its change day', () => {
    const d = dateStrMidnightInTz('2026-03-08', 'America/Havana')
    expect(day(d, 'America/Havana')).toBe('2026-03-08')
    expect(d.toISOString()).toBe('2026-03-08T05:00:00.000Z')
    expect(day(new Date(d.getTime() - 1), 'America/Havana')).toBe('2026-03-07')
  })
  it('still starts the days around a gap at 00:00', () => {
    expect(formatInTimeZone(dateStrMidnightInTz('2026-04-23', 'Africa/Cairo'), 'Africa/Cairo', 'HH:mm')).toBe('00:00')
    expect(formatInTimeZone(dateStrMidnightInTz('2026-04-25', 'Africa/Cairo'), 'Africa/Cairo', 'HH:mm')).toBe('00:00')
  })
  it('leaves Brisbane, New York and Sydney unchanged, DST days included', () => {
    const cases: Array<[string, string, string]> = [
      ['2026-03-08', 'Australia/Brisbane', '2026-03-07T14:00:00.000Z'],
      ['2026-03-08', 'America/New_York', '2026-03-08T05:00:00.000Z'],
      ['2026-11-01', 'America/New_York', '2026-11-01T04:00:00.000Z'],
      ['2026-10-04', 'Australia/Sydney', '2026-10-03T14:00:00.000Z'],
      ['2026-10-05', 'Australia/Sydney', '2026-10-04T13:00:00.000Z'],
      ['2027-04-04', 'Australia/Sydney', '2027-04-03T13:00:00.000Z'],
    ]
    for (const [d, tz, iso] of cases) expect(dateStrMidnightInTz(d, tz).toISOString()).toBe(iso)
  })
})

describe('dayKeyInTz (Q-163)', () => {
  // The calendar-day key the week strip, the streak card and the local-history fill all bucket by.
  // It existed as two copies hardcoded to DEFAULT_TZ, so a user outside Brisbane saw another zone's
  // day presented as their own — the fourth appearance of this class after Q-73, Q-144 and Q-148.
  it('returns each zone its OWN day when they straddle midnight', () => {
    // 2026-08-09 22:30 UTC. Brisbane is already on the 10th; New York is still on the 9th.
    const at = new Date('2026-08-09T22:30:00Z')
    const key = (tz: string) => dayKeyInTz(tz, 0, at)

    expect(key('Australia/Brisbane')).toBe('2026/08/10')
    expect(key('America/New_York')).toBe('2026/08/09')
    expect(key('Europe/London')).toBe('2026/08/09')
    // The bug was every one of these returning Brisbane's answer.
    expect(key('America/New_York')).not.toBe(key('Australia/Brisbane'))
  })

  it('counts days back within the caller zone, not UTC', () => {
    const at = new Date('2026-08-09T22:30:00Z')
    expect(dayKeyInTz('America/New_York', 1, at)).toBe('2026/08/08')
    expect(dayKeyInTz('Australia/Brisbane', 1, at)).toBe('2026/08/09')
  })

  it('uses slashes, because that is what the callers key their maps by', () => {
    expect(dayKeyInTz('Australia/Brisbane', 0, new Date('2026-08-09T02:00:00Z'))).toBe('2026/08/09')
  })

  it('crosses a month boundary correctly', () => {
    expect(dayKeyInTz('Australia/Brisbane', 1, new Date('2026-08-01T02:00:00Z'))).toBe('2026/07/31')
  })
})

// Q-489 — "yesterday" derived by subtracting 86,400,000 ms is wrong on a DST fall-back day.
//
// This is a **class** test, not a call-site test. Five sites built a calendar day from an ms offset
// (`toAestDay(new Date(Date.now() - 86_400_000), tz)` and friends); all five now shift the date
// string instead. Pinning the divergence itself means the test cannot go stale when a call site
// moves, and — the part that matters — **it needs no clock**. Both instants are passed in
// explicitly, so it fires on every CI run rather than for one hour, once a year, in one timezone.
// The repo has been bitten twice by tests that only fire inside a window (Q-356 and the
// `scale-ble-day-keying` fixture), which is the reason for building it this way.
describe('Q-489 — a calendar day comes from the date string, never from an ms offset', () => {
  const NY = 'America/New_York'
  const msOffsetYesterday = (now: Date, tz: string) =>
    formatInTimeZone(new Date(now.getTime() - 86_400_000), tz, 'yyyy-MM-dd')
  const stringShiftYesterday = (now: Date, tz: string) =>
    shiftDateStr(formatInTimeZone(now, tz, 'yyyy-MM-dd'), -1)

  it('agree on an ordinary day, and on the 23-hour spring-forward day', () => {
    for (const iso of ['2026-06-15T14:00:00Z', '2026-03-08T05:30:00Z', '2026-11-01T04:30:00Z']) {
      const now = new Date(iso)
      expect(stringShiftYesterday(now, NY), iso).toBe(msOffsetYesterday(now, NY))
    }
  })

  it('diverge in the last hour of the 25-hour fall-back day — the ms offset returns TODAY', () => {
    // 04:30 UTC on 2026-11-02 is 23:30 local on 2026-11-01 in New York — the last hour of a day
    // that ran 25 hours. Subtracting 24 hours from it lands back inside the same local day.
    // The hour matters: at 03:30 UTC (22:30 local) the offset is still correct, which is why this
    // is a one-hour-per-year defect rather than a one-day one.
    const now = new Date('2026-11-02T04:30:00Z')
    expect(formatInTimeZone(now, NY, 'yyyy-MM-dd')).toBe('2026-11-01')

    expect(msOffsetYesterday(now, NY)).toBe('2026-11-01')   // the bug: "yesterday" is today
    expect(stringShiftYesterday(now, NY)).toBe('2026-10-31') // the fix: the true previous day
  })

  it('shifts across a month and a year boundary without hand-rolled arithmetic', () => {
    expect(shiftDateStr('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftDateStr('2024-03-01', -1)).toBe('2024-02-29')
    expect(shiftDateStr('2026-01-01', -1)).toBe('2025-12-31')
    expect(shiftDateStr('2026-11-01', -7)).toBe('2026-10-25')
  })
})

describe('midnightDaysAgoInTz (#3117)', () => {
  it('is local midnight N calendar days back, not now − N×24h', () => {
    // 09:30 on 20 Oct in Brisbane (UTC+10).
    const at = new Date('2026-10-19T23:30:00Z')
    expect(midnightDaysAgoInTz('Australia/Brisbane', 30, at).toISOString()).toBe('2026-09-19T14:00:00.000Z')
    expect(midnightDaysAgoInTz('Australia/Brisbane', 0, at).toISOString()).toBe('2026-10-19T14:00:00.000Z')
  })

  it('takes the zone given, so the same instant starts a different day elsewhere', () => {
    // 08:30 on 20 Oct in Brisbane, but 23:30 on 19 Oct in London (BST, UTC+1).
    const at = new Date('2026-10-19T22:30:00Z')
    expect(midnightDaysAgoInTz('Australia/Brisbane', 0, at).toISOString()).toBe('2026-10-19T14:00:00.000Z')
    expect(midnightDaysAgoInTz('Europe/London', 0, at).toISOString()).toBe('2026-10-18T23:00:00.000Z')
  })

  it('crosses a DST change by the calendar: 7 days before Sydney\'s 4 Oct 2026 start is still midnight', () => {
    const at = new Date('2026-10-05T02:00:00Z') // 13:00 AEDT, 5 Oct
    // 28 Sept is AEST (UTC+10): midnight is 14:00Z the day before. A 7×24h subtraction would land at 01:00.
    expect(midnightDaysAgoInTz('Australia/Sydney', 7, at).toISOString()).toBe('2026-09-27T14:00:00.000Z')
  })
})

describe('clockSkipOnDay / closeClockSkip (#3445)', () => {
  const start = (day: string, tz: string) => dateStrMidnightInTz(day, tz).getTime()
  it('names the hour a spring-forward day skips', () => {
    expect(clockSkipOnDay(start('2026-10-04', 'Australia/Sydney'), 'Australia/Sydney')).toEqual({ fromMin: 120, toMin: 180 })
  })
  it('is null on an ordinary day, a fall-back day and a zone with no daylight saving', () => {
    expect(clockSkipOnDay(start('2026-10-05', 'Australia/Sydney'), 'Australia/Sydney')).toBeNull()
    expect(clockSkipOnDay(start('2027-04-04', 'Australia/Sydney'), 'Australia/Sydney')).toBeNull()
    expect(clockSkipOnDay(start('2026-10-04', 'Australia/Brisbane'), 'Australia/Brisbane')).toBeNull()
  })
  it('names the first hour as the skip where the change falls at midnight (Havana, #3466)', () => {
    expect(clockSkipOnDay(start('2026-03-08', 'America/Havana'), 'America/Havana')).toEqual({ fromMin: 0, toMin: 60 })
    expect(clockSkipOnDay(start('2026-03-09', 'America/Havana'), 'America/Havana')).toBeNull()
  })
  it('names Cairo\'s first hour on its change day (#4268)', () => {
    expect(clockSkipOnDay(start('2026-04-24', 'Africa/Cairo'), 'Africa/Cairo')).toEqual({ fromMin: 0, toMin: 60 })
    expect(clockSkipOnDay(start('2026-04-25', 'Africa/Cairo'), 'Africa/Cairo')).toBeNull()
  })
  it('finds the half-hour skip of Lord Howe', () => {
    expect(clockSkipOnDay(start('2026-10-04', 'Australia/Lord_Howe'), 'Australia/Lord_Howe')).toEqual({ fromMin: 120, toMin: 150 })
  })
  it('takes the skipped hour out of minutes after it', () => {
    const skip = { fromMin: 120, toMin: 180 }
    expect(closeClockSkip(105, skip)).toBe(105)
    expect(closeClockSkip(180, skip) - closeClockSkip(105, skip)).toBe(15)
    expect(closeClockSkip(500, null)).toBe(500)
  })
})

describe('wallClockMinuteReader anchor (#3470)', () => {
  const start = (day: string, tz: string) => dateStrMidnightInTz(day, tz).getTime()
  const read = (day: string, tz: string, iso: string) => wallClockMinuteReader(start(day, tz), tz)(Date.parse(iso))

  it('reads 01:00 on the clock as minute 60 where the change falls at midnight (Havana)', () => {
    // The day starts at 05:00Z, the first instant it reads the 8th (01:00); 04:00Z is 23:00 on the 7th.
    expect(read('2026-03-08', 'America/Havana', '2026-03-08T04:00:00Z')).toBe(-60)
    expect(read('2026-03-08', 'America/Havana', '2026-03-08T05:00:00Z')).toBe(60)
    expect(read('2026-03-08', 'America/Havana', '2026-03-08T16:00:00Z')).toBe(12 * 60) // noon (UTC-4)
  })
  it('still takes the skip out of elapsed time in Havana (#3469)', () => {
    const tz = 'America/Havana'
    const skip = clockSkipOnDay(start('2026-03-08', tz), tz)
    const a = closeClockSkip(read('2026-03-08', tz, '2026-03-08T04:30:00Z'), skip)
    const b = closeClockSkip(read('2026-03-08', tz, '2026-03-08T05:00:00Z'), skip)
    expect(b - a).toBe(30)
  })
  it('leaves an ordinary Brisbane day unchanged', () => {
    expect(read('2026-03-08', 'Australia/Brisbane', '2026-03-07T14:00:00Z')).toBe(0)
    expect(read('2026-03-08', 'Australia/Brisbane', '2026-03-08T02:00:00Z')).toBe(12 * 60)
  })
  it('leaves an ordinary 02:00 spring-forward unchanged (New York)', () => {
    const tz = 'America/New_York'
    expect(read('2026-03-08', tz, '2026-03-08T05:00:00Z')).toBe(0)
    expect(read('2026-03-08', tz, '2026-03-08T06:59:00Z')).toBe(119) // 01:59 EST
    expect(read('2026-03-08', tz, '2026-03-08T07:00:00Z')).toBe(180) // 03:00 EDT
  })
  it('leaves a fall-back day unchanged (Sydney, April)', () => {
    const tz = 'Australia/Sydney'
    expect(read('2027-04-04', tz, '2027-04-03T13:00:00Z')).toBe(0)
    expect(read('2027-04-04', tz, '2027-04-03T15:30:00Z')).toBe(150) // 02:30 AEDT, first pass
    expect(read('2027-04-04', tz, '2027-04-03T16:30:00Z')).toBe(150) // 02:30 AEST, repeated hour
    expect(read('2027-04-04', tz, '2027-04-03T17:30:00Z')).toBe(210) // 03:30 AEST
    expect(read('2027-04-04', tz, '2027-04-04T02:00:00Z')).toBe(12 * 60)
  })
})

describe('formatDayAndTime', () => {
  // 21:30 UTC on 14 Sept is 07:30 on 15 Sept in Brisbane and 17:30 on 14 Sept in New York — the
  // day and the time both come from the zone passed, never the device's.
  const at = '2026-09-14T21:30:00Z'
  it('renders the day and the time in the zone given', () => {
    expect(formatDayAndTime(at, 'Australia/Brisbane')).toBe(`${formatDateDisplay('2026-09-15')}, 7:30 am`)
    expect(formatDayAndTime(at, 'America/New_York')).toBe(`${formatDateDisplay('2026-09-14')}, 5:30 pm`)
  })
  it('returns empty for an unparseable input', () => {
    expect(formatDayAndTime('not a date')).toBe('')
  })
})

describe('todayMidnightUtc (#4287)', () => {
  const at = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(new Date(iso)) }
  afterEach(() => vi.useRealTimers())

  it('matches the plain 00:00 conversion on every ordinary day of a year', () => {
    for (const tz of ['Australia/Brisbane', 'Australia/Sydney', 'America/New_York']) {
      for (let d = 0; d < 365; d++) {
        for (const hour of [1, 9, 17, 23]) {
          const now = new Date(Date.UTC(2026, 0, 1 + d, hour, 30))
          vi.useFakeTimers(); vi.setSystemTime(now)
          const expected = fromZonedTime(formatInTimeZone(now, tz, 'yyyy-MM-dd') + 'T00:00:00', tz)
          expect(todayMidnightUtc(tz).getTime(), `${tz} ${now.toISOString()}`).toBe(expected.getTime())
        }
      }
    }
  })

  it('reads the asked date on a midnight-gap day (Cairo, 24 Apr 2026)', () => {
    at('2026-04-24T10:00:00Z') // 13:00 in Cairo
    const mid = todayMidnightUtc('Africa/Cairo')
    expect(formatInTimeZone(mid, 'Africa/Cairo', 'yyyy-MM-dd')).toBe('2026-04-24')
    expect(formatInTimeZone(new Date(mid.getTime() - 1), 'Africa/Cairo', 'yyyy-MM-dd')).toBe('2026-04-23')
    expect(mid.getTime()).toBe(dateStrMidnightInTz(todayInTz('Africa/Cairo'), 'Africa/Cairo').getTime())
  })
})
