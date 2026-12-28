import { describe, it, expect } from 'vitest'
import { formatInTimeZone } from 'date-fns-tz'
import { computeSleepScore, SLEEP_WEIGHTS, SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS } from '@trainingai/shared/health/sleep-score'
import { computeActivityScore, ACTIVITY_MODEL } from '@trainingai/shared/health/activity-score'
import { READINESS_WEIGHTS } from '@trainingai/shared/health/readiness-composite'
import { getDailyGoals } from '@trainingai/shared/health/daily-goals'
import { renormalisedContributors, fixedWeightContributors } from '../contributors'
import { buildSleepAudit } from '../sleep'
import { buildActivityAudit } from '../activity'
import { buildReadinessAudit } from '../readiness'
import { buildHeartRateAudit } from '../heart-rate'
import type { SleepSession } from '@trainingai/shared/types/body'
import type { OuraDailySummaryRow, OuraDailyDerivedRow } from '@/lib/data/repository'
import { ouraRecoveryContributors } from '@/lib/oura/cloud/readiness-signals-map'

const TZ = 'Australia/Brisbane'

function night(overrides: Partial<SleepSession> = {}): SleepSession {
  return {
    id: 's1',
    userId: 'u1',
    date: '2026-07-24',
    sleepStart: new Date('2026-07-23T13:00:00Z'),
    sleepEnd: new Date('2026-07-23T21:00:00Z'),
    createdAt: new Date('2026-07-24T00:00:00Z'),
    durationHours: 8,
    ...overrides,
  }
}

function summary(overrides: Partial<OuraDailySummaryRow> = {}): OuraDailySummaryRow {
  return {
    date: '2026-07-24',
    sleepDurationHours: 7.9, sleepEfficiency: 91, deepSleepHours: 1.4, remSleepHours: 1.7,
    restlessPeriods: 12, sleepLatencySec: 720, hrvAvgMs: 60, rhrLowBpm: 53, rhrAvgBpm: 56,
    recoveryIndexHours: 5.4, tempMeanC: 34.8, tempDevC: 0.05, metAvg: 1.3, breathAvgRpm: 14.2,
    hrvBaseline: { meanX8: 480, devX8: 48 },
    rhrBaseline: { meanX8: 424, devX8: 24 },
    tempBaseline: { meanX8: 27840, devX8: 80 },
    sleepBaseline: { meanX8: 3792, devX8: 360 },
    metBaseline: { meanX8: 10, devX8: 2 },
    breathBaseline: { meanX8: 1136, devX8: 64 },
    nHistory: 22,
    ...overrides,
  }
}

describe('renormalisedContributors', () => {
  it('redistributes an excluded contributor\'s weight and reproduces the score', () => {
    // Only two of three contributors ran, so the weights renormalise over those two.
    const specs = [
      { key: 'a', label: 'A', input: { value: 1 } },
      { key: 'b', label: 'B', input: { value: 2 } },
      { key: 'c', label: 'C', input: { value: null } },
    ]
    const rows = renormalisedContributors(specs, { a: 80, b: 60 }, { a: 30, b: 10, c: 60 })

    const a = rows.find(r => r.key === 'a')!
    const b = rows.find(r => r.key === 'b')!
    const c = rows.find(r => r.key === 'c')!

    expect(a.effectiveWeight).toBe(0.75)   // 30 / (30+10)
    expect(b.effectiveWeight).toBe(0.25)
    expect(c.effectiveWeight).toBeNull()
    expect(c.excludedReason).toBeTruthy()

    // The contributions must sum to the weighted mean the model itself would produce.
    const total = rows.reduce((s, r) => s + (r.contribution ?? 0), 0)
    expect(total).toBeCloseTo((80 * 30 + 60 * 10) / 40, 6)
  })

  it('keeps absolute weights for a fixed-weight model', () => {
    const rows = fixedWeightContributors(
      [{ key: 'x', label: 'X', input: { value: 1 }, subScore: 50, provisional: false }],
      { x: 0.25 },
    )
    expect(rows[0].effectiveWeight).toBe(0.25)
    expect(rows[0].contribution).toBe(12.5)
  })
})

