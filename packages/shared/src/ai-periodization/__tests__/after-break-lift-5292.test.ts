// #5292 (owner, 28 Dec): after a break of 14 days or more, a lift's own effort figure, rep completion
// and tapped "How did it feel?" answer count only from what was done since it. So nothing from before
// the break lowers or holds its weight, or adds to it. The model is mocked; all data is made up.
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '../../date-utils'

const mocks = vi.hoisted(() => ({ prompt: '' }))
vi.mock('ai', async importOriginal => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateObject: async (args: { prompt: string }) => {
    mocks.prompt = args.prompt
    return {
      object: {
        phase: 'intensification', phase_action: 'stay', deload: false, confidence: 0.7, reasoning: 'Steady week.',
        exercises: [{ session_exercise_id: 'ex-1', name: 'Squat', sets: 3, reps: 5, pct: 82, rest_sec: 180 }],
      },
    }
  },
}))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async (_meta: unknown, run: (signal?: AbortSignal) => Promise<unknown>) => run(undefined),
}))
const { generatePrescriptionForSession } = await import('../generate-prescription')
const { aggregateSignals } = await import('../signals')

const TZ = 'Australia/Brisbane'
const SESSION = 'ps-5292'
const local = (daysAgo: number, hour = 12, tz = TZ) =>
  new Date(dateStrMidnightInTz(shiftDateStr(todayInTz(tz), -daysAgo), tz).getTime() + hour * 3_600_000)

type Feel = 'harder' | 'easier' | 'untouched'
const SETS = { hard: { rpe: 10, reps: 3 }, easy: { rpe: 3, reps: 5 }, short: { rpe: 6, reps: 4 } }
interface Workout {
  ago: number
  /** `hard` is RPE 10 and 3 of 5 reps; `easy` is RPE 3 and every rep; `short` is one rep short at an
   *  ordinary effort, too little for the emergency deload, so the plan reaches autoregulation. */
  sets?: keyof typeof SETS
  tap?: Feel
  /** Another session type, which counts as training but holds none of this lift's logs. */
  otherType?: boolean
  unfinished?: boolean
  hour?: number
}

function repoWith(history: Workout[], opts: { unread?: boolean; tz?: string } = {}) {
  const workouts = history.map((w, i) => {
    const startedAt = local(w.ago, w.hour ?? 12, opts.tz)
    return { ...w, id: `ws-${i}`, startedAt, completedAt: w.unfinished ? null : new Date(startedAt.getTime() + 1) }
  }).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
  const mine = workouts.filter(w => !w.otherType)
  const stored: AiPrescription[] = []
  const program = {
    id: 'p-1', trainingGoal: 'strength', autoApplyPrescriptions: false, createdAt: local(400),
    sessions: [{ id: SESSION, name: 'Legs', timeBudgetMinutes: 90, exercises: [{ id: 'ex-1', exerciseName: 'Squat', exerciseRole: 'primary', muscleGroups: ['quads'] }] }],
  }
  const state = {
    programSessionId: SESSION, phase: 'intensification', baselineComplete: true, sessionsInPhase: 1, baseline1rm: {},
    lastSessionRanPrescription: true, phaseStartedAt: local(1), pendingTransition: null,
    prescription: null, prescriptionStatus: 'consumed', prescriptionExpiresAt: null, prescriptionGeneratedAt: null,
  }
  const known: Record<string, unknown> = {
    getActiveProgramWithStructureStamp: async () => ({ program, structure: null }),
    getActiveProgram: async () => program,
    ensureSessionPeriodization: async () => state,
    getSessionPeriodization: async () => state,
    listSessionPeriodizationForProgram: async () => [state],
    getRecentSessionsOfType: async () => mine.map(w => ({ id: w.id, startedAt: w.startedAt, completedAt: w.completedAt, sessionName: 'Legs' })),
    getBudgetWorkoutsFrom: async (_u: string, from: Date) => {
      if (opts.unread) throw new Error('unreadable')
      return workouts.filter(w => w.startedAt >= from).map(w => ({ id: w.id, startedAt: w.startedAt, completedAt: w.completedAt ?? undefined }))
    },
    getSetLogsForSessions: async (ids: string[]) => workouts.filter(w => ids.includes(w.id) && w.sets).flatMap(w => [1, 2, 3].map(setNumber => ({
      workoutSessionId: w.id, exerciseName: 'Squat', setNumber, rpeSource: 'rated', intensityPct: 80, setTimeSec: null,
      plannedReps: 5, ...SETS[w.sets!],
    }))),
    getLatestExerciseEfforts: async (_u: string, ids: string[]) => {
      const latest = mine.find(w => ids.includes(w.id) && w.tap)
      return new Map(latest ? [['Squat', {
        vsPlan: latest.tap === 'harder' ? 1 : latest.tap === 'easier' ? -1 : null,
        source: latest.tap === 'untouched' ? 'default' : 'tapped',
      }]] : [])
    },
    getTimingAuditData: async () => ({ sets: [], exercises: [], sessions: [] }),
    storePrescription: async (_u: string, _s: string, p: AiPrescription) => { stored.push(p) },
  }
  const repo = new Proxy({}, {
    get(_t, prop: string) {
      if (prop in known) return known[prop]
      if (/^get(Exercise|Weekly)/.test(prop)) return async () => ({})
      if (/^get(MoodLog|DayCheckin|OuraCloudSwitchDay)$/.test(prop)) return async () => null
      if (/^list(PersonalRecords|Recent1rm)$|^getLastRealOneRmBatch$/.test(prop)) return async () => new Map()
      return async () => []
    },
  }) as unknown as WorkoutRepository
  return { repo, stored }
}

