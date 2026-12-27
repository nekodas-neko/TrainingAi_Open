// #3374 — the Sleep Score's HRV part and its normal read our overnight HRV, and the source's average
// where a night has none. The plan's sleep-score trend does not move with it. Made-up numbers.
import { describe, expect, it } from 'vitest'
import { computeSleepScore, sleepScoreBaselines, SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS as WINDOW } from '../sleep-score'
import { nightSessions } from '../sleep-night'
import { shiftDateStr } from '../../date-utils'
import { sleepScoreTrendReading } from '../sleep-trend'
import { buildSleepAudit } from '../score-audit/sleep'
import type { SleepSession } from '../../types/body'

const TZ = 'Australia/Brisbane'
const HOUR = 3_600_000

function night(day: number, over: Partial<SleepSession> = {}): SleepSession {
  const date = `2026-09-${String(day).padStart(2, '0')}`
  const mid = Date.parse(`${date}T00:00:00+10:00`)
  return {
    id: `n${day}`, userId: 'u1', date, createdAt: new Date(mid),
    sleepStart: new Date(mid - 1.5 * HOUR), sleepEnd: new Date(mid + 6.5 * HOUR),
    durationHours: 7.4, deepSleepHours: 1.4, remSleepHours: 1.6, lightSleepHours: 4.4, awakHours: 0.6,
    efficiency: 90, averageHrvMs: 70, ...over,
  }
}
/** Ten prior nights: our figure around 50, the source's average around 70. */
const priors = Array.from({ length: 10 }, (_, i) => night(i + 1, { overnightHrvMs: 50 }))
const hrvPart = (s: SleepSession, history: SleepSession[] = priors) =>
  computeSleepScore(s, TZ, sleepScoreBaselines(history, TZ, s))!.components.hrv

describe('the Sleep Score reads our overnight HRV (#3374)', () => {
  it('learns the normal and scores the night on ours', () => {
    expect(sleepScoreBaselines(priors, TZ).hrvBaselineMs).toBe(50)
    const usual = hrvPart(night(11, { overnightHrvMs: 50 }))
    expect(hrvPart(night(11, { overnightHrvMs: 30 }))).toBeLessThan(usual)
    // The source's average no longer matters on a night that has ours.
    expect(hrvPart(night(11, { overnightHrvMs: 50, averageHrvMs: 20 }))).toBe(usual)
  })

  it("takes the source's average where ours is empty, tonight and in the normal", () => {
    const bare = priors.map(p => ({ ...p, overnightHrvMs: null }))
    expect(sleepScoreBaselines(bare, TZ).hrvBaselineMs).toBe(70)
    expect(hrvPart(night(11, { averageHrvMs: 40 }), bare)).toBeLessThan(hrvPart(night(11), bare))
  })

  it("judges a night without our figure against source averages only, not against our normal", () => {
    // As a night an older server wrote after a rollback: ten priors hold ours (50), and their source average (70).
    const tonight = night(11)
    expect(sleepScoreBaselines(priors, TZ, tonight).hrvBaselineMs).toBe(70)
    expect(hrvPart(tonight)).toBe(hrvPart(tonight, priors.map(p => ({ ...p, overnightHrvMs: null }))))
  })

  it('shows the number of nights that went into the normal, source-average ones counted among them', () => {
    // 36 prior nights, so the trailing window drops the oldest. Every third has only the source's average,
    // one has no HRV at all, and one is another device's.
    const history = Array.from({ length: 36 }, (_, i): SleepSession => {
      const date = shiftDateStr('2026-07-01', i)
      const mid = Date.parse(`${date}T00:00:00+10:00`)
      return {
        ...night(1), id: `h${i}`, date, sleepStart: new Date(mid - 1.5 * HOUR), sleepEnd: new Date(mid + 6.5 * HOUR),
        hrvSource: i === 30 ? 'garmin' : 'oura_cloud', averageHrvMs: i === 31 ? undefined : 60 + i,
        overnightHrvMs: i === 31 || i % 3 === 0 ? null : 30 + i,
      }
    })
    const tonight = { ...night(20, { overnightHrvMs: 50 }), hrvSource: 'oura_cloud' }
    const used = history.filter(s => s.hrvSource === 'oura_cloud' && s.averageHrvMs != null).slice(-WINDOW)
    const averaged = used.filter(s => s.overnightHrvMs == null).length
    expect(used).toHaveLength(WINDOW)
    expect(averaged).toBeGreaterThan(2)
    const values = used.map(s => s.overnightHrvMs ?? s.averageHrvMs!).sort((a, b) => a - b)

    const b = sleepScoreBaselines(history, TZ, tonight)
    expect(b.hrvBaselineNights).toBe(used.length)
    expect(b.hrvBaselineAverageNights).toBe(averaged)
    expect(b.hrvBaselineMs).toBe((values[values.length / 2 - 1] + values[values.length / 2]) / 2)

    const audit = buildSleepAudit({ date: tonight.date, tz: TZ, sleepSessions: [...history, tonight], derived: null })
    const said = JSON.stringify(audit)
    expect(said).toContain(`from ${used.length} prior nights. ${averaged} of the prior nights are on the source's average`)
    expect(said).toContain(`${used.length} prior nights qualify`)
    expect(said).not.toContain('prior-night mean')

    // A night without our figure is judged on source averages, so every night in its normal is one.
    const bare = sleepScoreBaselines(history, TZ, { ...tonight, overnightHrvMs: null })
    expect(bare.hrvBaselineAverageNights).toBe(bare.hrvBaselineNights)
  })

  it('a split night keeps the main period figure rather than averaging it away', () => {
    const at = (t: string) => new Date(`${t}:00+10:00`)
    const head = night(12, { id: 'head', durationHours: 1.5, averageHrvMs: 90, sleepStart: at('2026-09-11T22:30'), sleepEnd: at('2026-09-12T00:00') })
    const main = night(12, { overnightHrvMs: 48, durationHours: 5.5, sleepStart: at('2026-09-12T01:00'), sleepEnd: at('2026-09-12T06:30') })
    const [joined] = nightSessions([head, main], TZ)
    expect(joined.id).toBe('head')
    expect(joined.overnightHrvMs).toBe(48)
  })

  it('the score audit names the figure it used and counts the averaged nights in the normal', () => {
    const history = [...priors.slice(0, 7), ...priors.slice(7).map(p => ({ ...p, overnightHrvMs: null }))]
    const ours = buildSleepAudit({ date: '2026-09-11', tz: TZ, sleepSessions: [...history, night(11, { overnightHrvMs: 45 })], derived: null })
    const hrv = ours.contributors.find(c => c.key === 'hrv')!
    expect(hrv.input.source).toContain('overnight_hrv_ms')
    expect(hrv.input.note).toContain('Night 45 ms')
    expect(hrv.input.note).toContain("3 of the prior nights are on the source's average")
    const theirs = buildSleepAudit({ date: '2026-09-11', tz: TZ, sleepSessions: [...history, night(11)], derived: null })
    expect(theirs.contributors.find(c => c.key === 'hrv')!.input.source).toContain('average_hrv_ms')
  })

  it("the plan's sleep-score trend is what it was without our figure", () => {
    const nights = Array.from({ length: 16 }, (_, i) => night(i + 1, { overnightHrvMs: i >= 13 ? 25 : 50 }))
    expect(sleepScoreTrendReading(nights, TZ)).toEqual(sleepScoreTrendReading(nights.map(n => ({ ...n, overnightHrvMs: null })), TZ))
  })
})
