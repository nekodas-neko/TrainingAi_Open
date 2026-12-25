/**
 * A year on an AI-planned program (#5197, simulation 3). See `ai-plan-year/sim.ts`.
 *
 * One fixed seed by default, one that trains a deload, takes a break and uploads a workout late, then
 * the scripted sequences. A longer run: AI_YEAR_SEEDS=200 (AI_YEAR_FIRST_SEED to start elsewhere,
 * AI_YEAR_DAYS to shorten each run). Needs DATABASE_URL; skips without it.
 *
 * The model is a stand-in (`ai-plan-year/model.ts`). Anything that would reach a real one, or any
 * network at all, is refused and fails the test.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { Env } from './ai-plan-year/sim'

const canRun = !!process.env.DATABASE_URL
const hoisted = vi.hoisted(() => ({
  userId: '',
  answer: null as null | ((prompt: string) => unknown),
  reached: [] as string[],
  pending: new Set<Promise<unknown>>(),
}))

vi.mock('ai', async importOriginal => {
  const real = await importOriginal<typeof import('ai')>()
  const refuse = (what: string) => () => { hoisted.reached.push(what); throw new Error(`${what} would reach a real model`) }
  return {
    ...real,
    generateObject: async (options: { prompt?: string }) => {
      if (!hoisted.answer || !options.prompt) return refuse('generateObject')()
      return hoisted.answer(options.prompt)
    },
    generateText: refuse('generateText'),
    streamText: refuse('streamText'),
  }
})
vi.mock('@ai-sdk/google', () => ({
  google: (model: string) => ({
    specificationVersion: 'v3', provider: 'stand-in', modelId: model, supportedUrls: {},
    doGenerate: async () => { hoisted.reached.push('doGenerate'); throw new Error('a real model was asked') },
    doStream: async () => { hoisted.reached.push('doStream'); throw new Error('a real model was asked') },
  }),
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: hoisted.userId, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, refundRateLimit: () => {}, rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {}, logWarn: () => {} }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: async () => {} }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => {} }))
// The generation the workout screen starts and does not wait for.
vi.mock('@trainingai/shared/ai-periodization/regenerate-in-background', async importOriginal => {
  const real = await importOriginal<typeof import('@trainingai/shared/ai-periodization/regenerate-in-background')>()
  return {
    ...real,
    regeneratePrescriptionInBackground: (...[userId, sessionId, options]: Parameters<typeof real.regeneratePrescriptionInBackground>) =>
      real.regeneratePrescriptionInBackground(userId, sessionId, {
        ...options,
        run: () => {
          const running = options.run()
          const done = Promise.resolve(running).then(() => {}, () => {}).finally(() => hoisted.pending.delete(done))
          hoisted.pending.add(done)
          return running
        },
      }),
  }
})

const SEEDS = Number(process.env.AI_YEAR_SEEDS ?? 1)
const FIRST = Number(process.env.AI_YEAR_FIRST_SEED ?? 1)
const DAYS = Number(process.env.AI_YEAR_DAYS ?? 365)
/** Failures already filed, by the text of the rule that reports them: the issue number. */
const KNOWN = new Map<string, number>()

