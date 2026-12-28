// #3374 — the release itself. A database as 1.557.0 leaves it (our figure empty, stored scores on the
// source's average), then what a sync and a read do to it. Every stored or shown Sleep Score must lie
// between what the night scores with every night on the source's average and with every night on ours.
//
// Against a real Postgres (skips without DATABASE_URL). Made-up numbers.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { sleepPeriod } from '@/lib/oura/cloud/__tests__/fixtures'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { scoreSleepForDate } from '@trainingai/shared/health/sleep-score-for-date'
import { onSourceAverageHrv } from '@trainingai/shared/health/sleep-score'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/oura-models/constants-inject', () => ({ tryEnsureServerOuraConstants: () => {} }))

/** `failOnFigure: n` makes the n-th write of a figure throw, so a fill dies part way. */
const fault = vi.hoisted(() => ({ failOnFigure: 0, figures: 0, noFill: false }))
vi.mock('@/lib/data/postgres/slices/oura', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/data/postgres/slices/oura')>()
  return {
    ...real,
    setOvernightHrv: async (...args: Parameters<typeof real.setOvernightHrv>) => {
      if (!args[4] && args[3]?.overnightHrvMs != null && ++fault.figures === fault.failOnFigure) throw new Error('made-up failure')
      return real.setOvernightHrv(...args)
    },
  }
})

/** `noFill`: the fill cannot run at all, whatever the reason. */
vi.mock('@/lib/data/postgres/overnight-hrv-backfill', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/data/postgres/overnight-hrv-backfill')>()
  return {
    ...real,
    fillMissingOvernightHrv: async (...args: Parameters<typeof real.fillMissingOvernightHrv>) => {
      if (fault.noFill) throw new Error('made-up failure')
      return real.fillMissingOvernightHrv(...args)
    },
  }
})

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000033743'
const TZ = 'Australia/Brisbane'

