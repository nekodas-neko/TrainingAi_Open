// #5090 (owner, 23 Dec): missed reps and hard sets from before a break of 14 days or more no longer
// count towards suggesting a deload. Phase moves keep reading what they read.
// #5292 (owner, 28 Dec): a lift's own figures, which set its load, follow the same rule.
// #5136 (owner, 28 Dec): the plan prompt follows the same rule.
import { describe, it, expect } from 'vitest'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '../../date-utils'
import { lastDayBeforeBreak } from '../training-break'

const { aggregateSignals } = await import('../signals')
const { emergencyDeloadTrigger } = await import('../emergency-deload')
const { buildUserPrompt } = await import('../prompt')

const TZ = 'Australia/Brisbane'
const SESSION = 'ps-5090'
const noon = (daysAgo: number) =>
  new Date(dateStrMidnightInTz(shiftDateStr(todayInTz(TZ), -daysAgo), TZ).getTime() + 12 * 3_600_000)
const workout = (daysAgo: number, finished = true) => ({
  id: `ws-${daysAgo}`, startedAt: noon(daysAgo), completedAt: finished ? noon(daysAgo) : null, sessionName: 'Legs',
})

/** `ofType` and `others` are days ago; every `ofType` workout missed reps and felt far too hard. */
function repoWith(ofType: number[], others: number[] = [], opts: { unfinished?: number[]; open?: number[]; unread?: boolean } = {}) {
  const open = opts.open ?? []
  const sessions = [...ofType, ...open].sort((a, b) => a - b).map(d => workout(d, !open.includes(d)))
  const all = [...sessions, ...others.map(d => workout(d)), ...(opts.unfinished ?? []).map(d => workout(d, false))]
  const target: Record<string, unknown> = {
    getActiveProgramWithStructureStamp: async (u: string, id: string) => ({
      program: await (target.getActiveProgram as () => unknown)(), structure: undefined, u, id,
    }),
    getActiveProgram: async () => ({
      id: 'p-1', trainingGoal: 'strength', autoApplyPrescriptions: false, createdAt: noon(400),
      sessions: [{ id: SESSION, name: 'Legs', exercises: [{ id: 'ex-1', exerciseName: 'Squat', muscleGroups: ['quads'] }], timeBudgetMinutes: 60 }],
    }),
    getSessionPeriodization: async () => ({
      phase: 'intensification', sessionsInPhase: 1, baseline1rm: {}, lastSessionRanPrescription: true,
      prescription: null, prescriptionStatus: 'consumed',
    }),
    getRecentSessionsOfType: async () => sessions,
    getBudgetWorkoutsFrom: async (_u: string, from: Date) => {
      if (opts.unread) throw new Error('unreadable')
      return all.filter(w => w.startedAt >= from)
    },
    getSetLogsForSessions: async (ids: string[]) => ids.flatMap(id => [1, 2, 3].map(setNumber => ({
      workoutSessionId: id, exerciseName: 'Squat', setNumber, rpe: 10, rpeSource: 'reported',
      reps: 3, intensityPct: 60, setTimeSec: null, plannedReps: 5,
    }))),
    getTimingAuditData: async () => ({ sets: [], exercises: [], sessions: [] }),
  }
  return new Proxy(target, {
    get(t, prop: string) {
      if (prop in t) return t[prop]
      if (/^get(Exercise|Weekly)/.test(prop)) return async () => ({})
      if (/^get(MoodLog|DayCheckin|OuraCloudSwitchDay)$/.test(prop)) return async () => null
      if (/^list(PersonalRecords|Recent1rm)$/.test(prop)) return async () => new Map()
      return async () => []
    },
  }) as never
}

/** A made-up history with a gap: each recent workout has its own effort and reps, some before it. */
function repoWithSets(seed: number) {
  let state = seed
  const next = (n: number) => (state = (state * 48271) % 2147483647) % n
  const after = next(3) // recent workouts since the break
  const days: number[] = []
  let day = after ? 1 + next(5) : 14 + next(20)
  for (let i = 0; i < 3; i++) {
    if (i > 0) day += i === after ? 14 + next(20) : 1 + next(6)
    days.push(day)
  }
  const efforts = new Map(days.map(d => [`ws-${d}`, { rpe: 4 + next(7), reps: 2 + next(4) }]))
  const repo = repoWith(days) as unknown as Record<string, unknown>
  return new Proxy(repo, {
    get: (t, prop: string) => prop === 'getSetLogsForSessions'
      ? async (ids: string[]) => ids.flatMap(id => [1, 2, 3].map(setNumber => ({
          workoutSessionId: id, exerciseName: 'Squat', setNumber, rpeSource: 'reported',
          intensityPct: 60, setTimeSec: null, plannedReps: 5, ...efforts.get(id)!,
        })))
      : t[prop],
  }) as never
}

const read = async (repo: never) => (await aggregateSignals('u-5090', SESSION, repo, TZ))!
const kindOf = async (repo: never) => emergencyDeloadTrigger(await read(repo))?.kind ?? null

describe('lastDayBeforeBreak', () => {
  it('a gap of 14 local days is a break, 13 is not', () => {
    expect(lastDayBeforeBreak(['2026-01-01', '2026-01-15'], '2026-01-16')).toBe('2026-01-01')
    expect(lastDayBeforeBreak(['2026-01-01', '2026-01-14'], '2026-01-16')).toBeNull()
  })
  it('a break that is still going counts, and the newest break wins', () => {
    expect(lastDayBeforeBreak(['2026-01-01'], '2026-01-15')).toBe('2026-01-01')
    expect(lastDayBeforeBreak(['2026-01-01', '2026-02-01', '2026-02-03', '2026-03-01'], '2026-03-02')).toBe('2026-02-03')
  })
  it('no completed workout is no break', () => {
    expect(lastDayBeforeBreak([], '2026-03-02')).toBeNull()
  })
})

