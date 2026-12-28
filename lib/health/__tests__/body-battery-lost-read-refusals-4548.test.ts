/**
 * #4548 — the two places that recompute a FINISHED Body Battery day refuse a recompute that lost a
 * read. The admin re-derive is the only path that rewrites a stored row, so it is pinned properly:
 * over three days where the middle one loses its workouts read, that day is reported `failed` with
 * the lost read named, its stored row is left byte-identical, the other two days are still
 * processed, and nothing throws. The replay gives such a day no recompute, only an error.
 *
 * Made-up numbers and ids; no database (an in-memory repository), so this runs everywhere.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/oura-models/constants-inject', () => ({ tryEnsureServerOuraConstants: () => {} }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { BODY_BATTERY_MODEL_VERSION } from '../body-battery-day'
import { rederiveBodyBattery } from '../rederive-body-battery'
import { replayFinishedDays, captureFinishedDays, parseRecording, serialiseRecording } from '../body-battery-replay'
import type { BodyBatteryDailyRow, WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const D1 = '2026-11-18'
const D2 = '2026-11-19'
const D3 = '2026-11-20'
const MIN = 60_000
const at = (date: string, h: number, m = 0) => new Date(dateStrMidnightInTz(date, TZ).getTime() + (h * 60 + m) * MIN)

function heartRate(date: string) {
  const out: { timestamp: Date; bpm: number; source: string | null }[] = []
  for (let m = 6 * 60 + 30; m <= 22 * 60; m += 5) out.push({ timestamp: at(date, 0, m), bpm: 64 + (m % 3), source: 'any_source' })
  return out
}

const storedRow = (date: string): BodyBatteryDailyRow => ({
  date, anchor: 70, anchorSource: 'sleep', endValue: 71, dayMin: 68, dayMax: 72,
  totalCharged: 3, totalDrained: 2, restingHr: 56, hrMax: 180, hrMaxObserved: 96, hrSampleCount: 30,
  modelVersion: 'v5:old',
})

/** An in-memory repository holding one stored row per day; `lostWorkoutsFor` names the day whose workouts read fails. */
function fixture(lostWorkoutsFor: string | null) {
  const rows = new Map<string, BodyBatteryDailyRow>([D1, D2, D3].map(d => [d, storedRow(d)]))
  const upserts: string[] = []
  const hr = [D1, D2, D3].flatMap(heartRate)
  const repo = {
    getOuraDaily: async () => [],
    getOuraDailyDerived: async () => [],
    listBodyMetrics: async (_u: string, from: string, to: string) => Array.from({ length: 28 }, (_, i) => shiftDateStr(to, -27 + i))
      .filter(d => d >= from).map(date => ({ date, restingHeartRate: 56, restingHeartRateSource: 'device_b', hrvMs: 58, hrvSource: 'device_b', steps: 6000 })),
    listSleepSessions: async () => [],
    getDailyHrPeaks: async () => [],
    getHrForWindow: async (_u: string, from: Date, to: Date) => hr.filter(r => r.timestamp >= from && r.timestamp < to),
    getUserById: async () => ({ id: 'u', dateOfBirth: '1990-01-01', activityLevel: 'moderate' }),
    getOuraCloudSwitchDay: async () => null,
    getOuraDaytimeSignals: async () => ({ temp: [], met: [] }),
    getBodyBatteryHistory: async (_u: string, from: string, to: string) => [...rows.values()].filter(r => r.date >= from && r.date <= to).map(r => ({ ...r })),
    getDaytimeHrvModel: async () => null,
    listFitnessTests: async () => [],
    getWorkoutSessionsFrom: async (_u: string, from: Date) => {
      if (lostWorkoutsFor && from.getTime() === dateStrMidnightInTz(lostWorkoutsFor, TZ).getTime()) throw new Error('connection terminated unexpectedly')
      return []
    },
    getUserGoals: async () => ({ stepsGoal: 8000 }),
    listActivityLogs: async () => [],
    upsertBodyBatteryDaily: async (_u: string, r: BodyBatteryDailyRow) => { upserts.push(r.date); rows.set(r.date, { ...r }); return true },
  }
  return { repo: repo as unknown as WorkoutRepository, rows, upserts }
}

describe('#4548: the admin re-derive and a lost read', () => {
  it('a day that loses a read is reported failed and left as stored; the other two days are still processed', async () => {
    const { repo, rows, upserts } = fixture(D2)
    const before = JSON.stringify(rows.get(D2))
    const result = await rederiveBodyBattery({ repo, userId: 'u', tz: TZ, from: D1, to: D3, dryRun: false })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const by = (d: string) => result.report.days.find(x => x.date === d)!

    // The lost day: named, labelled for what happened, never written, no recompute reported.
    expect(by(D2)).toEqual({ date: D2, action: 'lost-read', error: 'lost reads: workouts' })
    expect(JSON.stringify(rows.get(D2))).toBe(before)
    expect(upserts).not.toContain(D2)
    expect(result.report.summary.failed).toBe(1)
    expect(result.report.summary.noRow).toBe(0)

    // The others ran as normal and rewrote their v5 rows under the current model.
    expect(by(D1).action).toBe('written')
    expect(by(D3).action).toBe('written')
    expect(upserts.sort()).toEqual([D1, D3])
    expect(rows.get(D1)!.modelVersion).toBe(BODY_BATTERY_MODEL_VERSION)
  })

  it('a dry run reports the same, and writes nothing', async () => {
    const { repo, upserts } = fixture(D2)
    const result = await rederiveBodyBattery({ repo, userId: 'u', tz: TZ, from: D1, to: D3, dryRun: true })
    if (!result.ok) throw new Error('range refused')
    expect(result.report.days.map(d => d.action)).toEqual(['written', 'lost-read', 'written'])
    expect(upserts).toEqual([])
  })

  it('with no read lost, every day is processed (no false stop)', async () => {
    const { repo } = fixture(null)
    const result = await rederiveBodyBattery({ repo, userId: 'u', tz: TZ, from: D1, to: D3, dryRun: false })
    if (!result.ok) throw new Error('range refused')
    expect(result.report.days.map(d => d.action)).toEqual(['written', 'written', 'written'])
    expect(result.report.summary.failed).toBe(0)
  })
})

describe('#4548: the replay and a lost read', () => {
  it('a marked day gives no recompute and an error naming the lost reads', async () => {
    const { recording, dates } = await captureFinishedDays(fixture(D2).repo, 'u', TZ, D1, D3)
    const days = await replayFinishedDays(parseRecording(serialiseRecording(recording)), dates)
    const lost = days.find(d => d.date === D2)!
    expect(lost.recomputed).toBeNull()
    expect(lost.error).toBe('lost reads: workouts')
    expect(lost.stored).not.toBeNull()
    expect(days.filter(d => d.date !== D2).map(d => d.recomputed?.date)).toEqual([D1, D3])
  })
})