const lift = async (history: Workout[], opts: { unread?: boolean; tz?: string } = {}) => {
  const signals = (await aggregateSignals('u-5292', SESSION, repoWith(history, opts).repo, opts.tz ?? TZ))!
  const { rpeDelta, repCompletionRate, effortAnswer } = signals.exercises[0]
  return { rpeDelta, repCompletionRate, effortAnswer }
}
const NOTHING = { rpeDelta: null, repCompletionRate: null, effortAnswer: undefined }
/** Two hard sessions, the newer `ago` days back, the lift tapped Harder. */
const hardBefore = (ago: number): Workout[] => [{ ago, sets: 'hard', tap: 'harder' }, { ago: ago + 4, sets: 'hard' }]

let n = 0
async function plan(history: Workout[], opts: { unread?: boolean } = {}) {
  const { repo, stored } = repoWith(history, opts)
  mocks.prompt = ''
  const result = await generatePrescriptionForSession(`u-5292-${++n}`, SESSION, repo, TZ)
  expect(result.ok).toBe(true)
  const row = stored[0].exercises[0]
  return { pct: row.pct, reps: row.reps, effortLine: mocks.prompt.split('\n').find(l => l.startsWith('Effort answer')) }
}

afterEach(() => { vi.restoreAllMocks() })

describe('a lift\'s own figures after a break (#5292)', () => {
  it('away 20 days: none of the three is read from before', async () => {
    expect(await lift(hardBefore(20))).toEqual(NOTHING)
  })

  it('13 days is no break, 14 is', async () => {
    expect(await lift(hardBefore(13))).toEqual({ rpeDelta: 1.5, repCompletionRate: 0.6, effortAnswer: 1 })
    expect(await lift(hardBefore(14))).toEqual(NOTHING)
  })

  it('a break that ended today counts', async () => {
    expect(await lift([{ ago: 0, otherType: true, hour: 0 }, ...hardBefore(20)])).toEqual(NOTHING)
  })

  it('back from a break, only what was done since it counts', async () => {
    expect(await lift([{ ago: 2, sets: 'easy' }, ...hardBefore(30)]))
      .toEqual({ rpeDelta: expect.any(Number), repCompletionRate: 1, effortAnswer: undefined })
    expect((await lift([{ ago: 2, sets: 'easy' }, ...hardBefore(30)])).rpeDelta).toBeLessThan(-1.5)
  })

  it('with two breaks, the newer one decides', async () => {
    const history: Workout[] = [
      { ago: 2, otherType: true }, { ago: 25, sets: 'hard', tap: 'harder' }, { ago: 28, otherType: true }, { ago: 60, sets: 'hard' },
    ]
    expect((await lift(history)).rpeDelta).toBeNull()
    expect((await lift(history)).effortAnswer).toBeUndefined()
  })

  it('other training in between means no break, though the lift was not trained', async () => {
    const history: Workout[] = [{ ago: 3, otherType: true }, { ago: 12, otherType: true }, ...hardBefore(20)]
    expect(await lift(history)).toEqual({ rpeDelta: 1.5, repCompletionRate: 0.6, effortAnswer: 1 })
  })

  it('a workout started and never finished does not end a break', async () => {
    expect(await lift([{ ago: 5, otherType: true, unfinished: true }, ...hardBefore(20)])).toEqual(NOTHING)
  })

  it('the day is the person\'s local day, on either side of midnight', async () => {
    for (const tz of ['America/Los_Angeles', 'Pacific/Auckland']) {
      // 23:00 fourteen days ago is a break however few hours that is; 00:30 thirteen days ago is not.
      expect((await lift([{ ago: 14, hour: 23, sets: 'hard' }], { tz })).rpeDelta, tz).toBeNull()
      expect((await lift([{ ago: 13, hour: 0.5, sets: 'hard' }], { tz })).rpeDelta, tz).toBeGreaterThan(1.5)
    }
  })

  it('no history gives nothing', async () => {
    expect(await lift([])).toEqual(NOTHING)
  })

  it('a workout list that cannot be read leaves the old figures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await lift(hardBefore(20), { unread: true })).toEqual({ rpeDelta: 1.5, repCompletionRate: 0.6, effortAnswer: 1 })
  })
})

