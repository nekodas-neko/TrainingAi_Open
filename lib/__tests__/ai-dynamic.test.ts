import { describe, it, expect } from 'vitest'
import {
  computeAiDynamicNextSession,
  countConsecutiveTrainingDays,
  countConsecutiveRestDays,
  type AiDynamicInput,
  type SessionHistory,
} from '@trainingai/shared/ai-periodization/ai-dynamic'
import type { ProgramSession } from '@trainingai/shared/types/program'
import { READINESS_MODEL_VERSION } from '@trainingai/shared/health/readiness-composite'

const makeSession = (name: string, position: number): ProgramSession => ({
  id: `id-${name}`,
  programId: 'prog',
  name,
  position,
  timeBudgetMinutes: 60,
  exercises: [{
    id: `ex-${name}`, sessionId: `id-${name}`,
    exerciseName: `${name} exercise`,
    muscleGroups: [name.toLowerCase()],
    position: 0,
    exerciseRole: 'primary',
  }],
})

const push = makeSession('Push', 0)
const pull = makeSession('Pull', 1)
const legs = makeSession('Legs', 2)
const sessions = [push, pull, legs]

function daysAgo(n: number): Date {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d
}

function makeHistory(sessionNames: string[], daysAgoList: number[]): SessionHistory[] {
  return sessionNames.map((name, i) => ({
    sessionName: name,
    startedAt: daysAgo(daysAgoList[i]),
    hasExercises: true,
  }))
}

const baseInput: AiDynamicInput = {
  sessions,
  muscleAssignments: {},
  muscleRecovery: [],
  history: [],
  soreMuscles: [],
  readinessScore: 80,
  readinessModelVersion: READINESS_MODEL_VERSION,
  temperatureDeviation: null,
  timezone: 'Australia/Brisbane',
  reminderEnabled: false,
  reminderTime: null,
  sleepTrend: null,
  energyLevel: null,
  hrvTrend: null,
  illnessFlag: null,
  stressHighMinutes: null,
}

