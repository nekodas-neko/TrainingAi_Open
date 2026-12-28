// #3374 — the Sleep Score reads our overnight HRV; readiness and Body Battery, which take that score as
// an input, must come out exactly as they did before. Driven through the real payload, day audit and
// battery walk. Made-up numbers.
import { describe, expect, it, vi } from 'vitest'
import { BASELINE_MIN_NIGHTS } from '@trainingai/shared/health/readiness-composite'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const HOUR = 3_600_000
const today = todayInTz(TZ)

const h = vi.hoisted(() => ({ repo: {} as Record<string, unknown> }))
vi.mock('@/lib/data', () => ({ getRepository: async () => h.repo, getRepositoryAsync: async () => h.repo }))
vi.mock('@/lib/oura-models/constants-inject', () => ({ tryEnsureServerOuraConstants: () => {} }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { computeBodyBatteryDay } from '@/lib/health/body-battery-day'
import { buildDayAudit } from '@trainingai/shared/health/score-audit/build-day-audit'
import type { WorkoutRepository } from '@/lib/data/repository'

const start = Date.now()
const days = Array.from({ length: BASELINE_MIN_NIGHTS + 8 }, (_, i) => shiftDateStr(today, -(BASELINE_MIN_NIGHTS + 7 - i)))
/** The source's average is steady; ours, where given, drops hard on the last night. */
function nights(withOurs: boolean) {
  return days.map(d => {
    const mid = dateStrMidnightInTz(d, TZ).getTime()
    return {
      id: `id-${d}`, userId: 'u', date: d, ouraId: `cloud-${d}`, createdAt: new Date(mid),
      sleepStart: new Date(mid - 1.5 * HOUR), sleepEnd: new Date(mid + 6.5 * HOUR),
      durationHours: 7.4, deepSleepHours: 1.4, remSleepHours: 1.6, lightSleepHours: 4.4, awakHours: 0.6,
      efficiency: 90, averageHrvMs: 70, ...(withOurs ? { overnightHrvMs: d === today ? 20 : 50 } : {}),
    }
  })
}
const body = days.map(d => ({ date: d, hrvMs: 50, restingHeartRate: 52, hrvSource: 'oura_cloud', restingHeartRateSource: 'oura_cloud' }))

function repo(withOurs: boolean) {
  const writes: { day: string; patch: Record<string, unknown> }[] = []
  const firstHr = start - 2 * HOUR
  const methods: Record<string, unknown> = {
    listSleepSessions: async () => nights(withOurs),
    listBodyMetrics: async () => body,
    getUserById: async () => ({ timezone: TZ, dateOfBirth: '1990-01-01', sex: 'male', heightCm: 180 }),
    getDailyHrPeaks: async () => [],
    getHrForWindow: async () => Array.from({ length: 6 }, (_, i) => ({ timestamp: new Date(firstHr + i * 600_000), bpm: 60 })),
    getObservedHrProfile: async () => ({ min: null, max: null, avg: null, sampleCount: 0, isReliable: false, outOfBandRejected: 0, highestPlausible: null }),
    getOuraDaytimeSignals: async () => ({ temp: [], met: [] }),
    getUserGoals: async () => ({ stepsGoal: null }),
    upsertOuraDailyDerived: async (_u: string, day: string, patch: Record<string, unknown>) => { writes.push({ day, patch }) },
  }
  const nothing = ['getActiveProgram', 'getLatestOuraCloudVitals', 'getMoodLog', 'getDayCheckin', 'getOuraCloudSwitchDay', 'getDaytimeHrvModel']
  const proxy = new Proxy(methods, {
    get: (t, k: string) => k === 'then' ? undefined : t[k] ?? (async () => (nothing.includes(k) ? null : [])),
  })
  return { repo: proxy as unknown as WorkoutRepository, writes }
}

describe('what takes the Sleep Score as an input stays where it was (#3374)', () => {
  it('readiness: the payload differs only in the Sleep Score it shows and stores', async () => {
    const run = async (withOurs: boolean) => {
      const r = repo(withOurs)
      h.repo = r.repo as unknown as Record<string, unknown>
      return { out: await buildReadinessPayload('u', TZ), writes: r.writes }
    }
    const before = await run(false)
    const after = await run(true)
    expect(after.out.sleepScore).toBeLessThan(before.out.sleepScore!)
    const rest = (o: typeof before.out) => {
      const { sleepScore: _s, sleepContributors: _c, sleepScoreCoverage: _v, ...others } = o
      return others
    }
    expect(rest(after.out)).toEqual(rest(before.out))
    const readinessRow = (w: typeof before.writes) => w.filter(x => x.patch.readinessScore !== undefined).map(x => [x.day, x.patch.readinessScore, x.patch.readinessContributors])
    expect(readinessRow(after.writes)).toEqual(readinessRow(before.writes))
    expect(readinessRow(before.writes)).toHaveLength(1)
    expect(after.writes.find(x => x.patch.sleepScore !== undefined)?.patch.sleepScore).toBe(after.out.sleepScore)
  })

  it('day audit: the Sleep pillar moves, the readiness it computes does not', async () => {
    const run = async (withOurs: boolean) => (await buildDayAudit({ repo: repo(withOurs).repo, userId: 'u', date: today, tz: TZ })).pillars
    const before = await run(false)
    const after = await run(true)
    const pick = (p: typeof before, key: string) => p.find(x => x.pillar === key)!
    expect(pick(after, 'sleep').score).toBeLessThan(pick(before, 'sleep').score!)
    expect(pick(before, 'readiness').score).not.toBeNull()
    expect(pick(after, 'readiness').score).toBe(pick(before, 'readiness').score)
    const figures = (p: typeof before) => pick(p, 'readiness').contributors.map(c => [c.key, c.subScore, c.contribution, c.input.value])
    expect(figures(after)).toEqual(figures(before))
    // And it says why its previous-night figure is not the Sleep pillar's.
    expect(JSON.stringify(pick(after, 'readiness'))).toContain("on the source's average HRV")
  })

  it('Body Battery: the sleep-score fallback anchor and the curve are unchanged', async () => {
    const until = new Date(start)
    const run = async (withOurs: boolean) => (await computeBodyBatteryDay({
      repo: repo(withOurs).repo, userId: 'u', tz: TZ, date: today, until, computeReadinessIfMissing: false,
    })).response
    const before = await run(false)
    const after = await run(true)
    expect(before.anchorSource).not.toBe('default')
    expect(after).toEqual(before)
  })
})
