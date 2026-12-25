/**
 * Deletes against everything (#5197, simulation 5). See `delete-simulation/sim.ts`.
 *
 * Two fixed seeds by default. A longer run: DELETE_SIM_SEEDS=500 (DELETE_SIM_FIRST_SEED to start
 * elsewhere, DELETE_SIM_KIND to run one kind). Needs DATABASE_URL; skips without it.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { Env, Routes } from './delete-simulation/sim'

const canRun = !!process.env.DATABASE_URL
const hoisted = vi.hoisted(() => ({ userId: '', pending: new Set<Promise<unknown>>(), reached: [] as string[] }))

vi.mock('ai', async importOriginal => {
  const real = await importOriginal<typeof import('ai')>()
  const refuse = (what: string) => () => { hoisted.reached.push(what); throw new Error(`${what} would reach a real model`) }
  return { ...real, generateObject: refuse('generateObject'), generateText: refuse('generateText'), streamText: refuse('streamText') }
})
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: hoisted.userId, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, refundRateLimit: () => {}, rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {}, logWarn: () => {} }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: async () => {} }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => {} }))

const SEEDS = Number(process.env.DELETE_SIM_SEEDS ?? 2)
const FIRST = Number(process.env.DELETE_SIM_FIRST_SEED ?? 1)
const KIND = process.env.DELETE_SIM_KIND
const LATE_NIGHT = 5221

const ROUTES: Record<string, () => Promise<unknown>> = {
  'sync/push': () => import('@/app/api/sync/push/route'),
  'sync/pull': () => import('@/app/api/sync/pull/route'),
  'day-log': () => import('@/app/api/day-log/route'),
  'calendar-data': () => import('@/app/api/calendar-data/route'),
  'streak-data': () => import('@/app/api/streak-data/route'),
  'personal-records': () => import('@/app/api/personal-records/route'),
  'weekly-stats': () => import('@/app/api/weekly-stats/route'),
  'weekly-muscle-sets': () => import('@/app/api/weekly-muscle-sets/route'),
  'year-review': () => import('@/app/api/year-review/route'),
  'achievements': () => import('@/app/api/achievements/route'),
  'day-timeline': () => import('@/app/api/day-timeline/route'),
  'exercise-history': () => import('@/app/api/exercise-history/route'),
  'weights-summary': () => import('@/app/api/weights-summary/route'),
  'progress-summary': () => import('@/app/api/progress-summary/route'),
  'workout-data': () => import('@/app/api/workout-data/route'),
  'workout-templates': () => import('@/app/api/workout-templates/route'),
  'workout-templates/restore': () => import('@/app/api/workout-templates/restore/route'),
  'workout-sessions': () => import('@/app/api/workout-sessions/route'),
  'workout-entry': () => import('@/app/api/workout-entry/route'),
  'weekly-checkin': () => import('@/app/api/weekly-checkin/route'),
  'weekly-checkin/save': () => import('@/app/api/weekly-checkin/save/route'),
  'phase-sets': () => import('@/app/api/phase-sets/route'),
  'phase-sets/[id]': () => import('@/app/api/phase-sets/[id]/route'),
  'progression-styles': () => import('@/app/api/progression-styles/route'),
  'nutrition/food-logs': () => import('@/app/api/nutrition/food-logs/route'),
  'nutrition/food-logs/[id]': () => import('@/app/api/nutrition/food-logs/[id]/route'),
  'nutrition/food-items': () => import('@/app/api/nutrition/food-items/route'),
  'nutrition/weekly-summary': () => import('@/app/api/nutrition/weekly-summary/route'),
  'nutrition/energy-balance': () => import('@/app/api/nutrition/energy-balance/route'),
  'nutrition/counted-days': () => import('@/app/api/nutrition/counted-days/route'),
  'nutrition/saved-meals': () => import('@/app/api/nutrition/saved-meals/route'),
  'nutrition/saved-meals/[id]': () => import('@/app/api/nutrition/saved-meals/[id]/route'),
  'nutrition/meal-types': () => import('@/app/api/nutrition/meal-types/route'),
  'nutrition/meal-types/[id]': () => import('@/app/api/nutrition/meal-types/[id]/route'),
  'nutrition/meal-plans': () => import('@/app/api/nutrition/meal-plans/route'),
  'nutrition/meal-plans/[id]': () => import('@/app/api/nutrition/meal-plans/[id]/route'),
  'nutrition/plan-meal-answers': () => import('@/app/api/nutrition/plan-meal-answers/route'),
  'body-metadata': () => import('@/app/api/body-metadata/route'),
  'supplements': () => import('@/app/api/supplements/route'),
  'supplements/[id]': () => import('@/app/api/supplements/[id]/route'),
  'supplements/[id]/vials': () => import('@/app/api/supplements/[id]/vials/route'),
  'supplements/[id]/vials/[vialId]': () => import('@/app/api/supplements/[id]/vials/[vialId]/route'),
  'activity-logs': () => import('@/app/api/activity-logs/route'),
  'sleep-sessions': () => import('@/app/api/sleep-sessions/route'),
  'sleep-sessions/manual': () => import('@/app/api/sleep-sessions/manual/route'),
  'injuries': () => import('@/app/api/injuries/route'),
  'injuries/[id]': () => import('@/app/api/injuries/[id]/route'),
  'blood-panel': () => import('@/app/api/blood-panel/route'),
  'fitness-tests': () => import('@/app/api/fitness-tests/route'),
  'friends': () => import('@/app/api/friends/route'),
  'friends/[id]': () => import('@/app/api/friends/[id]/route'),
  'log-rest-day': () => import('@/app/api/log-rest-day/route'),
  'friends/reactions': () => import('@/app/api/friends/reactions/route'),
  'friends/reactions/[id]': () => import('@/app/api/friends/reactions/[id]/route'),
  'behaviour-days': () => import('@/app/api/behaviour-days/route'),
  'friends/feed': () => import('@/app/api/friends/feed/route'),
  'friends/challenges': () => import('@/app/api/friends/challenges/route'),
  'user/goals': () => import('@/app/api/user/goals/route'),
  'friends/challenges/[id]/cancel': () => import('@/app/api/friends/challenges/[id]/cancel/route'),
}

describe.skipIf(!canRun)('deletes against everything', () => {
  let env: Env
  let runSeed: typeof import('./delete-simulation/sim').runSeed

  beforeAll(async () => {
    vi.stubGlobal('fetch', (input: unknown) => {
      hoisted.reached.push(`fetch ${String(input)}`)
      return Promise.reject(new Error('the simulation makes no network call'))
    })
    // The date only: the database driver keeps its real timers.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sim = await import('./delete-simulation/sim')
    runSeed = sim.runSeed
    const { trackRepo } = await import('./ai-plan-year/sim')
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    trackRepo(repo, hoisted.pending)
    const routes: Routes = {}
    for (const [path, load] of Object.entries(ROUTES)) routes[path] = await load() as Routes[string]
    env = {
      pool: (await import('@/lib/data/postgres/client')).getPool(),
      repo, routes, pending: hoisted.pending,
      signInAs: userId => { hoisted.userId = userId },
    }
  }, 60_000)

  afterAll(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it(`holds its rules over seeds ${FIRST} to ${FIRST + SEEDS - 1}`, async () => {
    const found = new Map<string, { seeds: Set<number>; detail: string }>()
    let steps = 0
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const result = await runSeed(env, seed, KIND)
      steps += result.steps
      for (const v of result.violations) {
        const key = `rule ${v.rule} | ${v.kind} | ${v.step.replace(/, decided (before|after) the delete/, '')}`
        const entry = found.get(key) ?? { seeds: new Set<number>(), detail: v.detail }
        entry.seeds.add(seed)
        found.set(key, entry)
      }
    }
    const report = [...found].sort().map(([key, f]) => `${key}: ${f.seeds.size} seeds: ${f.detail}`)
    process.stdout.write(`deletes: seeds ${FIRST}..${FIRST + SEEDS - 1}, ${steps} checked steps\n${report.join('\n')}\n`)
    expect(hoisted.reached).toEqual([])
    expect(report.filter(line => !KNOWN.has(line.slice(0, line.indexOf(': '))))).toEqual([])
  }, 60_000 + SEEDS * 30_000)

  // This asserts what happens today, which is wrong. A fix turns it red: change the expectation and
  // take its lines out of KNOWN.
  it(`KNOWN #${LATE_NIGHT}: an edit uploaded after a typed night is removed brings it back`, async () => {
    expect(await (await import('./delete-simulation/shortest')).editAfterRemovingANight(env)).toBe(true)
  })
})

/** Failures already filed, by rule, kind and step. The shortest sequence for each is a test above. */
const KNOWN = new Map<string, number>([
  ['rule 1 | night | an edit of its times', LATE_NIGHT],
  ['rule 2 | night | an edit of its times', LATE_NIGHT],
])
