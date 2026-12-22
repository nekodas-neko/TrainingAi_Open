/**
 * PS-39 — the Cardiovascular hub's reads: `cardio-week`, `cardio-trends` and `running-bests`.
 *
 * Batched because they are the three reads that paint one hub from the same activity and
 * heart-rate rows, and because `cardio-week` alone runs eleven repository queries whose failure
 * behaviour is a deliberate decision rather than an accident. What each carries:
 *
 *   · **The degradation is real but PARTIAL, and the tests say which half.** Nine repository calls
 *     carry `.catch(() => [])` so a broken zone query still paints — but `resolveHrProfile` runs
 *     first and leaves two of its own three reads unguarded, so `getUserById` and `listBodyMetrics`
 *     are fatal to the whole route. Measured, not read off the source: every read was failed in
 *     turn. That makes the route's own four `.catch`es on `listBodyMetrics` dead defence, and it is
 *     filed as LA-82 rather than fixed here. The cost of the half that does work is that a failure
 *     is indistinguishable from an empty week — the card reads zero, not "unknown".
 *   · **A delta needs BOTH windows to be trustworthy.** The max-HR delta is null unless the
 *     current and prior windows are each reliable; a delta between a corroborated max and an
 *     uncorroborated one is noise wearing a number.
 *   · **Week-to-date is compared against week-to-date.** `weekGoalSoFar` scales the daily goal by
 *     the days elapsed — measuring three days against a seven-day goal always reads as failure.
 *   · **A lazy day means neither lifting nor cardio** (Q-88). Either one counts, which is why the
 *     route asks two questions and ORs them.
 *   · **`running-bests` looks back three years** as a stand-in for all-time, because no unbounded
 *     "every activity log" query exists and adding one for a bests card is not worth it.
 *   · **The trend curves see runs only**, filtered before the maths rather than inside it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shiftDateStr, startOfWeekInTz, todayInTz, todayMidnightUtc } from '@trainingai/shared/date-utils'
import { MIN_RELIABLE_SAMPLES, CORROBORATION, computeObservedHr } from '@trainingai/shared/health/observed-hr'

type Row = Record<string, unknown>
type Day = { day: string; seconds: [number, number, number, number, number] }

const getZoneMinutesRange = vi.fn(async (..._a: unknown[]) => [] as Day[])
const listActivityLogs = vi.fn(async (..._a: unknown[]) => [] as Row[])
const getHrForWindow = vi.fn(async (..._a: unknown[]) => [] as { bpm: number; timestamp: Date; source: string | null }[])
const getObservedHrProfile = vi.fn(async (..._a: unknown[]) => computeObservedHr([]))
const getUserGoals = vi.fn(async (_u: string) => ({ stepsGoal: null as number | null }))
const getUserById = vi.fn(async (_u: string) => ({ dateOfBirth: '1990-01-01', heightCm: 180, sex: 'male', activityLevel: 'moderate' }) as Row | null)
const listBodyMetrics = vi.fn(async (..._a: unknown[]) => [] as Row[])
const getActiveRunningPlan = vi.fn(async (_u: string) => null as Row | null)
const getDayExerciseNames = vi.fn(async (..._a: unknown[]) => [] as Row[])
// #3612: the resting-HR means read the same windows' sleep for each reading's algorithm version.
const listSleepSessions = vi.fn(async (..._a: unknown[]) => [] as Row[])

let sessionUser: { id: string; timezone?: string } | null = { id: 'u-1', timezone: 'Australia/Brisbane' }
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/data', () => {
  // Built inside the factory: `vi.mock` is hoisted above the consts above.
  const repo = async () => ({
    getZoneMinutesRange, listActivityLogs, getHrForWindow, getObservedHrProfile, getUserById, getUserGoals,
    listBodyMetrics, getActiveRunningPlan, getDayExerciseNames, listSleepSessions,
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET as getWeek } from '@/app/api/cardio-week/route'
import { GET as getTrends } from '@/app/api/cardio-trends/route'
import { GET as getBests } from '@/app/api/running-bests/route'

const TZ = 'Australia/Brisbane'
const zeroDay = (day: string): Day => ({ day, seconds: [0, 0, 0, 0, 0] })
// Week-relative fixtures are derived from the user's week, never hardcoded: a fixed date stops being
// "this week" the week after it is written, and "N days before today" leaves the week on a Monday or
// Tuesday. These are the current calendar week's other days (Monday to Sunday, today excluded), so
// they exist and stay inside the week whatever the weekday. Rows that carry a time start at local
// midday.
const otherDaysThisWeek = () => {
  const today = todayInTz(TZ)
  return Array.from({ length: 7 }, (_, i) => shiftDateStr(startOfWeekInTz(TZ), i)).filter(d => d !== today)
}
// The week's step total only counts days up to today, so a row meant to add to it has to be dated
// EARLIER in the week, and on a Monday no such day exists (the two step-sum tests failed every Monday
// until this was pinned). The clock is set to this week's Wednesday at local midday: still derived
// from the real week, never a fixed date. Brisbane has no daylight saving, so midday is 02:00Z.
const atMidweek = () => {
  const wednesday = shiftDateStr(startOfWeekInTz(TZ), 2)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${wednesday}T02:00:00Z`))
}
const atMonday = () => {
  const monday = startOfWeekInTz(TZ)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${monday}T02:00:00Z`))
}
const earlierDaysThisWeek = () => { const today = todayInTz(TZ); return otherDaysThisWeek().filter(d => d < today) }
afterEach(() => { vi.useRealTimers() })

const run = (over: Row = {}) => ({
  activityType: 'run', date: '2026-09-01', distanceKm: 5, durationMin: 25,
  avgHeartRate: 150, cadenceSpm: 170, ...over,
})

let seq = 0
const freshUser = (over: { timezone?: string } = {}) => {
  sessionUser = { id: `u-${++seq}`, timezone: TZ, ...over }
}

/** `computeObservedHr` only calls a max corroborated once it has this many plausible readings. */
const reliableBpms = (bpm: number) => Array.from({ length: MIN_RELIABLE_SAMPLES }, () => bpm)

