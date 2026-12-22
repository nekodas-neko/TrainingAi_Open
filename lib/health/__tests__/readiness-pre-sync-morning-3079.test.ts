// #3079: a readiness read before Oura has delivered last night must not write a finished day.
//
// Under the Oura API last night lands only after the Oura app syncs, often mid-morning. Until then
// the newest night is yesterday's, and the payload used to persist its composite to YESTERDAY's row,
// built from today's activity, load and illness inputs, replacing the readiness that day had shown.
// Driven through the real `buildReadinessPayload`, because the defect was the persist's day key.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { BASELINE_MIN_NIGHTS } from '@trainingai/shared/health/readiness-composite'
import { currentSleepScore } from '@trainingai/shared/health/sleep-card-night'

const repo = {
  listBodyMetrics: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  listSleepSessions: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  getWorkoutSessionsFrom: vi.fn(async (_u: string, _f: Date) => [] as unknown[]),
  getOuraDaily: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  getActiveProgram: vi.fn(async (_u: string) => null),
  getHrForWindow: vi.fn(async (_u: string, _f: Date, _t: Date) => [] as unknown[]),
  getOuraDailySummary: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  // #4548: the payload now names a swallowed read, so a fake repository has to answer it.
  getRecoveryContributors: vi.fn(async () => []),
  getOvernightRecoveryHours: vi.fn(async () => []),
  getOuraCloudSwitchDay: vi.fn(async () => null),
  getOuraCloudMetChangedAt: vi.fn(async () => []),
  listDoseEvents: vi.fn(async () => []),
  getPerMinuteMovementSeries: vi.fn(async () => []),
  listActivityLogs: vi.fn(async () => []),
  getObservedHrProfile: vi.fn(async () => ({ min: null, max: null, avg: null, sampleCount: 0, isReliable: false, outOfBandRejected: 0, highestPlausible: null })),
  listFitnessTests: vi.fn(async () => []),
  getOuraDailyDerived: vi.fn(async (_u: string, _f: string, _t: string) => [] as unknown[]),
  getLatestOuraCloudVitals: vi.fn(async (_u: string) => null),
  getMoodLog: vi.fn(async (_u: string, _d: string) => null),
  getUserById: vi.fn(async (_u: string) => ({ timezone: 'Australia/Brisbane', dateOfBirth: '1990-01-01', sex: 'male', heightCm: 180 })),
  getUserGoals: vi.fn(async (_u: string) => ({ stepsGoal: null })),
  upsertOuraDailyDerived: vi.fn(async (_u: string, _d: string, _p: Record<string, unknown>) => undefined),
  upsertOuraDailySummary: vi.fn(async () => undefined),
}

vi.mock('@/lib/data', () => ({
  getRepository: async () => repo,
  getRepositoryAsync: async () => repo,
}))

// Pinned to V1 whatever `SLEEP_SCORE_V2_FROM` holds: these nights are dated relative to today, so a
// cutover set at or before today would move their sleep scores and turn the goldens red. The constant
// is read through the module's own binding, so the mock also defaults `computeSleepScore` to V1.
vi.mock('@trainingai/shared/health/sleep-score', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@trainingai/shared/health/sleep-score')>()
  return {
    ...actual,
    SLEEP_SCORE_V2_FROM: null,
    computeSleepScore: ((session, tz, opts) =>
      actual.computeSleepScore(session, tz, { v2From: null, ...opts })) as typeof actual.computeSleepScore,
  }
})

import { buildReadinessPayload } from '@/lib/health/readiness-payload'
import { scoreSleepForDate } from '@trainingai/shared/health/sleep-score-for-date'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

/**
 * A fixed-offset zone whose local time is about 01:00 right now, so the just-after-midnight case
 * runs on every CI run rather than once a day (dates rule: Etc/GMT sign is inverted).
 */
function zoneNearLocalOneAm(): string {
  const off = ((1 - new Date().getUTCHours() + 36) % 24) - 12
  return off === 0 ? 'Etc/GMT' : off > 0 ? `Etc/GMT-${off}` : `Etc/GMT+${-off}`
}

const HOUR = 3_600_000

/**
 * `days` nights of Oura-API history ending on the morning `lastDaysAgo` days ago. Each night runs
 * 22:30 → 06:30 local, and its body-metrics row is that wake day's.
 */