describe.skipIf(!canRun)('a year on an AI-planned program', () => {
  let env: Env
  let runSeed: typeof import('./ai-plan-year/sim').runSeed

  beforeAll(async () => {
    vi.stubGlobal('fetch', (input: unknown) => {
      hoisted.reached.push(`fetch ${String(input)}`)
      return Promise.reject(new Error('the simulation makes no network call'))
    })
    // The date only: the database driver and the retry waits keep their real timers.
    vi.useFakeTimers({ toFake: ['Date'] })
    // The app logs every refused and unanswered model call; thousands of them here.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sim = await import('./ai-plan-year/sim')
    runSeed = sim.runSeed
    const { getPool } = await import('@/lib/data/postgres/client')
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    sim.trackRepo(repo, hoisted.pending)
    env = {
      pool: getPool(),
      repo,
      pending: hoisted.pending,
      signInAs: userId => { hoisted.userId = userId },
      useModel: answer => { hoisted.answer = answer },
      routes: {
        push: (await import('@/app/api/sync/push/route')).POST as never,
        sessionState: (await import('@/app/api/ai-periodization/session/[sessionId]/route')).GET as never,
        warm: (await import('@/app/api/ai-periodization/session/[sessionId]/warm/route')).POST,
        transition: (await import('@/app/api/ai-periodization/session/[sessionId]/transition/route')).POST,
        respond: (await import('@/app/api/ai-periodization/session/[sessionId]/respond/route')).POST,
        workoutData: (await import('@/app/api/workout-data/route')).GET as never,
        nextSession: (await import('@/app/api/next-session/route')).GET as never,
        nextPrescription: (await import('@/app/api/next-session/prescription/route')).GET as never,
        planProgress: (await import('@/app/api/ai-periodization/plan-progress/route')).GET as never,
        overview: (await import('@/app/api/ai-periodization/program-overview/route')).GET as never,
        saveProgram: (await import('@/app/api/workout-templates/route')).POST,
        addInjury: (await import('@/app/api/injuries/route')).POST,
      },
    }
  })

  afterAll(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it(`holds its rules over seeds ${FIRST} to ${FIRST + SEEDS - 1}`, async () => {
    const found = new Map<string, { seeds: number; first: number; day: number; detail: string; trace: string[] }>()
    const counts: Record<string, number> = {}
    const answers: Record<string, number> = {}
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const result = await runSeed(env, seed, { days: DAYS })
      for (const [k, v] of Object.entries(result.counts)) counts[k] = (counts[k] ?? 0) + v
      for (const [k, v] of Object.entries(result.model.kinds)) answers[k] = (answers[k] ?? 0) + v
      for (const v of result.violations) {
        const entry = found.get(v.code) ?? { seeds: 0, first: seed, day: v.day, detail: v.detail, trace: v.trace }
        entry.seeds++
        found.set(v.code, entry)
      }
    }
    const report = [...found].sort().map(([code, f]) => `${code}: ${f.seeds} seeds, first seed ${f.first} day ${f.day}: ${f.detail}`)
    const traces = process.env.AI_YEAR_TRACE
      ? [...found].map(([code, f]) => `\n== ${code} (seed ${f.first})\n${f.trace.join('\n')}`).join('') : ''
    const list = (o: Record<string, number>) => Object.entries(o).sort().map(([k, v]) => `${k} ${v}`).join(', ')
    process.stdout.write(`AI plan year: seeds ${FIRST}..${FIRST + SEEDS - 1}\n${list(counts)}\nmodel: ${list(answers)}\n${report.join('\n')}${traces}\n`)
    expect(hoisted.reached).toEqual([])
    expect(report.filter(line => ![...KNOWN.keys()].some(code => line.startsWith(`${code}:`)))).toEqual([])
    // The default run is one seed, so it has to be one that reaches these.
    if (!process.env.AI_YEAR_SEEDS && !process.env.AI_YEAR_FIRST_SEED && !process.env.AI_YEAR_DAYS) {
      for (const what of ['deload workouts', 'break days', 'uploaded late']) expect(counts[what] ?? 0, what).toBeGreaterThan(0)
    }
  }, 120_000 + SEEDS * 120_000)

  // #5210. The issue's sequence: a deload for its one training week, then Build.
  it('ends a deload after its week when the plan that moved the program into it is still stored', async () => {
    const { planFromTheMove } = await import('./ai-plan-year/shortest')
    expect(await planFromTheMove(env, 'realisation')).toEqual({
      firstWarm: 'generated',
      atTheMove: { phase: 'deload', planned: 'deload', weeks: 0 },
      nextWarm: 'generated',
      nextScreen: 'Build',
      nextPlan: { phase: 'accumulation', planned: 'accumulation', weeks: 0 },
      reads: { screens: ['Build'], modelCalls: 0 },
    })
    expect(hoisted.reached).toEqual([])
  })

  // #5210, the other phases. A built-in window is at least two weeks and a plan lasts seven days, so
  // only a phase set's one-week window lets the moving plan still be stored when the window is up.
  it.each([
    { from: 'accumulation', into: 'intensification', next: 'realisation', windows: [2, 1], label: 'Peak' },
    { from: 'intensification', into: 'realisation', next: 'deload', windows: [2, 2, 1], label: 'Deload' },
  ] as const)('ends a one-week $into window on time after the plan that moved the program into it', async c => {
    const { planFromTheMove } = await import('./ai-plan-year/shortest')
    expect(await planFromTheMove(env, c.from, [...c.windows])).toEqual({
      firstWarm: 'generated',
      atTheMove: { phase: c.into, planned: c.into, weeks: 0 },
      nextWarm: 'generated',
      nextScreen: c.label,
      nextPlan: { phase: c.next, planned: c.next, weeks: 0 },
      reads: { screens: [c.label], modelCalls: 0 },
    })
    expect(hoisted.reached).toEqual([])
  })

  it('drops the stored plan on a tapped move, so the next one is counted in the new phase', async () => {
    const { planAfterATappedMove } = await import('./ai-plan-year/shortest')
    const out = await planAfterATappedMove(env)
    expect(out.tap).toBe(200)
    expect(out.after).toEqual({ phase: 'intensification', planned: null, weeks: null })
    expect(out.replanned).toEqual({ phase: 'intensification', planned: 'intensification', weeks: 0 })
  })
})