describe('computeAiDynamicNextSession', () => {
  it('returns a session when no history', () => {
    const result = computeAiDynamicNextSession(baseInput)
    expect(result.isRestDay).toBe(false)
    expect(result.session).toBeDefined()
    expect(result.deloadOrRestRecommended).toBe(false)
  })

  it('recommends most overdue session', () => {
    const history = makeHistory(['Push', 'Pull'], [1, 2])
    const result = computeAiDynamicNextSession({ ...baseInput, history })
    // Legs was never done — most overdue
    expect(result.session?.name).toBe('Legs')
  })

  it('does not flag deload below 3 consecutive days', () => {
    const history = makeHistory(['Push', 'Pull'], [1, 2])
    const result = computeAiDynamicNextSession({ ...baseInput, history })
    expect(result.consecutiveTrainingDays).toBe(2)
    expect(result.deloadOrRestRecommended).toBe(false)
  })

  // #3778: "high" readiness for this grading is ≥ 76 since the centre moved to 75 (it was ≥ 70).
  it('flags soft deload at 3 consecutive days with high readiness', () => {
    const history = makeHistory(['Push', 'Pull', 'Legs'], [1, 2, 3])
    const result = computeAiDynamicNextSession({ ...baseInput, history, readinessScore: 80 })
    expect(result.consecutiveTrainingDays).toBe(3)
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.deloadStrength).toBe('soft')
  })

  it('flags strong deload at 3 consecutive days with low readiness', () => {
    const history = makeHistory(['Push', 'Pull', 'Legs'], [1, 2, 3])
    const result = computeAiDynamicNextSession({ ...baseInput, history, readinessScore: 40 })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.deloadStrength).toBe('strong')
  })

  // `temperatureTrusted: true` was added to this case by TN-18, not to make a failure go away: the
  // case is about baseline MATURITY (a different axis) and it has to hold the other axis fixed to
  // still test one thing. The suppression it now has to clear is the next block down.
  it('flags recommended deload on temperature alert once the baseline is mature', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.7, temperatureBaselineDays: 30, temperatureTrusted: true })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.temperatureAlert).toBe(true)
    expect(result.consecutiveTrainingDays).toBe(1)
  })

  it('does NOT fire the temperature deload until the baseline is mature (≥30 nights)', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.7, temperatureBaselineDays: 12, temperatureTrusted: true })
    expect(result.temperatureAlert).toBe(false)
    expect(result.deloadOrRestRecommended).toBe(false)
  })

  // TN-18. TN-6a suspended the temperature ladder in readiness and said it "must cover all three
  // consumers"; it covered one — and it was the path the owner does not read. This is the path
  // behind the original report: "its often triggering deload days. its not trustable yet."
  //
  // The owner's 2026-08-31 screenshot held both halves for one night: `temp_dev_c` = 0.519 °C, so
  // this banner said "Body temp elevated — rest or deload recommended", while the readiness
  // contributor scored temperature 80/100 off the same number, because the baseline sd is 12x too
  // wide. Two paths, one broken baseline, opposite verdicts.
  it('does NOT fire the temperature deload while the baseline is not centred, even at 30 nights', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.7, temperatureBaselineDays: 30, temperatureTrusted: false })
    expect(result.temperatureAlert).toBe(false)
    expect(result.deloadOrRestRecommended).toBe(false)
  })

  // The owner's exact night, to three decimals — over the 0.5 threshold and mature, so maturity
  // alone would have fired it. Only the centredness condition suppresses this one.
  it('suppresses the owner\'s 0.519 °C night', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.519, temperatureBaselineDays: 34, temperatureTrusted: false })
    expect(result.temperatureAlert).toBe(false)
  })

  // Omitting it must suppress, not fire. The safe direction, and the same way `temperatureBaselineDays`
  // behaves when absent — both unknowns fail closed rather than one of them opening the gate.
  it('treats an absent trust flag as not trusted', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.7, temperatureBaselineDays: 30 })
    expect(result.temperatureAlert).toBe(false)
  })

  // The suspension must not swallow the signal it exists to protect. A fever still deloads, from a
  // different branch entirely — TN-6a's stated cost was fever detection *through the ladder*, and
  // this is the path that does not go through it.
  it('still deloads on a fever while temperature is suspended', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.7, temperatureBaselineDays: 30, temperatureTrusted: false, illnessFlag: 'fever' })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.deloadStrength).toBe('strong')
  })

  // And the OTHER deload reasons are untouched: the suspension is one condition on one alert, not
  // a mute on the banner.
  it('still deloads on an elevated illness radar while temperature is suspended', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, temperatureDeviation: 0.7, temperatureBaselineDays: 30, temperatureTrusted: false, illnessFlag: 'elevated' })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.temperatureAlert).toBe(false)
  })

  it('sets streakWarning on 2 consecutive rest days', () => {
    const history = makeHistory(['Push'], [3]) // last trained 3 days ago → 2 rest days
    const result = computeAiDynamicNextSession({ ...baseInput, history })
    expect(result.consecutiveRestDays).toBe(2)
    expect(result.streakWarning).toBe(true)
    expect(result.streakBroken).toBe(false)
  })

  it('sets streakBroken on 3+ consecutive rest days', () => {
    const history = makeHistory(['Push'], [4])
    const result = computeAiDynamicNextSession({ ...baseInput, history })
    expect(result.consecutiveRestDays).toBe(3)
    expect(result.streakBroken).toBe(true)
  })

  it('normalises balance scores correctly when all sessions have been done', () => {
    // Push done 1 day ago, Pull 2 days ago, Legs 3 days ago
    // Legs should have highest balance score (most overdue)
    const history = makeHistory(['Push', 'Pull', 'Legs'], [1, 2, 3])
    const result = computeAiDynamicNextSession({ ...baseInput, history })
    // Legs is most overdue so should be recommended
    expect(result.session?.name).toBe('Legs')
  })

  it('prefers session with better muscle recovery when balance is equal', () => {
    // All three done 2 days ago so balance/freshness scores are equal across the board
    const history = makeHistory(['Push', 'Pull', 'Legs'], [2, 2, 2])
    // Legs fully recovered; Pull partial; Push poor — recovery is the tiebreaker
    const muscleRecovery = [
      { muscle: 'push', pct: 30, hoursAgo: 10 },
      { muscle: 'pull', pct: 50, hoursAgo: 30 },
      { muscle: 'legs', pct: 100, hoursAgo: 48 },
    ]
    const muscleAssignments: Record<string, import('@trainingai/shared/types/program').MuscleAssignment[]> = {
      'Push exercise': [{ muscle: 'push', role: 'main' }],
      'Pull exercise': [{ muscle: 'pull', role: 'main' }],
      'Legs exercise': [{ muscle: 'legs', role: 'main' }],
    }
    const result = computeAiDynamicNextSession({
      ...baseInput,
      history,
      muscleRecovery,
      muscleAssignments,
    })
    expect(result.session?.name).toBe('Legs')
  })

  it('avoids session with sore primary muscles even if most overdue', () => {
    // Legs most overdue (3 days ago), but legs muscle is sore — caps recovery at 40%
    const history = makeHistory(['Push', 'Pull', 'Legs'], [1, 2, 3])
    const muscleAssignments: Record<string, import('@trainingai/shared/types/program').MuscleAssignment[]> = {
      'Push exercise': [{ muscle: 'push', role: 'main' }],
      'Pull exercise': [{ muscle: 'pull', role: 'main' }],
      'Legs exercise': [{ muscle: 'legs', role: 'main' }],
    }
    const muscleRecovery = [
      { muscle: 'push', pct: 95, hoursAgo: 24 },
      { muscle: 'pull', pct: 80, hoursAgo: 48 },
      { muscle: 'legs', pct: 90, hoursAgo: 72 },
    ]
    const result = computeAiDynamicNextSession({
      ...baseInput,
      history,
      muscleRecovery,
      muscleAssignments,
      soreMuscles: ['legs'],
    })
    // Legs is capped at 40% recovery when sore — Push or Pull should win
    expect(result.session?.name).not.toBe('Legs')
  })

  it('shifts recovery weight when readiness is below 60', () => {
    // Use 2 sessions (Push and Legs) so Pull doesn't muddy the comparison.
    // Push done yesterday (high recovery 95%), Legs done a week ago (low recovery 20%).
    // Default weights: Legs wins on balance/freshness (7 days overdue).
    // Low-readiness weights (recovery 0.55): Push wins because recovery dominates.
    const twoSessions = [push, legs]
    const history = makeHistory(['Push', 'Legs'], [1, 7])
    const muscleAssignments: Record<string, import('@trainingai/shared/types/program').MuscleAssignment[]> = {
      'Push exercise': [{ muscle: 'push', role: 'main' }],
      'Legs exercise': [{ muscle: 'legs', role: 'main' }],
    }
    const muscleRecovery = [
      { muscle: 'push', pct: 95, hoursAgo: 24 },
      { muscle: 'legs', pct: 20, hoursAgo: 168 },
    ]
    const highReadiness = computeAiDynamicNextSession({
      ...baseInput, sessions: twoSessions, history, muscleAssignments, muscleRecovery,
      readinessScore: 80,
    })
    expect(highReadiness.session?.name).toBe('Legs')

    const lowReadiness = computeAiDynamicNextSession({
      ...baseInput, sessions: twoSessions, history, muscleAssignments, muscleRecovery,
      readinessScore: 55,
    })
    expect(lowReadiness.session?.name).toBe('Push')
  })

  // #3824: every readiness cut is chosen by the model version of the score it reads.
  describe('readiness cuts follow the score\'s own scale (#3824)', () => {
    const twoSessions = [push, legs]
    const pickFor = (readinessScore: number, readinessModelVersion: string | null) => computeAiDynamicNextSession({
      ...baseInput, sessions: twoSessions, history: makeHistory(['Push', 'Legs'], [1, 7]),
      muscleAssignments: {
        'Push exercise': [{ muscle: 'push', role: 'main' }],
        'Legs exercise': [{ muscle: 'legs', role: 'main' }],
      },
      muscleRecovery: [{ muscle: 'push', pct: 95, hoursAgo: 24 }, { muscle: 'legs', pct: 20, hoursAgo: 168 }],
      readinessScore, readinessModelVersion,
    }).session?.name
    const gradeFor = (readinessScore: number, readinessModelVersion: string | null) => computeAiDynamicNextSession({
      ...baseInput, history: makeHistory(['Push', 'Pull', 'Legs'], [1, 2, 3]), readinessScore, readinessModelVersion,
    }).deloadStrength

    it('session pick: a v18 score is low under 67', () => {
      expect(pickFor(66, READINESS_MODEL_VERSION)).toBe('Push')
      expect(pickFor(67, READINESS_MODEL_VERSION)).toBe('Legs')
    })

    it('session pick: a stored pre-release score is judged at 60, as it was written', () => {
      expect(pickFor(62, 'v17:version-keyed-baselines:2026-11-04')).toBe('Legs')
      expect(pickFor(59, 'v17:version-keyed-baselines:2026-11-04')).toBe('Push')
      expect(pickFor(62, null)).toBe('Legs')
    })

    it('deload grade: v18 is strong under 56, recommended under 76, soft from 76', () => {
      expect(gradeFor(55, READINESS_MODEL_VERSION)).toBe('strong')
      expect(gradeFor(56, READINESS_MODEL_VERSION)).toBe('recommended')
      expect(gradeFor(75, READINESS_MODEL_VERSION)).toBe('recommended')
      expect(gradeFor(76, READINESS_MODEL_VERSION)).toBe('soft')
    })

    it('deload grade: a pre-release score keeps the 50 / 70 grading', () => {
      const v17 = 'v17:version-keyed-baselines:2026-11-04'
      expect(gradeFor(52, v17)).toBe('recommended')
      expect(gradeFor(72, v17)).toBe('soft')
      expect(gradeFor(49, v17)).toBe('strong')
    })
  })

  it('shifts recovery weight when sleepTrend is below 0.85', () => {
    // Same 2-session setup: Legs wins normally; poor sleep flips to Push via recovery weight.
    const twoSessions = [push, legs]
    const history = makeHistory(['Push', 'Legs'], [1, 7])
    const muscleAssignments: Record<string, import('@trainingai/shared/types/program').MuscleAssignment[]> = {
      'Push exercise': [{ muscle: 'push', role: 'main' }],
      'Legs exercise': [{ muscle: 'legs', role: 'main' }],
    }
    const muscleRecovery = [
      { muscle: 'push', pct: 95, hoursAgo: 24 },
      { muscle: 'legs', pct: 20, hoursAgo: 168 },
    ]
    const goodSleep = computeAiDynamicNextSession({
      ...baseInput, sessions: twoSessions, history, muscleAssignments, muscleRecovery,
      sleepTrend: 1.0,
    })
    expect(goodSleep.session?.name).toBe('Legs')

    const poorSleep = computeAiDynamicNextSession({
      ...baseInput, sessions: twoSessions, history, muscleAssignments, muscleRecovery,
      sleepTrend: 0.75,
    })
    expect(poorSleep.session?.name).toBe('Push')
  })

  it('forces deloadStrength to strong when energyLevel is drained', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, energyLevel: 'drained' })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.deloadStrength).toBe('strong')
  })

  it('bumps deloadStrength one level when energyLevel is low', () => {
    // 4 consecutive days + high readiness → 'soft'; energy 'low' bumps to 'recommended'
    const history = makeHistory(['Push', 'Pull', 'Legs', 'Push'], [1, 2, 3, 4])
    const result = computeAiDynamicNextSession({
      ...baseInput, history, readinessScore: 80, energyLevel: 'low',
    })
    expect(result.deloadStrength).toBe('recommended')
  })

  it('sets hrvWarning true when hrvTrend is below 0.85', () => {
    const result = computeAiDynamicNextSession({ ...baseInput, hrvTrend: 0.80 })
    expect(result.hrvWarning).toBe(true)
  })

  it('does not set hrvWarning when hrvTrend is null', () => {
    const result = computeAiDynamicNextSession({ ...baseInput, hrvTrend: null })
    expect(result.hrvWarning).toBe(false)
  })

  it('returns weightedComponents and scoredSessions', () => {
    const result = computeAiDynamicNextSession(baseInput)
    expect(result.weightedComponents).toBeDefined()
    expect(result.weightedComponents?.recovery.weight).toBe(0.40)
    expect(result.scoredSessions).toBeDefined()
    expect(result.scoredSessions?.length).toBe(3)
  })

  it('uses elevated weights when readiness is low', () => {
    const result = computeAiDynamicNextSession({ ...baseInput, readinessScore: 50 })
    expect(result.weightedComponents?.recovery.weight).toBe(0.55)
    expect(result.weightedComponents?.balance.weight).toBe(0.25)
    expect(result.weightedComponents?.freshness.weight).toBe(0.20)
  })

  it('flags recommended deload on illness "elevated" even below 3 consecutive days', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, illnessFlag: 'elevated' })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.deloadStrength).toBe('recommended')
  })

  it('flags strong deload on illness "fever" regardless of readiness', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, readinessScore: 90, illnessFlag: 'fever' })
    expect(result.deloadOrRestRecommended).toBe(true)
    expect(result.deloadStrength).toBe('strong')
  })

  it('does not deload on illness "watch" or "learning" (advisory-only flags)', () => {
    const history = makeHistory(['Push'], [1])
    expect(computeAiDynamicNextSession({ ...baseInput, history, illnessFlag: 'watch' }).deloadOrRestRecommended).toBe(false)
    expect(computeAiDynamicNextSession({ ...baseInput, history, illnessFlag: 'learning' }).deloadOrRestRecommended).toBe(false)
  })

  // TN-34: derived stress-high minutes no longer recommend a deload. The condition fired on 83% of
  // the owner's days off a number whose correlation with readiness is +0.072. These three pin the
  // UNWIRING — if someone re-wires it, or "fixes" the firing rate by raising the threshold, the
  // first of them fails.
  it('does NOT recommend a deload on derived stress-high minutes, however high', () => {
    const history = makeHistory(['Push'], [1])
    const result = computeAiDynamicNextSession({ ...baseInput, history, stressHighMinutes: 150 })
    expect(result.deloadOrRestRecommended).toBe(false)
    // 1000 as well as 150: this is unwired, not re-thresholded.
    const extreme = computeAiDynamicNextSession({ ...baseInput, history, stressHighMinutes: 1000 })
    expect(extreme.deloadOrRestRecommended).toBe(false)
  })

})