function history(tz: string, days: number, lastDaysAgo: number) {
  const today = todayInTz(tz)
  const wakeDays = Array.from({ length: days }, (_, i) => shiftDateStr(today, -(lastDaysAgo + days - 1 - i)))
  const sleep = wakeDays.map((d, i) => {
    const mid = dateStrMidnightInTz(d, tz).getTime()
    return {
      id: `s${i}`, date: d, ouraId: `cloud-${d}`,
      sleepStart: new Date(mid - 1.5 * HOUR), sleepEnd: new Date(mid + 6.5 * HOUR),
      durationHours: 7.4, deepSleepHours: 1.4, remSleepHours: 1.6, lightSleepHours: 4.4, awakHours: 0.6,
      efficiency: 90, avgHrv: 50 + (i % 3), restingHeartRate: 52 + (i % 2), respiratoryRate: 14.5,
      durationSource: 'oura_cloud', respiratoryRateSource: 'oura_cloud',
    }
  })
  const body = wakeDays.map((d, i) => ({
    date: d, hrvMs: 50 + (i % 3), restingHeartRate: 52 + (i % 2),
    hrvSource: 'oura_cloud', restingHeartRateSource: 'oura_cloud',
  }))
  return { today, sleep, body }
}

function readinessWrites() {
  return repo.upsertOuraDailyDerived.mock.calls
    .filter(([, , patch]) => patch.readinessScore !== undefined)
    .map(([, day, patch]) => ({ day, score: patch.readinessScore }))
}

beforeEach(() => {
  for (const fn of Object.values(repo)) (fn as { mockClear: () => void }).mockClear()
})

describe.each([
  ['Australia/Brisbane'],
  [zoneNearLocalOneAm()],
])('readiness persist before and after Oura delivers last night (%s)', tz => {
  it('before the sync: serves a score but writes no readiness to any day', async () => {
    const { today, sleep, body } = history(tz, BASELINE_MIN_NIGHTS + 8, 1)
    repo.listSleepSessions.mockResolvedValue(sleep)
    repo.listBodyMetrics.mockResolvedValue(body)

    const out = await buildReadinessPayload('u1', tz)

    // The screen still has a number to show (built on the newest night it has)...
    expect(out.readinessDisplayScore).not.toBeNull()
    // ...but yesterday's stored readiness is the morning's, and today has no night to key one on.
    expect(readinessWrites()).toEqual([])
    // Nor a sleep score: yesterday's night was scored when it was today's, or by the re-score when
    // Oura changed it, never by a read of a later day (#3085 review). The screen still shows one.
    expect(out.sleepScore).not.toBeNull()
    const sleepDays = repo.upsertOuraDailyDerived.mock.calls.filter(([, , p]) => p.sleepScore !== undefined).map(([, day]) => day)
    expect(sleepDays).toEqual([])
    // The Activity finalise (#2435) does store yesterday's activity-only row; nothing else may.
    const otherThanActivity = repo.upsertOuraDailyDerived.mock.calls.filter(([, , p]) => p.activityContributors === undefined)
    expect(otherThanActivity.map(([, day]) => day)).not.toContain(shiftDateStr(today, -1))
  })

  // #3667: the score carries the night it scored, so no surface shows an older night's as today's.
  it('dates the sleep score by the night it scored', async () => {
    for (const gap of [0, 1, 3]) {
      const { today, sleep, body } = history(tz, BASELINE_MIN_NIGHTS + 8, gap)
      repo.listSleepSessions.mockResolvedValue(sleep)
      repo.listBodyMetrics.mockResolvedValue(body)
      const out = await buildReadinessPayload('u1', tz)
      expect(out.sleepScore, `gap ${gap}`).not.toBeNull()
      expect(out.sleepScoreDate, `gap ${gap}`).toBe(shiftDateStr(today, -gap))
      expect(currentSleepScore(out, today), `gap ${gap}`).toBe(gap <= 1 ? out.sleepScore : null)
    }
  })

  // #4252: the readiness inputs' night is named too, whatever its age.
  it('dates the readiness inputs by the night they came from', async () => {
    for (const gap of [0, 1, 4]) {
      const { today, sleep, body } = history(tz, BASELINE_MIN_NIGHTS + 8, gap)
      repo.listSleepSessions.mockResolvedValue(sleep)
      repo.listBodyMetrics.mockResolvedValue(body)
      const out = await buildReadinessPayload('u1', tz)
      expect(out.nightDate, `gap ${gap}`).toBe(shiftDateStr(today, -gap))
    }
  })

  // #4252: a score built on a night older than yesterday is not served as today's, the way the sleep
  // score is not. Last night's (gap 0 and 1) is unchanged.
  it('serves no readiness score on a night older than yesterday', async () => {
    for (const gap of [0, 1, 2, 4]) {
      const { today, sleep, body } = history(tz, BASELINE_MIN_NIGHTS + 8, gap)
      repo.listSleepSessions.mockResolvedValue(sleep)
      repo.listBodyMetrics.mockResolvedValue(body)
      const out = await buildReadinessPayload('u1', tz)
      const current = gap <= 1
      expect(out.readinessDisplayScore === null, `gap ${gap}`).toBe(!current)
      expect(out.score === null, `gap ${gap}`).toBe(!current)
      expect(out.nightDate, `gap ${gap}`).toBe(shiftDateStr(today, -gap))
      expect(out.availability?.find(a => a.metric === 'readiness')?.state === 'present', `gap ${gap}`).toBe(current)
      // The band label goes with the score, so no surface shows "Good" for a number it hides. The
      // components stay: they explain the night's inputs.
      expect(out.label === null, `gap ${gap}`).toBe(!current)
      expect(out.availability?.find(a => a.metric === 'readiness')?.gap, `gap ${gap}`).toBe(current ? null : 'stale_night')
      expect(out.components, `gap ${gap}`).toBeDefined()
    }
  })

  it("after the sync: writes today's row, and only today's", async () => {
    const { today, sleep, body } = history(tz, BASELINE_MIN_NIGHTS + 8, 0)
    repo.listSleepSessions.mockResolvedValue(sleep)
    repo.listBodyMetrics.mockResolvedValue(body)

    await buildReadinessPayload('u1', tz)

    const writes = readinessWrites()
    expect(writes).toHaveLength(1)
    expect(writes[0].day).toBe(today)
    expect(writes[0].score).toEqual(expect.any(Number))
  })

  it('stamps the persisted sleep score with its model version beside readiness', async () => {
    const { today, sleep, body } = history(tz, BASELINE_MIN_NIGHTS + 8, 0)
    repo.listSleepSessions.mockResolvedValue(sleep)
    repo.listBodyMetrics.mockResolvedValue(body)

    await buildReadinessPayload('u1', tz)

    const todays = repo.upsertOuraDailyDerived.mock.calls.find(([, day]) => day === today)
    // The same scorer and night window the re-score of a changed night uses (#3085 review).
    expect(todays?.[2].sleepScore).toBe(scoreSleepForDate(sleep as never, today, tz)?.result.score)
    expect(todays?.[2].modelVersions).toEqual({
      readiness: expect.any(String),
      sleep: expect.stringMatching(/^v\d+:/),
    })
  })
})