describe('the emergency deload after a break (#5090)', () => {
  it('without a break, the hard sets and missed reps suggest a deload as before', async () => {
    const signals = await read(repoWith([3, 10, 17]))
    expect(signals.deloadEvidence).toBeUndefined()
    expect(emergencyDeloadTrigger(signals)?.kind).toBe('effort')
  })

  it('away 20 days: nothing from before counts towards a deload, and the phase rules still read it', async () => {
    const signals = await read(repoWith([20, 27, 34]))
    expect(emergencyDeloadTrigger(signals)).toBeNull()
    expect(signals.deloadEvidence).toEqual({ rpeTrend: null, repCompletionRate: null })
    expect(signals.rpeTrend!.delta).toBeGreaterThan(2)
    expect(signals.repCompletionRate).toBeCloseTo(0.6, 6)
    expect(signals.exercises[0].repCompletionRate).toBeNull()
  })

  it('back from a break, the sessions since it count again', async () => {
    const signals = await read(repoWith([2, 40, 47]))
    expect(signals.deloadEvidence!.repCompletionRate).toBeCloseTo(0.6, 6)
    expect(emergencyDeloadTrigger(signals)?.kind).toBe('effort')
  })

  it('another session type keeps the training going: no break', async () => {
    expect(await kindOf(repoWith([20, 27], [2, 9, 16]))).toBe('effort')
  })

  it('a workout started and never finished does not end a break', async () => {
    expect(await kindOf(repoWith([20, 27], [], { unfinished: [5] }))).toBeNull()
  })

  it('an unfinished workout inside a gap still running keeps its sets', async () => {
    const signals = await read(repoWith([20, 27], [], { open: [5] }))
    expect(signals.deloadEvidence!.rpeTrend!.delta).toBeGreaterThan(2)
    expect(emergencyDeloadTrigger(signals)?.kind).toBe('effort')
  })

  it('a workout list that cannot be read leaves the old answer', async () => {
    expect(await kindOf(repoWith([20, 27], [], { unread: true }))).toBe('effort')
  })

  // Review of #5090: the break rule may only take a suggestion away. "Before" is the same signals with
  // the break's evidence left out, which is the rule as it stood.
  it('over 5,000 made-up histories with a gap, no suggestion or reason is gained', async () => {
    let lost = 0
    let kept = 0
    const gained: string[] = []
    for (let seed = 1; seed <= 5000; seed++) {
      const signals = await read(repoWithSets(seed))
      expect(signals.deloadEvidence, `seed ${seed}`).toBeDefined()
      const before = emergencyDeloadTrigger({ ...signals, deloadEvidence: undefined })
      const after = emergencyDeloadTrigger(signals)
      if (before && !after) lost++
      if (before && after) kept++
      // A later reason may surface once an earlier one goes, only if it already held before.
      if (after && after.kind !== before?.kind) {
        const heldBefore = after.kind === 'missed-reps' && before?.kind === 'effort'
          && signals.repCompletionRate! < 0.7
        if (!heldBefore) gained.push(`${seed}: ${before?.kind ?? 'none'} -> ${after.kind}`)
      }
    }
    expect(gained).toEqual([])
    expect(lost).toBeGreaterThan(0)
    expect(kept).toBeGreaterThan(0)
    console.info(`[5090] of 5000 histories with a gap: ${lost} lose a suggestion, ${kept} keep one`)
  }, 120_000)

  it('histories with no gap of 14 days read exactly as they did', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      let day = seed % 14
      const days = [day]
      for (let i = 0; i < 6; i++) days.push(day += 1 + ((seed * 7 + i * 5) % 13))
      const signals = await read(repoWith(days.filter((_, i) => i % 2 === 0), days.filter((_, i) => i % 2 === 1)))
      expect(signals.deloadEvidence, `seed ${seed}: ${days.join(',')}`).toBeUndefined()
    }
  })
})

describe('the plan prompt after a break (#5136)', () => {
  const promptFor = (signals: Awaited<ReturnType<typeof read>>) =>
    buildUserPrompt(signals, { phase: 'intensification' } as never, '2026-03-02')
  const evidenceLines = (prompt: string) =>
    prompt.split('\n').filter(line => /^(RPE trend|Rep completion rate)/.test(line))
  const hard = [
    'RPE trend (last 3 sessions): avg actual: 10.0, avg expected: 5.0, delta: +5.0',
    'Rep completion rate (last session): 60%',
  ]
  const none = ['RPE trend (last 3 sessions): no data', 'Rep completion rate: no data']

  it('away 20 days: the writer is shown no hard sets or missed reps from before', async () => {
    expect(evidenceLines(promptFor(await read(repoWith([20, 27, 34]))))).toEqual(none)
  })

  it('a break between workouts counts too, and what was done since it is shown', async () => {
    const signals = await read(repoWith([2, 40, 47]))
    expect(evidenceLines(promptFor(signals))).toEqual(hard)
  })

  it('changes those two lines and nothing else', async () => {
    const signals = await read(repoWith([20, 27, 34]))
    const after = promptFor(signals).split('\n')
    const before = promptFor({ ...signals, deloadEvidence: undefined }).split('\n')
    expect(after).toHaveLength(before.length)
    expect(before.filter((line, i) => line !== after[i])).toEqual(hard)
  })

  it('with no gap of 14 days, the writer is shown both figures as before', async () => {
    const signals = await read(repoWith([3, 10, 17]))
    expect(signals.deloadEvidence).toBeUndefined()
    expect(evidenceLines(promptFor(signals))).toEqual(hard)
  })
})