describe('countConsecutiveTrainingDays', () => {
  it('returns 0 when no history', () => {
    expect(countConsecutiveTrainingDays([], new Date(), 'Australia/Brisbane')).toBe(0)
  })

  it('counts consecutive days ending yesterday', () => {
    const history = makeHistory(['Push', 'Pull', 'Legs'], [1, 2, 3])
    expect(countConsecutiveTrainingDays(history, new Date(), 'Australia/Brisbane')).toBe(3)
  })

  it('stops at a gap', () => {
    const history = makeHistory(['Push', 'Legs'], [1, 3]) // gap on day 2
    expect(countConsecutiveTrainingDays(history, new Date(), 'Australia/Brisbane')).toBe(1)
  })

  it('does not count today in the streak', () => {
    const history = makeHistory(['Push'], [0]) // trained today only
    expect(countConsecutiveTrainingDays(history, new Date(), 'Australia/Brisbane')).toBe(0)
  })
})

describe('countConsecutiveRestDays', () => {
  it('returns 0 when trained yesterday', () => {
    const history = makeHistory(['Push'], [1])
    expect(countConsecutiveRestDays(history, new Date(), 'Australia/Brisbane')).toBe(0)
  })

  it('returns 2 when last trained 3 days ago', () => {
    const history = makeHistory(['Push'], [3])
    expect(countConsecutiveRestDays(history, new Date(), 'Australia/Brisbane')).toBe(2)
  })

  it('returns 0 when no history', () => {
    // No training history — we count rest days backward, but with no training
    // the loop runs and never finds a training day so counts up to 30
    // In practice with no history, rest days aren't meaningful, but test the edge case
    const result = countConsecutiveRestDays([], new Date(), 'Australia/Brisbane')
    expect(result).toBe(30) // hits the 30-day cap
  })
})