/**
 * Enough readings to HAVE a corroborated max, but not enough to be called reliable.
 *
 * The distinction is the whole point of the delta rule and it is easy to miss: a one-reading
 * window has `max: null`, so the `max != null` guard rejects it and the `isReliable` guard is
 * never reached. Only a window in this band tests the rule that is actually written.
 */
const corroboratedButUnreliable = (bpm: number) =>
  Array.from({ length: CORROBORATION + 5 }, () => bpm)

/**
 * Answer each of the route's three windows separately, by the window it asks for.
 *
 * RV-181 — the route used to take the profile's 90 days of ROWS and slice its two reported windows
 * out of them (RV-73), so this helper had to place each reading in time and let one mocked query
 * answer all three. Every one of those windows is a database-side aggregate now, so the split is
 * back in the query where it started: the mock keys on the span it is handed. The 90-day one is
 * the profile's; of the two 30-day ones, the CURRENT window ends now and the prior one ends thirty
 * days back.
 */
const hrByWindow = ({ current, prior }: { current: number[]; prior: number[] }) => {
  const midnight = todayMidnightUtc(TZ).getTime()
  getObservedHrProfile.mockImplementation(async (..._a: unknown[]) => {
    const [, from, to] = _a as [string, Date, Date]
    const spanDays = (to.getTime() - from.getTime()) / 86_400_000
    if (spanDays >= 60) return computeObservedHr([...current, ...prior])
    return computeObservedHr(to.getTime() > midnight - 86_400_000 ? current : prior)
  })
}


beforeEach(() => {
  vi.clearAllMocks()
  freshUser()
  getZoneMinutesRange.mockResolvedValue([])
  listActivityLogs.mockResolvedValue([])
  getHrForWindow.mockResolvedValue([])
  getObservedHrProfile.mockResolvedValue(computeObservedHr([]))
  getUserById.mockResolvedValue({ dateOfBirth: '1990-01-01', heightCm: 180, sex: 'male', activityLevel: 'moderate' })
  listBodyMetrics.mockResolvedValue([])
  getActiveRunningPlan.mockResolvedValue(null)
  getDayExerciseNames.mockResolvedValue([])
})

