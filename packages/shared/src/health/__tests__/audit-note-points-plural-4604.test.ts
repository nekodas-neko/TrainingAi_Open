import { describe, it, expect, vi } from 'vitest'
import { buildModelReportCalibration } from '../model-report-calibration'

// #4604: two audit notes spelled "1 points". The readiness one needs a suppression of exactly 1 or 2,
// which the real radar never returns (10 and 25), so the radar is stubbed here.
const suppression = vi.hoisted(() => ({ value: 0 }))
vi.mock('@trainingai/shared/health/illness-radar', async importOriginal => {
  const actual = await importOriginal<typeof import('@trainingai/shared/health/illness-radar')>()
  return {
    ...actual,
    computeIllnessRadar: () => ({ flag: 'elevated', score: 40, biomarkers: {}, readinessSuppression: suppression.value }),
  }
})

import { buildReadinessAudit } from '../score-audit/readiness'

const summary = {
  date: '2026-07-24',
  sleepDurationHours: 7.9, sleepEfficiency: 91, deepSleepHours: 1.4, remSleepHours: 1.7,
  restlessPeriods: 12, sleepLatencySec: 720, hrvAvgMs: 60, rhrLowBpm: 53, rhrAvgBpm: 56,
  recoveryIndexHours: 5.4, tempMeanC: 34.8, tempDevC: 0.05, metAvg: 1.3, breathAvgRpm: 14.2,
  hrvBaseline: { meanX8: 480, devX8: 48 }, rhrBaseline: { meanX8: 424, devX8: 24 },
  tempBaseline: { meanX8: 27840, devX8: 80 }, sleepBaseline: { meanX8: 3792, devX8: 360 },
  metBaseline: { meanX8: 10, devX8: 2 }, breathBaseline: { meanX8: 1136, devX8: 64 },
  nHistory: 22,
} as never

function readinessNotes(n: number): string {
  suppression.value = n
  const audit = buildReadinessAudit({
    date: '2026-07-24', sleepScore: 82, activityScore: 70, ouraDaily: null, derived: null,
    summary, priorSummary: { ...(summary as object), date: '2026-07-23' } as never,
  })
  return audit.notes.join(' ')
}

describe('readiness illness note count', () => {
  it('writes no suppression note at 0', () => {
    expect(readinessNotes(0)).not.toContain('subtracted')
  })
  it('says "1 point" at 1', () => {
    const t = readinessNotes(1)
    expect(t).toContain('subtracted 1 point from')
    expect(t).not.toContain('1 points')
  })
  it('says "2 points" at 2', () => {
    expect(readinessNotes(2)).toContain('subtracted 2 points from')
  })
})

describe('calibration compression note count', () => {
  const copy = { unit: 'day', unitPlural: 'days' }
  const labels = ['a', 'b', 'c', 'd', 'e']
  // Rating series spans stored 1 and 5 (a wide spread); the model scores differ by `gap`.
  function note(gap: number): string {
    const modelByDate = new Map<string, number | null>()
    const ratingByDate = new Map<string, number | null>()
    for (let i = 0; i < 8; i++) {
      const d = `2026-07-${String(i + 1).padStart(2, '0')}`
      modelByDate.set(d, 70 + (i === 0 ? gap : 0))
      ratingByDate.set(d, i === 0 ? 1 : 5)
    }
    const out = buildModelReportCalibration({ from: '2026-07-01', to: '2026-07-31', modelByDate, ratingByDate, labels, copy })
    return out.notes.find(n => n.startsWith('Compression')) ?? ''
  }
  it('says "0 points" at 0', () => expect(note(0)).toContain('uses 0 points ('))
  it('says "1 point" at 1', () => {
    expect(note(1)).toContain('uses 1 point (')
    expect(note(1)).not.toContain('1 points')
  })
  it('says "2 points" at 2', () => expect(note(2)).toContain('uses 2 points ('))
})