// #3099: before the sync, the newest night is yesterday's, scored against the 28 days before
// yesterday. The read loaded sleep from today − 28, one day short, so the score on screen could
// differ from the one stored for the same night. The repository here honours the range it is asked
// for, which is what makes the missing day visible.
describe('the sleep score shown before the sync is the one stored for that night (#3099)', () => {
  // #3104 review: the window follows the scored date however old it is. Yesterday's night (before the
  // sync) and a night three days old (the ring not worn since) both get their full 28 days.
  it.each([[1], [3]])('loads the history the scored date needs (newest night %i day(s) old)', async lastDaysAgo => {
    const tz = 'Australia/Brisbane'
    const today = todayInTz(tz)
    const scoredDate = shiftDateStr(today, -lastDaysAgo)
    // Ordinary nights, except the one 29 days before the scored date: inside its 28-day window
    // (counted inclusively), outside today's 28-day load. It is late, short and broken, so leaving it
    // out moves the score by a point.
    const edge = shiftDateStr(scoredDate, -28)
    // Anchored to the scored date, so every case has the same shape around it.
    const sleep = Array.from({ length: 35 }, (_, i) => {
      const d = shiftDateStr(scoredDate, -34 + i)
      const mid = dateStrMidnightInTz(d, tz).getTime()
      const odd = d === edge
      const shift = odd ? 5 * HOUR : 0
      return {
        id: `s${i}`, date: d, ouraId: `cloud-${d}`,
        sleepStart: new Date(mid - 2.5 * HOUR + shift), sleepEnd: new Date(mid + 6 * HOUR + shift),
        durationHours: odd ? 4.5 : 7.6, deepSleepHours: 1.4, remSleepHours: 1.7, lightSleepHours: 4.5,
        awakHours: odd ? 3 : 0.4 + (i % 3) * 0.3, efficiency: odd ? 55 : 88 + (i % 4),
        averageHrvMs: odd ? 20 : 50, lowestHeartRate: 52, respiratoryRate: 14.5,
      }
    })
    repo.listSleepSessions.mockImplementation(async (_u: string, from: string, to: string) => sleep.filter(n => n.date >= from && n.date <= to))
    repo.listBodyMetrics.mockResolvedValue([])

    const out = await buildReadinessPayload('u1', tz)

    // What the night stored when it was today's, or when the re-score wrote it: its own window.
    const stored = scoreSleepForDate(sleep as never, scoredDate, tz)?.result.score
    expect(stored).toEqual(expect.any(Number))
    // The fixture really depends on the edge night, so a short load could not pass by accident.
    expect(scoreSleepForDate(sleep.filter(n => n.date !== edge) as never, scoredDate, tz)?.result.score).not.toBe(stored)
    expect(out.sleepScore).toBe(stored)
  })
})