describe('buildSleepAudit', () => {
  // Sub-scores are exposed rounded, so a rebuilt sum lands within 1 of the score by construction.
  it('contributions rebuild the score computeSleepScore returns, within rounding', () => {
    const s = night({ efficiency: 92, remSleepHours: 1.6, deepSleepHours: 1.3, onsetLatencySec: 700, restlessPeriods: 10, awakHours: 0.5 })
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [s], derived: null })
    const direct = computeSleepScore(s, TZ, { hrvBaselineMs: null })!

    expect(audit.score).toBe(direct.score)
    const total = audit.contributors.reduce((sum, c) => sum + (c.contribution ?? 0), 0)
    expect(Math.abs(total - direct.score)).toBeLessThanOrEqual(1)
    expect(audit.inputs.contributionSum.value).toBeCloseTo(total, 2)
  })

  it('excludes the HRV contributor until enough prior nights carry a reading', () => {
    const target = night({ averageHrvMs: 55 })
    const priors = Array.from({ length: 3 }, (_, i) => night({
      id: `p${i}`, date: `2026-07-2${i}`,
      sleepStart: new Date(`2026-07-1${i}T13:00:00Z`),
      sleepEnd: new Date(`2026-07-1${i}T21:00:00Z`),
      averageHrvMs: 60,
    }))
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [target, ...priors], derived: null })

    const hrv = audit.contributors.find(c => c.key === 'hrv')!
    expect(hrv.subScore).toBeNull()
    expect(hrv.excludedReason).toBeTruthy()
    expect(audit.gaps.join(' ')).toContain('3 prior night(s)')
  })

  it('includes the HRV contributor once the baseline matures, and never uses the scored night in its own baseline', () => {
    const target = night({ averageHrvMs: 40 })
    const priors = Array.from({ length: 8 }, (_, i) => night({
      id: `p${i}`, date: `2026-07-${String(10 + i).padStart(2, '0')}`,
      sleepStart: new Date(`2026-07-${String(9 + i).padStart(2, '0')}T13:00:00Z`),
      sleepEnd: new Date(`2026-07-${String(9 + i).padStart(2, '0')}T21:00:00Z`),
      averageHrvMs: 80,
    }))
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [target, ...priors], derived: null })

    const hrv = audit.contributors.find(c => c.key === 'hrv')!
    expect(hrv.subScore).not.toBeNull()
    // Baseline is the 8 prior nights at 80 ms exactly — the 40 ms night must not drag it down.
    expect(audit.inputs.hrvBaselineMs.value).toBe(80)
    expect(hrv.input.value).toBeCloseTo(0.5, 3)
  })

  it('flags drift when the persisted score disagrees with the recompute', () => {
    const s = night({ efficiency: 92 })
    const derived = { day: '2026-07-24', sleepScore: 41, sleepContributors: null, source: 'ble' } as never
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [s], derived })
    expect(audit.storedMatchesRecompute).toBe(false)
    expect(audit.notes.join(' ')).toContain('differs')
  })

  it('reports no-data rather than throwing when the day has no session', () => {
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [], derived: null })
    expect(audit.score).toBeNull()
    expect(audit.source).toBe('no-data')
    expect(audit.gaps.join(' ')).toContain('No sleep session')
  })

  it('exposes every model weight it scores with', () => {
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [night()], derived: null })
    for (const c of audit.contributors) {
      expect(c.weight).toBe(SLEEP_WEIGHTS[c.key as keyof typeof SLEEP_WEIGHTS])
    }
  })
})