describe('a workout never finished is a trained day when it has sets (#5315)', () => {
  const stopped = (ago: number, more: Partial<Workout> = {}): Workout => ({ ago, sets: 'hard', tap: 'harder', unfinished: true, ...more })
  const signalsFor = async (history: Workout[], tz = TZ) =>
    (await aggregateSignals('u-5315', SESSION, repoWith(history, { tz }).repo, tz))!

  it('the only workout, 20 days ago: nothing is read from it, and it suggests no deload', async () => {
    expect(await lift([stopped(20)])).toEqual(NOTHING)
    expect((await signalsFor([stopped(20)])).deloadEvidence).toEqual({ rpeTrend: null, repCompletionRate: null })
  })

  it('13 days is no break, 14 is', async () => {
    expect(await lift([stopped(13)])).toEqual({ rpeDelta: expect.any(Number), repCompletionRate: 0.6, effortAnswer: 1 })
    expect(await lift([stopped(14)])).toEqual(NOTHING)
  })

  it('30 days ago, then a finished one 2 days ago: only the newer counts', async () => {
    const figures = await lift([{ ago: 2, sets: 'easy' }, stopped(30)])
    expect(figures).toEqual({ rpeDelta: expect.any(Number), repCompletionRate: 1, effortAnswer: undefined })
    expect(figures.rpeDelta).toBeLessThan(-1.5)
  })

  it('5 days ago, after a gap of 20: it counts as since the break, and what came before does not', async () => {
    const history: Workout[] = [stopped(5, { sets: 'easy', tap: 'easier' }), ...hardBefore(25)]
    const figures = await lift(history)
    expect(figures).toEqual({ rpeDelta: -1.5, repCompletionRate: 1, effortAnswer: -1 })
  })

  it('one of another session type ends a break too', async () => {
    expect(await lift([stopped(8, { otherType: true }), ...hardBefore(20)]))
      .toEqual({ rpeDelta: 1.5, repCompletionRate: 0.6, effortAnswer: 1 })
  })

  it('one only opened hides no break', async () => {
    expect(await lift([stopped(8, { sets: undefined, tap: undefined }), ...hardBefore(20)])).toEqual(NOTHING)
  })

  // Under way today, the gap before it is counted up to today, as it was without it.
  it('one under way today does not move the break: old figures stay out, its own count', async () => {
    const today = stopped(0, { hour: 0, sets: 'easy', tap: undefined })
    expect(await lift([today, ...hardBefore(13)])).toMatchObject({ effortAnswer: 1 })
    const back = await lift([today, ...hardBefore(20)])
    expect(back).toEqual({ rpeDelta: expect.any(Number), repCompletionRate: 1, effortAnswer: undefined })
    expect(back.rpeDelta).toBeLessThan(-1.5)
  })

  it('its day is the local day it started', async () => {
    for (const tz of ['America/Los_Angeles', 'Pacific/Auckland']) {
      expect((await lift([stopped(14, { hour: 23 })], { tz })).rpeDelta, tz).toBeNull()
      expect((await lift([stopped(13, { hour: 0.5 })], { tz })).rpeDelta, tz).toBe(1.5)
    }
  })

  it('the plan is not cut, and the writer is told of no answer', async () => {
    const short = (ago: number): Workout[] => [stopped(ago, { sets: 'short' })]
    expect((await plan(short(13))).pct).toBeLessThan(82)
    expect(await plan(short(20))).toEqual({ pct: 82, reps: 5, effortLine: undefined })
  })
})

describe('the generated plan after a break (#5292)', () => {
  const shortBefore = (ago: number): Workout[] => [{ ago, sets: 'short', tap: 'harder' }]

  it('a hard day from before no longer cuts the load, and the writer is not told of it', async () => {
    const cut = await plan(shortBefore(13))
    expect(cut.pct).toBeLessThan(82)
    expect(cut.effortLine).toContain('Squat: harder than expected')
    const back = await plan(shortBefore(20))
    expect(back.pct).toBe(82)
    expect(back.effortLine).toBeUndefined()
  })

  it('an easy answer from before adds nothing either', async () => {
    const easy = (ago: number): Workout[] => [{ ago, sets: 'easy', tap: 'easier' }]
    const near = await plan(easy(13))
    expect(near.reps).toBe(6)
    expect(near.effortLine).toContain('Squat: easier than expected')
    const back = await plan(easy(20))
    expect(back).toEqual({ pct: 82, reps: 5, effortLine: undefined })
  })

  it('a hard session since the break still cuts, whatever came before it', async () => {
    const since = await plan([{ ago: 2, sets: 'short', tap: 'harder' }, { ago: 30, sets: 'easy' }, { ago: 34, sets: 'easy' }])
    expect(since.pct).toBeLessThan(82)
  })
})
