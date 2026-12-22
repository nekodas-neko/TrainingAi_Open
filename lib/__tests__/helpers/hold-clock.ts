import { beforeAll, afterAll, vi } from 'vitest'
import { dateStrMidnightInTz } from '@trainingai/shared/date-utils'

/**
 * Holds the system date at local midday of `day` in `tz` for the tests in the enclosing describe (or the
 * file, at module level). Only `Date` is faked: timers keep running, so awaits and database calls are
 * unaffected.
 *
 * Why midday: "today" is the person's local date (`todayInTz`), so a test that builds its fixtures from a
 * day taken at module scope and then calls code that reads the clock must agree with that day however
 * close to local midnight, or to a UTC New Year or a birthday, the suite happens to run. Midday is as far
 * from both edges as the day gets. Call it once, where the file's `day` constant is defined.
 */
export function holdClockAtMiddayOf(day: string, tz: string): void {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(dateStrMidnightInTz(day, tz).getTime() + 12 * 3_600_000) })
  })
  afterAll(() => { vi.useRealTimers() })
}