describe('buildActivityAudit', () => {
  const goals = getDailyGoals({ weightKg: 82, heightCm: 180, ageYears: 36, sex: 'male', activityLevel: null })

  const base = {
    date: '2026-07-24', goals, goalProfile: {},
    steps: 9000, activeCalories: 500, zoneMinutes: 30, moveHours: 10,
    sessions7d: 3, volume7dKg: 18000, typicalSessionVolumeKg: 6000,
    acwr: null as number | null, acwrExcludedReason: null as string | null, derived: null,
  }

  it('contributions rebuild the pre-taper score, within rounding', () => {
    const audit = buildActivityAudit(base)
    const direct = computeActivityScore({
      steps: base.steps, activeCalories: base.activeCalories, zoneMinutes: base.zoneMinutes,
      moveHours: base.moveHours, moveHoursGoal: 14, sessions7d: base.sessions7d,
      volume7dKg: base.volume7dKg, goals, acwr: null,
    })!
    const total = audit.contributors.reduce((s, c) => s + (c.contribution ?? 0), 0)
    expect(Math.abs(total - direct.preTaperScore)).toBeLessThanOrEqual(1)
    expect(audit.inputs.contributionSum.value).toBeCloseTo(total, 2)
  })

  it('names each missing daily-movement signal in the gaps', () => {
    const audit = buildActivityAudit({ ...base, steps: null, activeCalories: null, zoneMinutes: null, moveHours: null })
    const gaps = audit.gaps.join(' ')
    expect(gaps).toContain('step count')
    expect(gaps).toContain('active-calorie')
    expect(gaps).toContain('zone-minutes')
    expect(gaps).toContain('move-every-hour')
  })

  it('explains the over-exertion taper when ACWR bites', () => {
    const audit = buildActivityAudit({ ...base, acwr: 1.9 })
    expect(audit.notes.join(' ')).toContain('taper applied')
    expect(audit.inputs.preTaperScore.value).not.toBe(audit.score)
  })

  it('records why the taper was skipped', () => {
    const audit = buildActivityAudit({ ...base, acwr: null, acwrExcludedReason: 'program is younger than 28 days' })
    expect(audit.notes.join(' ')).toContain('younger than 28 days')
  })

  it('flags the whole strength lane as absent on an untrained week', () => {
    const audit = buildActivityAudit({ ...base, sessions7d: 0, volume7dKg: 0 })
    expect(audit.gaps.join(' ')).toContain('weight 45 of 100')
    expect(audit.contributors.find(c => c.key === 'strengthFreq')!.subScore).toBeNull()
  })
})