describe('/api/cardio-week', () => {
  it('refuses without a session', async () => {
    sessionUser = null
    expect((await getWeek()).status).toBe(401)
  })

  // Eleven queries behind one card, and a broken one degrades rather than fails it — for the
  // reads that are actually guarded. The cost is a zero indistinguishable from an empty week.
  it('still paints when the guarded reads fail', async () => {
    for (const m of [getZoneMinutesRange, listActivityLogs, getHrForWindow, getObservedHrProfile, getActiveRunningPlan, getDayExerciseNames]) {
      m.mockRejectedValue(new Error('db down'))
    }
    const res = await getWeek()
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.steps.week).toBe(0)
    expect(body.heart.avgHr).toBeNull()
    expect(body.hasRunningPlan).toBe(false)
    expect(body.trainedToday).toBe(false)
  })

  // LA-82. These two reads used to take the whole hub down. They degrade now, and the payload
  // names what the zones were computed from, so a default is never presented as a measurement.
  it('still answers when the age read fails, and marks the max as an estimate without an age', async () => {
    getUserById.mockRejectedValue(new Error('db down'))
    const res = await getWeek()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.heart.maxHrSource).toBe('estimated-age-unread')
  })

  it('still answers when the resting-HR read fails, and marks resting HR as unavailable', async () => {
    listBodyMetrics.mockRejectedValue(new Error('db down'))
    const res = await getWeek()
    expect(res.status).toBe(200)
    expect((await res.json()).heart.restingHrSource).toBe('unavailable')
  })

  // A delta between a corroborated max and an uncorroborated one is noise wearing a number.
  it('withholds the max-HR delta unless both windows are reliable', async () => {
    // The prior window HAS a max — it is corroborated — and is still not reliable. A window with
    // too few readings to have a max at all would pass this case for the wrong reason.
    hrByWindow({ current: reliableBpms(180), prior: corroboratedButUnreliable(170) })
    const body = await (await getWeek()).json()

    expect(body.heart.isReliable).toBe(true)
    expect(body.heart.maxHrDeltaBpm).toBeNull()
    // The average needs no corroboration, so its delta still lands.
    expect(body.heart.avgHrDeltaBpm).toBe(10)
  })

  it('withholds it when the CURRENT window is the unreliable one', async () => {
    hrByWindow({ current: corroboratedButUnreliable(180), prior: reliableBpms(170) })
    const body = await (await getWeek()).json()

    expect(body.heart.isReliable).toBe(false)
    expect(body.heart.maxHrDeltaBpm).toBeNull()
    // …and the average delta is reported anyway, because an average needs no corroboration.
    expect(body.heart.avgHrDeltaBpm).toBe(10)
  })

  it('reports the max-HR delta when both windows are corroborated', async () => {
    hrByWindow({ current: reliableBpms(180), prior: reliableBpms(174) })
    expect((await (await getWeek()).json()).heart.maxHrDeltaBpm).toBe(6)
  })

  // RV-181. The route asked for ninety days of rows to read six numbers off them, then sliced its
  // own two windows out of the same array. All three are one-row aggregates now, so the count that
  // matters is no longer "how many queries" but "how many rows" — and the answer is none.
  it('reads each window as a statistic and never asks for the rows', async () => {
    hrByWindow({ current: reliableBpms(180), prior: reliableBpms(174) })
    await getWeek()

    expect(getHrForWindow, 'the route still materialises an HR window').not.toHaveBeenCalled()
    expect(getObservedHrProfile).toHaveBeenCalledTimes(3)

    const spans = (getObservedHrProfile.mock.calls as [string, Date, Date][])
      .map(([, from, to]) => (to.getTime() - from.getTime()) / 86_400_000)
      .sort((a, b) => a - b)

    // **Two of the three are asserted as RANGES, and that is a fix rather than a loosening.** The
    // windows that END AT `new Date()` — the profile's and the current 30-day one — start at LOCAL
    // MIDNIGHT (the repo's date rule: ranges anchor there), so each spans its nominal length plus
    // however much of today has elapsed: 30.0 at midnight to just under 31.0 at 23:59, and 90.0 to
    // just under 91.0. An earlier version of this file pinned `Math.round(span) === 90` and went
    // red from local MIDDAY onward, because `Math.round` tips at 90.5 — failing for half of every
    // day, on every branch. Only the PRIOR window has both ends fixed, so only it is exact.
    expect(spans[0], 'the prior window should run midnight-to-midnight').toBe(30)
    expect(spans[1]).toBeGreaterThanOrEqual(30)
    expect(spans[1], 'the current window is not a 30-day one').toBeLessThan(31)
    expect(spans[2], 'the third window is not the 90-day profile one').toBeGreaterThanOrEqual(90)
    expect(spans[2], 'the window runs past a full extra day — it is not anchored at local midnight')
      .toBeLessThan(91)
  })

  // The delta is the whole point of the prior window, so a route that asked for the same window
  // twice, or swapped them, would read as a plausible zero rather than as a failure.
  it('measures the current window against the prior one, not against itself', async () => {
    hrByWindow({ current: reliableBpms(180), prior: reliableBpms(150) })
    const body = await (await getWeek()).json()

    expect(body.heart.avgHr).toBe(180)
    expect(body.heart.avgHrDeltaBpm).toBe(30)
    expect(body.heart.maxHrDeltaBpm).toBe(30)
  })

  // A reading landing exactly on the shared boundary counts in BOTH windows — behaviour pinned,
  // not endorsed. It used to be a property of this route's slice; it is a property of the query's
  // inclusive ends now, so what is left to check HERE is that the two windows still meet at a
  // point rather than overlapping or leaving a gap. The inclusivity itself is exercised against
  // real Postgres in `observed-hr-sql-equivalence.test.ts`.
  it('hands the two reported windows a shared boundary, with no gap and no overlap', async () => {
    hrByWindow({ current: reliableBpms(180), prior: reliableBpms(174) })
    await getWeek()

    const thirties = (getObservedHrProfile.mock.calls as [string, Date, Date][])
      .filter(([, from, to]) => {
        const span = (to.getTime() - from.getTime()) / 86_400_000
        return span >= 30 && span < 31
      })
      .sort((a, b) => a[1].getTime() - b[1].getTime())
    expect(thirties).toHaveLength(2)
    const [, , priorTo] = thirties[0]
    const [, currentFrom] = thirties[1]
    expect(priorTo.getTime()).toBe(currentFrom.getTime())
    expect(currentFrom.getTime()).toBe(todayMidnightUtc(TZ).getTime() - 30 * 86_400_000)
  })

  // Measuring three days of a week against a seven-day goal always reads as failure.
  it('scales the week goal to the days elapsed', async () => {
    const today = todayInTz(TZ)
    const [a, b] = otherDaysThisWeek()
    getZoneMinutesRange.mockResolvedValue([zeroDay(a), zeroDay(b), zeroDay(today)])
    const body = await (await getWeek()).json()

    expect(body.steps.weekGoal).toBe(body.steps.todayGoal * 7)
    expect(body.steps.weekGoalSoFar).toBe(body.steps.todayGoal * 3)
  })

  // Q-524: the steps target is the user's own goal when they set one.
  it('uses the step goal the user set for today and the week', async () => {
    getUserGoals.mockResolvedValueOnce({ stepsGoal: 7000 })
    const body = await (await getWeek()).json()
    expect(body.steps.todayGoal).toBe(7000)
    expect(body.steps.weekGoal).toBe(49000)
  })

  // Q-88: either a lifting session or any logged cardio means today was not a lazy day.
  it('credits the day for lifting or for cardio, and neither means lazy', async () => {
    expect((await (await getWeek()).json()).trainedToday).toBe(false)

    getDayExerciseNames.mockResolvedValue([{ exerciseName: 'Squat' }])
    expect((await (await getWeek()).json()).trainedToday).toBe(true)

    getDayExerciseNames.mockResolvedValue([])
    // Dated today: the route reads the week's logs (#3095) and credits today's, as the repository
    // would hand them back.
    listActivityLogs.mockResolvedValue([run({ date: todayInTz(TZ) })])
    expect((await (await getWeek()).json()).trainedToday).toBe(true)
  })

  it('a cardio session on an earlier day does not credit today', async () => {
    listActivityLogs.mockResolvedValue([run({ date: otherDaysThisWeek()[0] })])
    expect((await (await getWeek()).json()).trainedToday).toBe(false)
  })

  // #3095: the same builder as Home and the day screen. A treadmill session's steps are added (whether
  // the ring already counts some of them is unknown, pending #3112); a GPS walk's stored steps are not
  // (the ring already counted them).
  it('adds a treadmill session\'s steps to today and the week, and never a GPS walk\'s', async () => {
    atMidweek()
    const today = todayInTz(TZ)
    const [earlier] = earlierDaysThisWeek()
    listBodyMetrics.mockResolvedValue([
      { date: earlier, steps: 4000 }, { date: today, steps: 6000 },
    ])
    listActivityLogs.mockResolvedValue([
      { activityType: 'treadmill', date: today, steps: 3500, startTime: '12:00:00' },
      { activityType: 'treadmill', date: earlier, steps: 2000, startTime: '12:00:00' },
      { activityType: 'walk', date: today, steps: 4100, distanceKm: 3.2, startTime: '12:00:00' },
    ])
    const body = await (await getWeek()).json()
    expect(body.steps.today).toBe(9500)
    expect(body.steps.week).toBe(15_500)
  })

  it('sums only this week\'s steps and reads today\'s from today\'s row', async () => {
    atMidweek()
    const today = todayInTz(TZ)
    listBodyMetrics.mockResolvedValue([
      { date: earlierDaysThisWeek()[0], steps: 4000 }, { date: today, steps: 6000 },
    ])
    const body = await (await getWeek()).json()
    expect(body.steps.today).toBe(6000)
    expect(body.steps.week).toBe(10_000)
  })

  // The case the two tests above used to hit by accident: on a Monday the week so far is today alone,
  // and a row dated later in the week is not part of it.
  it('on a Monday the week\'s steps are today\'s, and a later day\'s row is not counted', async () => {
    atMonday()
    const today = todayInTz(TZ)
    expect(earlierDaysThisWeek()).toEqual([])
    listBodyMetrics.mockResolvedValue([
      { date: today, steps: 6000 }, { date: otherDaysThisWeek()[0], steps: 4000 },
    ])
    const body = await (await getWeek()).json()
    expect(body.steps.today).toBe(6000)
    expect(body.steps.week).toBe(6000)
  })

  // `days.length || 1`: with no zone rows the goal-so-far must still be one day's worth, or a week
  // with nothing recorded shows a target of zero and reads as already cleared.
  it('never scales the goal-so-far to zero days', async () => {
    getZoneMinutesRange.mockResolvedValue([])
    const body = await (await getWeek()).json()
    expect(body.steps.weekGoalSoFar).toBe(body.steps.todayGoal)
  })

  it('answers the week window and no-store', async () => {
    const res = await getWeek()
    const body = await res.json()
    expect(body.week.to).toBe(todayInTz(TZ))
    expect(body.week.from <= body.week.to).toBe(true)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('rate-limits the thirty-first read in the minute', async () => {
    for (let i = 0; i < 30; i++) expect((await getWeek()).status).toBe(200)
    expect((await getWeek()).status).toBe(429)
  })

  it('anchors the week to the caller\'s timezone, not the default', async () => {
    const toFor = async (timezone: string) => {
      getZoneMinutesRange.mockClear()
      freshUser({ timezone })
      return (await (await getWeek()).json()).week.to
    }
    expect(await toFor('Etc/GMT-14')).toBe(todayInTz('Etc/GMT-14'))
    expect(await toFor('Etc/GMT+12')).toBe(todayInTz('Etc/GMT+12'))
    expect(todayInTz('Etc/GMT-14')).not.toBe(todayInTz('Etc/GMT+12'))
  })

  // #2337 — "0 / 108 min" on every zone for a user nothing can record was read as an untrained week.
  describe('says whether anything records heart rate', () => {
    it('marks both quotas as having no HR source when nothing recorded any', async () => {
      const body = await (await getWeek()).json()
      expect(body.quota.hasHrSource).toBe(false)
      expect(body.dayQuota.hasHrSource).toBe(false)
    })

    it('marks them as unknown, never as "no source", when the HR read failed', async () => {
      getObservedHrProfile.mockRejectedValue(new Error('db down'))
      const body = await (await getWeek()).json()
      expect(body.quota.hasHrSource).toBeNull()
      expect(body.dayQuota.hasHrSource).toBeNull()
    })

    // The pin: for a user WITH an HR source the flag is added and nothing else moves.
    it('leaves every quota number unchanged for a user with an HR source', async () => {
      const today = todayInTz(TZ)
      getObservedHrProfile.mockResolvedValue(computeObservedHr(reliableBpms(120)))
      const days: Day[] = [{ day: today, seconds: [1800, 2400, 300, 120, 0] }]
      getZoneMinutesRange.mockResolvedValue(days)
      const body = await (await getWeek()).json()
      expect(body.quota.hasHrSource).toBe(true)
      expect(body.dayQuota.hasHrSource).toBe(true)
      const z2 = body.quota.zones.find((z: { zoneId: number }) => z.zoneId === 2)
      expect(z2.doneMin).toBe(40)
      const { hasHrSource: _w, ...week } = body.quota
      const { hasHrSource: _d, ...day } = body.dayQuota
      const { computeZoneQuota } = await import('@trainingai/shared/health/zone-quota')
      const targets = body.quota.zones.map((z: { zoneId: 1 | 2 | 3 | 4 | 5; targetMin: number }) => ({ zoneId: z.zoneId, minutes: z.targetMin }))
      expect(week).toEqual(computeZoneQuota(targets, days))
      expect(day.zones.map((z: { doneMin: number }) => z.doneMin)).toEqual(week.zones.map((z: { doneMin: number }) => z.doneMin))
    })
  })
})