describe.skipIf(!canRun)('releasing our overnight HRV onto a database 1.557.0 left (#3374)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const today = todayInTz(TZ)
  const days = Array.from({ length: 31 }, (_, i) => shiftDateStr(today, i - 30))
  const past = days.slice(0, -1)
  /** Days after `days[0]`, never negative in a remainder, for the longer history below. */
  const at = (d: string, mod: number) => ((Math.round((Date.parse(d) - Date.parse(days[0])) / 86_400_000) % mod) + mod) % mod
  const average = (d: string) => 66 + [-6, 0, 6][at(d, 3)]
  /** Nights Oura has since sent with another series. */
  const revised = new Map<string, number>()
  const median = (d: string) => revised.get(d) ?? 50 + [8, 0, -8, 4][at(d, 4)]

  const doc = (d: string) => {
    const m = median(d)
    const start = `${shiftDateStr(d, -1)}T22:30:00+10:00`
    return {
      ...sleepPeriod, id: `rel-${d}`, day: d, bedtime_start: start, bedtime_end: `${d}T06:30:00+10:00`,
      average_hrv: average(d), hrv: { interval: 300, items: [m - 2, m - 1, m, m + 1, m + 2], timestamp: start },
    }
  }

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, 'issue-3374-release@example.com', TZ])
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })
  beforeEach(async () => {
    fault.failOnFigure = 0
    fault.figures = 0
    fault.noFill = false
    revised.clear()
    for (const t of ['sleep_sessions', 'oura_cloud_sleep_periods', 'body_metrics', 'oura_daily_derived']) {
      await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
    }
  })

  async function sync(dates: string[]) {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const { writeOuraCloudData } = await import('@/lib/oura/cloud/ingest')
    await writeOuraCloudData(repo, USER, mapOuraDocuments(dates.map(d => ({ type: 'sleep' as const, doc: SleepDoc.parse(doc(d)) }))), repo)
  }

  const sessions = () => repo.listSleepSessions(USER, shiftDateStr(today, -60), today)
  /** What `date` scores with every night on the source's average, and with every night on ours. */
  async function bounds(date: string) {
    const all = await sessions()
    const onAverage = scoreSleepForDate(onSourceAverageHrv(all), date, TZ)!.result.score
    const onOurs = scoreSleepForDate(all.map(s => ({ ...s, overnightHrvMs: median(s.date) })), date, TZ)!.result.score
    return { onAverage, onOurs, low: Math.min(onAverage, onOurs), high: Math.max(onAverage, onOurs) }
  }
  const stored = async () => new Map((await repo.getOuraDailyDerived(USER, shiftDateStr(today, -70), today)).map(r => [r.day, r.sleepScore]))
  const figures = async () => new Map((await pool.query(
    `SELECT date::text AS date, overnight_hrv_ms::float AS ours FROM sleep_sessions WHERE user_id = $1 ORDER BY date`, [USER])).rows.map(r => [r.date, r.ours]))

  /** Writes `dates` and leaves them as 1.557.0 would: no figure of ours, the score on the average. */
  async function asOldServer(dates: string[]) {
    await sync(dates)
    await pool.query(`UPDATE sleep_sessions SET overnight_hrv_ms = NULL WHERE user_id = $1 AND date = ANY($2::date[])`, [USER, dates])
    for (const d of dates) {
      await repo.upsertOuraDailyDerived(USER, d, { sleepScore: (await bounds(d)).onAverage })
    }
  }

  async function expectWithinBounds(before: Map<string, number | null | undefined>) {
    const after = await stored()
    for (const [date, score] of after) {
      if (score == null || score === before.get(date)) continue
      const b = await bounds(date)
      expect(score, date).toBeGreaterThanOrEqual(b.low)
      expect(score, date).toBeLessThanOrEqual(b.high)
    }
    return after
  }

  it('the two ways of scoring these nights differ, so the bounds mean something', async () => {
    await asOldServer(past)
    const gaps = await Promise.all(past.slice(-6).map(async d => { const b = await bounds(d); return b.high - b.low }))
    expect(Math.max(...gaps)).toBeGreaterThan(2)
  })

  it('the same documents again fill every past night and move no stored score', async () => {
    await asOldServer(past)
    const before = await stored()
    await sync(past.slice(-3))
    expect([...(await figures()).values()]).toEqual(past.map(median))
    expect(await stored()).toEqual(before)
  })

  it('the daily and the weekly pass move no stored score', async () => {
    await asOldServer(past)
    const before = await stored()
    await sync(past.slice(-2))
    await sync(past.slice(-9))
    expect(await stored()).toEqual(before)
  })

  it('a new night is scored as it would be with every night on ours', async () => {
    await asOldServer(past)
    const before = await stored()
    await sync([today])
    const after = await expectWithinBounds(before)
    expect(after.get(today)).toBe((await bounds(today)).onOurs)
    for (const d of past) expect(after.get(d), d).toBe(before.get(d))
  })

  it('a read before any sync shows the source-average score', async () => {
    await asOldServer(days)
    const { buildReadinessPayload } = await import('@/lib/health/readiness-payload')
    const payload = await buildReadinessPayload(USER, TZ)
    expect(payload.sleepScore).toBe((await bounds(today)).onAverage)
    expect((await stored()).get(today)).toBe((await bounds(today)).onAverage)
  })

  it('a fill that fails part way leaves no figure, and the sync scores nothing on ours', async () => {
    await asOldServer(past)
    const before = await stored()
    fault.figures = 0
    fault.failOnFigure = 5
    await sync([...past.slice(-2), today])
    expect([...(await figures()).values()].filter(v => v != null)).toEqual([])
    const after = await stored()
    expect(after.get(today)).toBe((await bounds(today)).onAverage)
    for (const d of past) expect(after.get(d), d).toBe(before.get(d))

    fault.failOnFigure = 0
    await sync([today])
    expect([...(await figures()).values()]).toEqual(days.map(median))
    await expectWithinBounds(after)
    // Today had no score before the failure; the two nights the failed pass left alone keep theirs.
    expect((await stored()).get(today)).toBe((await bounds(today)).onOurs)
    for (const d of past) expect((await stored()).get(d), d).toBe(before.get(d))
  })

  it.each([14, 60])('a first fill that fails on a %i-day pass rewrites no finished day once it succeeds', async passDays => {
    const history = Array.from({ length: 60 }, (_, i) => shiftDateStr(today, i - 60))
    await asOldServer(history)
    const before = await stored()
    fault.noFill = true
    await sync(history.slice(-passDays))
    fault.noFill = false
    await sync([today])
    const after = await stored()
    expect(after.get(today)).toBe((await bounds(today)).onOurs)
    after.delete(today)
    expect(after).toEqual(before)
  }, 30_000)

  it('a failed fill keeps the figures a filled person holds and empties only a stale one', async () => {
    await asOldServer(past)
    await sync(days)
    const figuresBefore = await figures()
    const before = await stored()

    fault.noFill = true
    const stale = past.at(-2)!
    revised.set(stale, median(stale) - 20)
    await sync(past.slice(-14))
    const figuresAfter = await figures()
    for (const d of days) expect(figuresAfter.get(d), d).toBe(d === stale ? null : figuresBefore.get(d))
    for (const d of days.filter(x => x !== stale)) expect((await stored()).get(d), d).toBe(before.get(d))
    expect((await stored()).get(stale)).toBe((await bounds(stale)).onAverage)

    // The next good sync, of another night altogether, restores it and scores it again.
    fault.noFill = false
    await sync([today])
    expect((await figures()).get(stale)).toBe(median(stale))
    expect((await stored()).get(stale)).toBe((await bounds(stale)).onOurs)
  })

  it('a night that arrives during a failed fill is scored again once it is restored', async () => {
    await asOldServer(past)
    await sync(past.slice(-3))
    fault.noFill = true
    await sync([today])
    expect((await figures()).get(today)).toBeNull()
    expect((await stored()).get(today)).toBe((await bounds(today)).onAverage)

    fault.noFill = false
    await sync([past[0]])
    expect((await stored()).get(today)).toBe((await bounds(today)).onOurs)
  })

  it('a date whose main night has no series, or only a nap, is not picked up again', async () => {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const { writeOuraCloudData } = await import('@/lib/oura/cloud/ingest')
    const [a, b] = [past.at(-1)!, past.at(-2)!]
    const napOn = (d: string, type: string) => ({
      ...doc(d), id: `nap-${d}`, type, bedtime_start: `${d}T14:00:00+10:00`, bedtime_end: `${d}T14:40:00+10:00`, total_sleep_duration: 1800,
    })
    await writeOuraCloudData(repo, USER, mapOuraDocuments(
      [{ ...doc(a), hrv: null }, napOn(a, 'sleep'), napOn(b, 'sleep')].map(d => ({ type: 'sleep' as const, doc: SleepDoc.parse(d) }))), repo)
    const { fillMissingOvernightHrv } = await import('@/lib/data/postgres/overnight-hrv-backfill')
    const { getDb } = await import('@/lib/data/postgres/client')
    expect(await fillMissingOvernightHrv(getDb(), USER, TZ)).toMatchObject({ nights: 0 })
  })

  it('only a sleep write waits for the sleep lock, and it takes it once', async () => {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const { writeOuraCloudData } = await import('@/lib/oura/cloud/ingest')
    const { workout } = await import('@/lib/oura/cloud/__tests__/fixtures')
    const { WorkoutDoc } = await import('@/lib/oura/cloud/documents')
    let release!: () => void
    let held!: Promise<void>
    // The lock is taken in the database, so wait until it is held before writing against it.
    await new Promise<void>((taken, failed) => {
      held = repo.withOuraSleepWriteLock(USER, () => new Promise<void>(r => { release = r; taken() }))
      held.catch(failed)
    })
    try {
      const writes = mapOuraDocuments([{ type: 'workout', doc: WorkoutDoc.parse(workout) }])
      const done = writeOuraCloudData(repo, USER, writes, repo).then(() => 'written')
      expect(await Promise.race([done, new Promise(r => setTimeout(() => r('waiting'), 5000))])).toBe('written')
    } finally {
      release()
      await held
    }
    const lock = vi.spyOn(repo, 'withOuraSleepWriteLock')
    await writeOuraCloudData(repo, USER, mapOuraDocuments([{ type: 'sleep', doc: SleepDoc.parse(doc(today)) }]), repo)
    expect(lock).toHaveBeenCalledTimes(1)
    lock.mockRestore()
  }, 30_000)

  it('a rollback for two nights and forward again stays within the two', async () => {
    await asOldServer(past.slice(0, -1))
    await sync(past.slice(-3, -2))
    await asOldServer([past.at(-1)!, today])

    const { buildReadinessPayload } = await import('@/lib/health/readiness-payload')
    const read = await buildReadinessPayload(USER, TZ)
    expect(read.sleepScore).toBe((await bounds(today)).onAverage)

    const before = await stored()
    await sync([past.at(-1)!, today])
    expect([...(await figures()).values()]).toEqual(days.map(median))
    await expectWithinBounds(before)
  })

  it('once filled, the check finds nothing to do', async () => {
    await asOldServer(past)
    const { fillMissingOvernightHrv } = await import('@/lib/data/postgres/overnight-hrv-backfill')
    const { getDb } = await import('@/lib/data/postgres/client')
    expect((await fillMissingOvernightHrv(getDb(), USER, TZ)).filled).toBe(past.length)
    expect(await fillMissingOvernightHrv(getDb(), USER, TZ)).toMatchObject({ nights: 0 })
  })
})