describe('buildReadinessAudit', () => {
  const common = {
    date: '2026-07-24', sleepScore: 82, activityScore: 70, 
    ouraDaily: null, derived: null,
  }

  // Readiness weights are absolute and its sub-scores are already integers, so this is exact
  // up to the model's single final rounding — no renormalisation slack.
  it('contributions sum to the composite score', () => {
    const audit = buildReadinessAudit({ ...common, summary: summary(), priorSummary: summary({ date: '2026-07-23' }) })
    const total = audit.contributors.reduce((s, c) => s + (c.contribution ?? 0), 0)
    expect(Math.round(total)).toBe(audit.inputs.compositeScore.value)
    expect(audit.inputs.contributionSum.value).toBeCloseTo(total, 2)
  })

  it('uses absolute weights that match the model table', () => {
    const audit = buildReadinessAudit({ ...common, summary: summary(), priorSummary: summary({ date: '2026-07-23' }) })
    for (const c of audit.contributors) {
      expect(c.weight).toBe(READINESS_WEIGHTS[c.key as keyof typeof READINESS_WEIGHTS])
    }
    expect(audit.contributors.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(1, 6)
  })

  it('marks the four baseline-relative contributors provisional while baselines are cold', () => {
    const cold = summary({ nHistory: 3 })
    const audit = buildReadinessAudit({ ...common, summary: cold, priorSummary: summary({ date: '2026-07-23', nHistory: 2 }) })
    // #3778: the centred three hold at their centre, 75; temperature at its neutral 50.
    for (const [key, neutral] of [['restingHeartRate', 75], ['hrvBalance', 75], ['temperature', 50], ['sleepBalance', 75]] as const) {
      const c = audit.contributors.find(x => x.key === key)!
      expect(c.provisional).toBe(true)
      expect(c.subScore).toBe(neutral)
    }
    expect(audit.gaps.join(' ')).toContain('3/14 nights')
  })

  it('subtracts the illness suppression from the displayed score and says so', () => {
    // A fever-shaped night: temp far above baseline, RHR up, HRV down.
    const bad = summary({ tempMeanC: 35.4, rhrLowBpm: 61, hrvAvgMs: 41, breathAvgRpm: 16.1 })
    const audit = buildReadinessAudit({ ...common, summary: bad, priorSummary: summary({ date: '2026-07-23' }) })

    const suppression = audit.inputs.illnessSuppression.value as number
    expect(suppression).toBeGreaterThan(0)
    expect(audit.score).toBe((audit.inputs.compositeScore.value as number) - suppression)
    expect(audit.notes.join(' ')).toContain('Illness radar')
  })

  it('reports no-data rather than fabricating a score without a daily summary', () => {
    const audit = buildReadinessAudit({ ...common, sleepScore: null, summary: null, priorSummary: null })
    expect(audit.score).toBeNull()
    expect(audit.contributors).toHaveLength(0)
    expect(audit.gaps.join(' ')).toContain('No oura_daily_summary row')
  })

  // #3077: after the switch to the Oura API the ring's row for the night is a partial leftover; the
  // audit explains the score the way the live model makes it, from Oura's per-device values.
  describe('on a v8 day after the switch (#3077)', () => {
    const DAY = '2026-10-19'
    const partial = summary({
      date: DAY, nHistory: 61, hrvAvgMs: null, rhrLowBpm: null, tempMeanC: null, tempDevC: null,
      breathAvgRpm: null, sleepDurationHours: null, recoveryIndexHours: null,
      hrvBaseline: null, rhrBaseline: null, tempBaseline: null, sleepBaseline: null, breathBaseline: null,
    })
    const priorNights = Array.from({ length: 20 }, (_, i) => {
      const d = `2026-09-${String(29 - i).padStart(2, '0')}`
      return { date: d, hrvMs: 50 + (i % 5), restingHeartRate: 54 + (i % 3), hrvSource: 'oura_cloud', restingHeartRateSource: 'oura_cloud' }
    })
    const generic = {
      bodyMetrics: [...priorNights, { date: DAY, hrvMs: 44, restingHeartRate: 58, hrvSource: 'oura_cloud', restingHeartRateSource: 'oura_cloud' }],
      nights: [], temperatureDeviations: [], recoveryContributors: ouraRecoveryContributors([{ date: DAY, readinessContributors: { recovery_index: 70 } }]),
    }

    it('reads resting HR and HRV from Oura, labelled by source, rather than a null ring row', () => {
      const audit = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic })
      const rhr = audit.contributors.find(c => c.key === 'restingHeartRate')!
      const hrv = audit.contributors.find(c => c.key === 'hrvBalance')!
      expect(rhr.input.value).toBe(58)
      expect(rhr.input.source).toContain('oura_cloud')
      expect(hrv.input.value).toBe(44)
      expect(rhr.provisional).toBe(false)
      expect(audit.score).not.toBeNull()
    })

    it('takes the recovery index from Oura\'s contributor where the ring has no hours', () => {
      const audit = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic })
      expect(audit.contributors.find(c => c.key === 'recoveryIndex')!.input.source).toContain('recovery_index = 70')
    })

    it('persists nothing for a day with no recovery input of its own, even with an earlier night to fall back on', () => {
      const audit = buildReadinessAudit({ ...common, date: '2026-07-24', summary: null, priorSummary: summary({ date: '2026-07-20' }) })
      expect(audit.persist).toBeNull()
      expect(audit.score).toBeNull()
      expect(audit.gaps.join(' ')).toContain('2026-07-20')
    })

    it('labels the persisted source by what fed the score', () => {
      const live = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic, switchDay: '2026-10-18' })
      expect(live.persist!.readinessSource).toBe('generic-derived')
    })

    it('does not call a row matching when the stored flag excuses a drift the recompute does not', () => {
      // Stored 59 under "elevated" would be a 10-point suppression of 69; the recompute's own flag is not elevated.
      const calm = { ...generic, bodyMetrics: [...priorNights, { date: DAY, hrvMs: 52, restingHeartRate: 55, hrvSource: 'oura_cloud', restingHeartRateSource: 'oura_cloud' }] }
      const live = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic: calm })
      const composite = live.inputs.compositeScore.value as number
      const derived = { day: DAY, readinessScore: composite - 10, readinessContributors: live.persist!.contributors, illnessFlag: 'elevated', modelVersions: { readiness: 'v8' } } as unknown as OuraDailyDerivedRow
      const again = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic: calm, derived })
      expect(again.inputs.illnessSuppression.value).toBe(0)
      expect(again.storedMatchesRecompute).toBe(false)
    })

    it('still reads a stored v8 row as this composite', () => {
      const live = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic })
      const derived = { day: DAY, readinessScore: live.persist!.score, readinessContributors: live.persist!.contributors, illnessFlag: live.persist!.illnessFlag, modelVersions: { readiness: 'v8' } } as unknown as OuraDailyDerivedRow
      const again = buildReadinessAudit({ ...common, date: DAY, summary: partial, priorSummary: summary({ date: '2026-10-18' }), generic, derived })
      expect(again.storedMatchesRecompute).toBe(true)
      expect(again.notes.join(' ')).not.toContain('NOT reproducible')
    })
  })

  // #2224. The audit reports the model the app runs, and that model no longer has a check-in term.
  it('carries no check-in contributor and names no check-in gap', () => {
    const audit = buildReadinessAudit({ ...common, summary: summary(), priorSummary: summary({ date: '2026-07-23' }) })
    expect(audit.contributors.map(c => c.key)).not.toContain('checkin')
    expect(audit.gaps.join(' ')).not.toMatch(/check-in/i)
  })

  // Q-501 — the panel used to pair a STORED score with TODAY's raw inputs and call them "the inputs
  // that produced it". They are only the same thing if the summary underneath was never rewritten,
  // and it often was. With each contributor carrying its own input, the audit can say which of the
  // two moved instead of leaving the reader to guess.
  describe('a stored score that disagrees with the recompute (Q-501)', () => {
    const withPrior = { ...common, summary: summary(), priorSummary: summary({ date: '2026-07-23' }) }
    const storedContributors = (over: Record<string, unknown> = {}) => {
      const live = buildReadinessAudit(withPrior).persist!.contributors as Record<string, unknown>
      return { ...live, ...over }
    }

    it('calls it an INPUT change when the stored score re-derives from its own stored inputs', () => {
      // The row is self-consistent — written from an earlier summary whose HRV was lower — so the
      // model is not what moved: the summary was re-rolled after the derived row was written and
      // nothing recomputed it in step.
      const earlier = buildReadinessAudit({ ...common, summary: summary({ hrvAvgMs: 38 }), priorSummary: summary({ date: '2026-07-23' }) }).persist!
      const derived = {
        day: '2026-07-24', readinessScore: earlier.score, readinessSource: 'ble-derived',
        readinessContributors: earlier.contributors,
      } as never
      const audit = buildReadinessAudit({ ...withPrior, derived })
      expect(audit.storedMatchesRecompute).toBe(false)
      expect(audit.notes.join(' ')).toContain('INPUT change')
      expect(audit.stored.rederived!.drifted).toEqual([])
    })

    // #2224. A row scored before the check-in left the model: every term it stores still reproduces,
    // and the total it stores does not, because it was weighted with the check-in's 0.10 in the sum.
    // That is a change of WEIGHTS, and calling it an input change would send the reader looking at
    // the summary for a cause that is not there.
    it('calls it a WEIGHTS change when every term reproduces and the total does not', () => {
      const live = buildReadinessAudit(withPrior).persist!.contributors as Record<string, { score: number }>
      const oldWeights: Record<string, number> = {
        restingHeartRate: 0.15, previousNight: 0.16, hrvBalance: 0.15, temperature: 0.10,
        sleepBalance: 0.10, recoveryIndex: 0.09, activityBalance: 0.06,
      }
      // 40, not the 88 it was: under #3778's curve an 88 happened to land the old total exactly on the
      // new one, which would make the weights change invisible in this one case.
      const checkin = { score: 40, provisional: false, input: 40, gap: null }
      // The row also carries `prevDayActivity`, which left the model in #3358 (v15).
      const prevDayActivity = { score: 61, provisional: false, input: 61, gap: null }
      const oldScore = Math.round(
        Object.entries(oldWeights).reduce((sum, [k, w]) => sum + live[k].score * w, 0)
          + prevDayActivity.score * 0.09 + checkin.score * 0.10)
      const derived = {
        day: '2026-07-24', readinessScore: oldScore, readinessSource: 'ble-derived',
        modelVersions: { readiness: 'v4:tail20:2026-09-23' },
        readinessContributors: storedContributors({ checkin, prevDayActivity }),
      } as never
      const audit = buildReadinessAudit({ ...withPrior, derived })
      expect(audit.stored.rederived!.score).not.toBe(oldScore)
      expect(audit.notes.join(' ')).toContain('WEIGHTS moved')
      expect(audit.notes.join(' ')).toContain('v4:tail20:2026-09-23')
      expect(audit.notes.join(' ')).not.toContain('INPUT change')
      expect(audit.notes.join(' ')).not.toContain('IS reproducible')
    })

    it('calls it a MODEL change when a stored contributor does not follow from its own input', () => {
      const live = buildReadinessAudit(withPrior).persist!.contributors as Record<string, { score: number }>
      const derived = {
        day: '2026-07-24', readinessScore: 41, readinessSource: 'ble-derived',
        readinessContributors: storedContributors({
          recoveryIndex: { ...live.recoveryIndex, score: 4 },   // the shape Q-501 measured
        }),
      } as never
      const audit = buildReadinessAudit({ ...withPrior, derived })
      expect(audit.notes.join(' ')).toContain('MODEL moved')
      expect(audit.stored.rederived!.drifted.map(d => d.key)).toEqual(['recoveryIndex'])
      // The two verdicts are mutually exclusive. Emitting both would leave the reader exactly where
      // Q-501 found them — with a disagreement and no way to attribute it.
      expect(audit.notes.join(' ')).not.toContain('INPUT change')
    })

    // Every row written before this shipped. Saying nothing would read as "checked and fine".
    it('says so when the stored row predates the inputs being persisted', () => {
      const derived = {
        day: '2026-07-24', readinessScore: 41, readinessSource: 'ble-derived',
        readinessContributors: { recoveryIndex: { score: 24, provisional: true } },
      } as never
      const audit = buildReadinessAudit({ ...withPrior, derived })
      expect(audit.notes.join(' ')).toContain('carry no inputs')
      expect(audit.stored.rederived!.uncheckable).toEqual(['recoveryIndex'])
    })

    it('stays quiet when the stored score matches the recompute', () => {
      const derived = {
        day: '2026-07-24', readinessScore: buildReadinessAudit(withPrior).persist!.score,
        readinessSource: 'ble-derived', readinessContributors: storedContributors(),
      } as never
      const audit = buildReadinessAudit({ ...withPrior, derived })
      expect(audit.storedMatchesRecompute).toBe(true)
      expect(audit.notes.join(' ')).not.toContain('INPUT change')
      expect(audit.notes.join(' ')).not.toContain('MODEL moved')
    })

    it('reports no verdict at all when nothing is stored', () => {
      expect(buildReadinessAudit(withPrior).stored.rederived).toBeNull()
    })
  })
})