describe('/api/cardio-trends', () => {
  it('refuses without a session', async () => {
    sessionUser = null
    expect((await getTrends()).status).toBe(401)
  })

  // The curves are about running. A walk in the same window would otherwise sit on a chart whose
  // axis is running efficiency.
  it('builds the curves from runs alone', async () => {
    listActivityLogs.mockResolvedValue([
      run({ date: '2026-09-01' }),
      { activityType: 'walk', date: '2026-09-02', distanceKm: 3, durationMin: 40, avgHeartRate: 100, cadenceSpm: 110 },
      run({ date: '2026-09-03', distanceKm: 8, durationMin: 40 }),
    ])
    const body = await (await getTrends()).json()
    expect(body.cadenceTrend.length + body.efficiencyCurve.length).toBeGreaterThan(0)
    for (const point of [...body.cadenceTrend, ...body.efficiencyCurve]) {
      expect(point.date).not.toBe('2026-09-02')
    }
  })

  it('reads eight weeks of zones and ninety days of runs', async () => {
    await getTrends()
    const span = (from: string, to: string) =>
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000
    const [, zoneFrom, zoneTo] = getZoneMinutesRange.mock.calls[0] as [string, string, string]
    const [, runFrom, runTo] = listActivityLogs.mock.calls[0] as [string, string, string]
    expect(span(zoneFrom, zoneTo)).toBe(56)
    expect(span(runFrom, runTo)).toBe(90)
  })

  it('degrades to empty curves rather than failing when a read throws, and names what it lost (#4547)', async () => {
    getZoneMinutesRange.mockRejectedValue(new Error('db down'))
    listActivityLogs.mockRejectedValue(new Error('db down'))
    const res = await getTrends()
    expect(res.status).toBe(200)
    // `hasHrSource: false` here is the observed read (still answering) finding nothing — the
    // zone-range read failing does not make it unknown.
    expect(await res.json()).toEqual({ weeklyZoneStacks: [], efficiencyCurve: [], cadenceTrend: [], hasHrSource: false, degraded: ['runs', 'zone minutes'] })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  // #2337 — eight all-zero stacks from a user with nothing recording HR are absence.
  it('says whether anything records heart rate, and unknown when the read failed', async () => {
    expect((await (await getTrends()).json()).hasHrSource).toBe(false)
    getObservedHrProfile.mockResolvedValue(computeObservedHr(reliableBpms(120)))
    expect((await (await getTrends()).json()).hasHrSource).toBe(true)
    getObservedHrProfile.mockRejectedValue(new Error('db down'))
    expect((await (await getTrends()).json()).hasHrSource).toBeNull()
  })

  it('rate-limits the thirty-first read in the minute', async () => {
    for (let i = 0; i < 30; i++) expect((await getTrends()).status).toBe(200)
    expect((await getTrends()).status).toBe(429)
  })
})

describe('/api/running-bests', () => {
  it('refuses without a session', async () => {
    sessionUser = null
    expect((await getBests()).status).toBe(401)
  })

  // Three years stands in for all-time: there is no unbounded activity-log query and a bests card
  // does not justify adding one.
  it('reaches back three years', async () => {
    await getBests()
    const [, from, to] = listActivityLogs.mock.calls[0] as [string, string, string]
    expect((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000).toBe(1095)
  })

  it('measures bests from runs alone, and answers no-store', async () => {
    listActivityLogs.mockResolvedValue([
      run({ date: '2026-09-01', distanceKm: 5, durationMin: 25 }),
      { activityType: 'cycle', date: '2026-09-02', distanceKm: 60, durationMin: 90 },
    ])
    const res = await getBests()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')

    const body = await res.json()
    // A 60 km ride must not appear as a running best however it is shaped.
    expect(JSON.stringify(body)).not.toContain('60')
  })

  it('degrades to an empty result rather than failing', async () => {
    listActivityLogs.mockRejectedValue(new Error('db down'))
    expect((await getBests()).status).toBe(200)
  })

  it('rate-limits the thirty-first read in the minute', async () => {
    for (let i = 0; i < 30; i++) expect((await getBests()).status).toBe(200)
    expect((await getBests()).status).toBe(429)
  })
})
