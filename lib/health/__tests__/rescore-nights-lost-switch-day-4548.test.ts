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
  // The next N nights reads are told of a lost lookup, then it answers (a lookup that fails once).
  let lostReads = 0
  let nightsReads = 0
  const upserts: { day: string; patch: OuraDailyDerivedPatch }[] = []
  const repo = {
    getUserById: vi.fn(async () => ({ timezone: TZ })),
    listSleepSessions: vi.fn(async (_u: string, from: string, to: string, options?: { onSwitchDayUnread?: () => void }) => {
      const rows = sessions.filter(s => s.date >= from && s.date <= to)
      if (options?.onSwitchDayUnread) nightsReads++
      if (options?.onSwitchDayUnread && lostReads > 0) {
        lostReads--
        options.onSwitchDayUnread()
        return rows.map(s => (s.date === DAY ? { ...s, efficiency: 70, averageHrvMs: 30 } : s))
      }
      if (lost && options?.onSwitchDayUnread) {
        options.onSwitchDayUnread()
        return rows.map(s => (s.date === DAY ? { ...s, efficiency: 70, averageHrvMs: 30 } : s))
      }
      return rows
    }),
    getOuraDailyDerived: vi.fn(async () => []),
    upsertOuraDailyDerived: vi.fn(async (_u: string, day: string, patch: OuraDailyDerivedPatch) => { upserts.push({ day, patch }) }),
    clearNightDerivedScores: vi.fn(async (_u: string, _d: string, _w: { sleep: boolean; readiness: boolean }) => true),
    listDeletedOuraCloudSleepDates: vi.fn(async () => []),
    withOuraSleepWriteLock: vi.fn(async <T,>(_u: string, run: () => Promise<T>) => run()),
    releaseBodyBatteryAnchor: vi.fn(async (_u: string, _d: string) => true),
    insertErrorEvent: vi.fn(async () => undefined),
  }
  return {
    repo: repo as unknown as NightRescoreRepo & typeof repo, upserts, reports: repo.insertErrorEvent,
    setLost: (v: boolean) => { lost = v },
    loseNext: (n: number) => { lostReads = n },
    nightsReads: () => nightsReads,
    revise: (date: string, hours = 6.1) => { sessions = sessions.map(n => (n.date === date ? { ...n, durationHours: hours, efficiency: 81, averageHrvMs: 41 } : n)) },
    remove: (date: string) => { sessions = sessions.filter(n => n.date !== date) },
    add: (n: SleepSession) => { sessions = [...sessions, n] },
    nightOn: (date: string) => night(date),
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

  it('a healthy pass reads the nights exactly as often as before the retry existed', async () => {
    const m = makeRepo()
    await withNightRescore(m.repo, 'u1', async () => { m.revise(day) })
    // Counted on `main`, before the retry existed: 3 nights reads for a pass that re-scores a revised night
    // (the read before the write, the one after it, and readiness's own) and 2 for a pass that finds nothing
    // changed. Only the one after the write carries the hook. The retry is for a lost lookup only: made on every
    // pass it would add a read, and a second watched one.
    expect(m.nightsReads()).toBe(1)
    expect(m.repo.listSleepSessions).toHaveBeenCalledTimes(3)
    m.repo.listSleepSessions.mockClear()
    await withNightRescore(m.repo, 'u1', async () => {}) // a pass that finds nothing changed
    expect(m.repo.listSleepSessions).toHaveBeenCalledTimes(2)
    expect(m.nightsReads()).toBe(2)
  })

  // ── Item 2 of fix round 2: what a lost pass still does, and what it owes ────────────────────────────
  it('a lookup that fails once is read again: the pass stores the healthy score and owes nothing', async () => {
    const { repo, upserts, reports, loseNext, nightsReads, revise, all } = makeRepo()
    loseNext(1)
    await withNightRescore(repo, 'u1', async () => { revise(day) })
    expect(nightsReads()).toBe(2) // the after-read that was told of the loss, and its retry (the before-read has no hook)
    expect(upserts.filter(u => u.patch.sleepScore !== undefined).map(u => [u.day, u.patch.sleepScore]))
      .toEqual([[day, scoreNightForDate(all(), day, TZ)!.score]])
    expect(reports).not.toHaveBeenCalled()
    upserts.length = 0
    await withNightRescore(repo, 'u1', async () => {})
    expect(upserts).toEqual([])
  })

  it('a lost lookup still clears what no longer exists, releases the anchor for the owner\'s mark, and owes the rest', async () => {
    const { repo, upserts, setLost } = makeRepo()
    setLost(true)
    // The owner marked today's night: the readiness clear and the anchor release do not read the lookup.
    await withNightRescore(repo, 'u1', async () => {}, () => [TODAY])
    expect(repo.clearNightDerivedScores).toHaveBeenCalledWith('u1', TODAY, { sleep: false, readiness: true })
    expect(repo.releaseBodyBatteryAnchor).toHaveBeenCalledWith('u1', TODAY)
    expect(upserts).toEqual([]) // no Sleep Score from the lost lookup
    // The next pass does the withheld work in full, anchor release included.
    setLost(false)
    repo.releaseBodyBatteryAnchor.mockClear()
    await withNightRescore(repo, 'u1', async () => {})
    expect(upserts.filter(u => u.patch.sleepScore !== undefined).map(u => u.day)).toContain(TODAY)
    expect(repo.releaseBodyBatteryAnchor).toHaveBeenCalledWith('u1', TODAY)
  })

  it('a night that arrived during a lost pass releases the anchor at once and again on the next pass', async () => {
    const m = makeRepo()
    m.remove(TODAY)
    m.setLost(true)
    await withNightRescore(m.repo, 'u1', async () => { m.add(m.nightOn(TODAY)) })
    expect(m.repo.releaseBodyBatteryAnchor).toHaveBeenCalledWith('u1', TODAY)
    expect(m.upserts).toEqual([])
    m.setLost(false)
    m.repo.releaseBodyBatteryAnchor.mockClear()
    await withNightRescore(m.repo, 'u1', async () => {})
    expect(m.upserts.filter(u => u.patch.sleepScore !== undefined).map(u => u.day)).toContain(TODAY)
    expect(m.repo.releaseBodyBatteryAnchor).toHaveBeenCalledWith('u1', TODAY)
  })

  it('a night deleted during a lost pass is cleared at once', async () => {
    const m = makeRepo()
    m.setLost(true)
    await withNightRescore(m.repo, 'u1', async () => { m.remove(day) })
    expect(m.repo.clearNightDerivedScores).toHaveBeenCalledWith('u1', day, { sleep: true, readiness: false })
    expect(m.upserts).toEqual([])
  })

  // ── Mutations that survived: the report's key, its cap, its failure, the owed window ─────────────────
  it('reports once per person and per day: two people, two days', async () => {
    const m = makeRepo()
    m.setLost(true)
    let hours = 6
    const lostPass = (u: string) => withNightRescore(m.repo, u, async () => { m.revise(day, hours += 0.01) })
    await lostPass('u1'); await lostPass('u2'); await lostPass('u1')
    expect(m.reports).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date(`${shiftDateStr(TODAY, 1)}T12:00:00+10:00`))
    await lostPass('u1'); await lostPass('u2'); await lostPass('u2')
    expect(m.reports).toHaveBeenCalledTimes(4)
    expect((m.reports.mock.calls as unknown as [{ userId: string; message: string }][]).map(c => [c[0].userId, /for (\d{4}-\d{2}-\d{2})/.exec(c[0].message)![1]])).toEqual([
      ['u1', TODAY], ['u2', TODAY], ['u1', shiftDateStr(TODAY, 1)], ['u2', shiftDateStr(TODAY, 1)],
    ])
  })

  it('forgets what it reported once 2000 are held, so memory stays bounded', async () => {
    const m = makeRepo()
    m.setLost(true)
    let hours = 6
    const lostPass = (u: string) => withNightRescore(m.repo, u, async () => { m.revise(day, hours += 0.001) })
    for (let i = 0; i < 2000; i++) await lostPass(`user-${i}`)
    expect(m.reports).toHaveBeenCalledTimes(2000)
    await lostPass('user-0') // still held: not reported again
    expect(m.reports).toHaveBeenCalledTimes(2000)
    await lostPass('user-2000') // the 2001st is the one that clears the memory
    await lostPass('user-0')
    expect(m.reports).toHaveBeenCalledTimes(2002)
  }, 60_000)

  it('a report that cannot be written never fails the pass and leaves no unhandled rejection', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (e: unknown) => { unhandled.push(e) }
    process.on('unhandledRejection', onUnhandled)
    try {
      const m = makeRepo()
      m.setLost(true)
      m.reports.mockRejectedValue(new Error('insert failed'))
      await expect(withNightRescore(m.repo, 'u1', async () => { m.revise(day) })).resolves.toBeUndefined()
      m.reports.mockImplementation(() => { throw new Error('insert threw') })
      await expect(withNightRescore(m.repo, 'u2', async () => { m.revise(day, 5.5) })).resolves.toBeUndefined()
      await new Promise(r => setTimeout(r, 20))
      expect(m.reports).toHaveBeenCalledTimes(2)
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('a day owed from a lost pass is dropped once it leaves the re-score window', async () => {
    const m = makeRepo()
    const edge = shiftDateStr(TODAY, -7) // the oldest day the window holds today
    m.setLost(true)
    await withNightRescore(m.repo, 'u1', async () => { m.revise(edge) })
    m.setLost(false)
    vi.setSystemTime(new Date(`${shiftDateStr(TODAY, 1)}T12:00:00+10:00`)) // tomorrow: the edge is now outside
    await withNightRescore(m.repo, 'u1', async () => {})
    expect(m.upserts.map(u => u.day)).not.toContain(edge)
  })
})