describe('buildHeartRateAudit', () => {
  const rows = [
    { timestamp: new Date('2026-07-24T00:00:00Z'), bpm: 52, source: 'ring' },
    { timestamp: new Date('2026-07-24T06:00:00Z'), bpm: 88, source: 'ring' },
    { timestamp: new Date('2026-07-24T14:00:00Z'), bpm: 140, source: 'strap' },
  ]

  it('summarises the intraday series and its coverage', () => {
    const audit = buildHeartRateAudit({
      date: '2026-07-24', hrRows: rows, recentRhr: 56, baselineRhr: 53,
      recentHrv: 58, baselineHrv: 62, ageYears: 36,
      rhrSampleDays: 20, hrvSampleDays: 20, lowWearDaysExcluded: 2,
    })
    expect(audit.inputs.hrMinToday.value).toBe(52)
    expect(audit.inputs.hrMaxToday.value).toBe(140)
    expect(audit.inputs.intradaySampleCount.value).toBe(3)
    expect(audit.inputs.restingHrDelta.value).toBe(3)
    expect(audit.inputs.hrvDelta.value).toBe(-4)
    expect(audit.notes.join(' ')).toContain('low-wear day')
  })

  it('carries no score — it is a measurement, not a weighted model', () => {
    const audit = buildHeartRateAudit({
      date: '2026-07-24', hrRows: [], recentRhr: null, baselineRhr: null,
      recentHrv: null, baselineHrv: null, ageYears: null,
      rhrSampleDays: 0, hrvSampleDays: 0, lowWearDaysExcluded: 0,
    })
    expect(audit.score).toBeNull()
    expect(audit.contributors).toHaveLength(0)
    expect(audit.gaps.join(' ')).toContain('No intraday HR samples')
  })
})

