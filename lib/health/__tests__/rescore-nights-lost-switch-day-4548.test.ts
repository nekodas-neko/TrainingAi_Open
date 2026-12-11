// #4548 — a Sleep Score is not stored from a pass whose switch-day lookup was lost, and the next pass
// stores exactly the healthy score. Driven through `withNightRescore` against an in-memory repository
// (the pattern of rescore-nights-3079.test.ts); made-up nights, the clock held at one fixed local day.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import type { SleepSession } from '@trainingai/shared/types/body'
import type { OuraDailyDerivedPatch } from '@/lib/data/repository'
import { withNightRescore, scoreNightForDate, resetOwedSleepRescore, type NightRescoreRepo } from '@/lib/health/rescore-nights'
vi.mock('@/lib/health/night-readiness', async importActual => ({
  ...(await importActual<typeof import('@/lib/health/night-readiness')>()),
  scoreFinishedDayReadiness: vi.fn(async () => false),
}))

const TZ = 'Australia/Brisbane'
const HOUR = 3_600_000
const TODAY = '2026-11-18'
const DAY = shiftDateStr(TODAY, -2)

function night(date: string, over: Partial<SleepSession> = {}): SleepSession {
  const mid = dateStrMidnightInTz(date, TZ).getTime()
  return {
    id: `id-${date}`, userId: 'u1', date, ouraId: `cloud-${date}`, createdAt: new Date(mid),
    sleepStart: new Date(mid - 1.5 * HOUR), sleepEnd: new Date(mid + 6.5 * HOUR),
    durationHours: 7.4, deepSleepHours: 1.4, remSleepHours: 1.6, lightSleepHours: 4.4, awakHours: 0.6,
    efficiency: 90, averageHrvMs: 50, lowestHeartRate: 52, respiratoryRate: 14.5,
    ...over,
  }
}

function makeRepo() {
  let sessions: SleepSession[] = Array.from({ length: 20 }, (_, i) => night(shiftDateStr(TODAY, -19 + i)))
  // While true, a nights read that asks to be told of a lost switch-day lookup is told so, and answers
  // with that night credited to the wrong device: a score lower than the healthy one.
  let lost = false
  const upserts: { day: string; patch: OuraDailyDerivedPatch }[] = []
  const repo = {
    getUserById: vi.fn(async () => ({ timezone: TZ })),
    listSleepSessions: vi.fn(async (_u: string, from: string, to: string, options?: { onSwitchDayUnread?: () => void }) => {
      const rows = sessions.filter(s => s.date >= from && s.date <= to)
      if (lost && options?.onSwitchDayUnread) {
        options.onSwitchDayUnread()
        return rows.map(s => (s.date === DAY ? { ...s, efficiency: 70, averageHrvMs: 30 } : s))
      }
      return rows
    }),
    getOuraDailyDerived: vi.fn(async () => []),
    upsertOuraDailyDerived: vi.fn(async (_u: string, day: string, patch: OuraDailyDerivedPatch) => { upserts.push({ day, patch }) }),
    clearNightDerivedScores: vi.fn(async () => false),
    listDeletedOuraCloudSleepDates: vi.fn(async () => []),
    withOuraSleepWriteLock: vi.fn(async <T,>(_u: string, run: () => Promise<T>) => run()),
    releaseBodyBatteryAnchor: vi.fn(async () => false),
    insertErrorEvent: vi.fn(async () => undefined),
  }
  return {
    repo: repo as unknown as NightRescoreRepo & typeof repo, upserts, reports: repo.insertErrorEvent,
    setLost: (v: boolean) => { lost = v },
    revise: (date: string) => { sessions = sessions.map(n => (n.date === date ? { ...n, durationHours: 6.1, efficiency: 81, averageHrvMs: 41 } : n)) },
    all: () => sessions,
  }
}

describe('a lost switch-day lookup does not store a Sleep Score (#4548)', () => {
  const day = DAY
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00+10:00`) })
    resetOwedSleepRescore()
  })
  afterEach(() => { vi.useRealTimers() })

  it('lost: nothing stored and one report; the next pass stores exactly the healthy score', async () => {
    const { repo, upserts, reports, setLost, revise, all } = makeRepo()
    revise(day)
    const healthy = scoreNightForDate(all(), day, TZ)!.score

    setLost(true)
    await withNightRescore(repo, 'u1', async () => { /* the write already landed in the rows above */ })
    expect(upserts).toEqual([])
    expect(reports).toHaveBeenCalledTimes(1)

    // The next write for the user, with nothing changing in the nights: the withheld day is re-scored.
    setLost(false)
    await withNightRescore(repo, 'u1', async () => {})
    const stored = upserts.filter(u => u.patch.sleepScore !== undefined)
    expect(stored.map(u => u.day)).toEqual([day])
    expect(stored[0].patch.sleepScore).toBe(healthy)

    // Only a pass that stored the day clears it: a further clean pass stores nothing more.
    upserts.length = 0
    await withNightRescore(repo, 'u1', async () => {})
    expect(upserts).toEqual([])
  })

  it('a lost pass that finds the night changed by the write itself still stores nothing, then heals', async () => {
    const { repo, upserts, setLost, revise, all } = makeRepo()
    setLost(true)
    await withNightRescore(repo, 'u1', async () => { revise(day) })
    expect(upserts).toEqual([])
    setLost(false)
    await withNightRescore(repo, 'u1', async () => {})
    expect(upserts.find(u => u.day === day)?.patch.sleepScore).toBe(scoreNightForDate(all(), day, TZ)!.score)
  })

  it('a lookup that keeps failing stays owed and is reported once for the day', async () => {
    const { repo, upserts, reports, setLost, revise } = makeRepo()
    revise(day); setLost(true)
    for (let i = 0; i < 3; i++) await withNightRescore(repo, 'u1', async () => {})
    expect(upserts).toEqual([])
    expect(reports).toHaveBeenCalledTimes(1)
  })

  it('a healthy pass is unchanged: stores the changed night once and owes nothing', async () => {
    const { repo, upserts, reports, revise, all } = makeRepo()
    await withNightRescore(repo, 'u1', async () => { revise(day) })
    expect(upserts.filter(u => u.patch.sleepScore !== undefined).map(u => [u.day, u.patch.sleepScore]))
      .toEqual([[day, scoreNightForDate(all(), day, TZ)!.score]])
    upserts.length = 0
    await withNightRescore(repo, 'u1', async () => {})
    expect(upserts).toEqual([])
    expect(reports).not.toHaveBeenCalled()
  })
})