describe('model specs are exported whole', () => {
  it('the activity model lists every weight the score uses', () => {
    const goals = getDailyGoals({ weightKg: 82, heightCm: 180, ageYears: 36, sex: 'male', activityLevel: null })
    const result = computeActivityScore({
      steps: 9000, activeCalories: 500, zoneMinutes: 30, moveHours: 10, moveHoursGoal: 14,
      sessions7d: 3, volume7dKg: 18000, goals, acwr: null,
    })!
    for (const key of Object.keys(result.components)) {
      expect(ACTIVITY_MODEL.weights).toHaveProperty(key)
    }
  })
})

// #5225: the HRV and heart-rate normals are medians over a trailing window, and the audit says so.
describe('buildSleepAudit wording', () => {
  it('calls the HRV and heart-rate normals medians', () => {
    const priors = Array.from({ length: 8 }, (_, i) => night({
      id: `p${i}`, date: `2026-07-${String(10 + i).padStart(2, '0')}`,
      sleepStart: new Date(`2026-07-${String(9 + i).padStart(2, '0')}T13:00:00Z`),
      sleepEnd: new Date(`2026-07-${String(9 + i).padStart(2, '0')}T21:00:00Z`),
      averageHrvMs: 80, avgHeartRate: 55,
    }))
    const audit = buildSleepAudit({ date: '2026-07-24', tz: TZ, sleepSessions: [night({ averageHrvMs: 40, avgHeartRate: 60 }), ...priors], derived: null })
    const said = [
      audit.inputs.hrvBaselineMs.source,
      ...audit.contributors.filter(c => c.key === 'hrv' || c.key === 'hr').map(c => c.input.source),
    ]
    expect(said).toHaveLength(3)
    for (const text of said) {
      expect(text).toContain('median')
      expect(text).not.toContain('mean')
    }
  })
})

describe('buildSleepAudit night counts (#5246)', () => {
  /** `count` consecutive prior nights ending before the audited one, newest last. */
  const priorNights = (count: number, overrides: (i: number) => Partial<SleepSession> = () => ({})) =>
    Array.from({ length: count }, (_, i) => {
      const end = Date.parse('2026-07-23T21:00:00Z') - (count - i) * 86_400_000
      return night({
        id: `p${i}`, date: formatInTimeZone(end, TZ, 'yyyy-MM-dd'),
        sleepStart: new Date(end - 8 * 3_600_000), sleepEnd: new Date(end),
        averageHrvMs: 80, avgHeartRate: 55, awakHours: 0.5, ...overrides(i),
      })
    })
  const audit = (priors: SleepSession[], tonight: Partial<SleepSession> = {}) => buildSleepAudit({
    date: '2026-07-24', tz: TZ, derived: null,
    sleepSessions: [night({ averageHrvMs: 40, avgHeartRate: 60, awakHours: 0.5, ...tonight }), ...priors],
  })
  const note = (a: ReturnType<typeof buildSleepAudit>, key: string) => a.contributors.find(c => c.key === key)!.input.note

  it('counts only the newest nights in the HRV and heart-rate normals', () => {
    const window = SLEEP_AUTONOMIC_BASELINE_WINDOW_NIGHTS
    const a = audit(priorNights(window + 12))
    expect(a.inputs.hrvBaselineMs.source).toContain(`${window} prior nights`)
    expect(note(a, 'hrv')).toContain(`from ${window} prior nights`)
    expect(note(a, 'hr')).toContain(`from ${window} prior nights`)
  })

  it('counts only the measuring device\'s nights in the awake-share normal', () => {
    const a = audit(
      priorNights(20, i => ({ durationSource: i < 11 ? 'oura_ble' : 'oura_cloud' })),
      { durationSource: 'oura_cloud' },
    )
    expect(a.inputs.awakeFractionBaselineMean.source).toBe('trailing mean of 9 prior nights')
  })

  it('counts only nights that carry a heart rate', () => {
    const a = audit(priorNights(20, i => ({ avgHeartRate: i < 6 ? null : 55 })))
    expect(note(a, 'hr')).toContain('from 14 prior nights')
  })
})
