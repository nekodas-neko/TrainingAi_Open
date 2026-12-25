/**
 * Two phones on one account, uploads in random order (#5197, simulation 2). See `two-phone/sim.ts`.
 *
 * Twenty fixed seeds by default. A longer run: TWO_PHONE_SEEDS=2000 (TWO_PHONE_FIRST_SEED to start
 * elsewhere). Needs DATABASE_URL; skips without it.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest'
import type { Env, Violation } from './two-phone/sim'

const canRun = !!process.env.DATABASE_URL
const session = vi.hoisted(() => ({ userId: '' }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: session.userId, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {} }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: async () => {} }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => {} }))

const SEEDS = Number(process.env.TWO_PHONE_SEEDS ?? 20)
const FIRST = Number(process.env.TWO_PHONE_FIRST_SEED ?? 1)

/** The issue each kind of failure is filed as. */
const LAST_ARRIVAL = 5204
const TICK = 5205
const LOST_WORKOUT = 5206
const OVERWRITTEN = ['a mood log', 'a food log quantity', 'a supplement dose', 'a saved meal name', 'an injury note']

describe.skipIf(!canRun)('two phones on one account', () => {
  let env: Env
  let runSeed: typeof import('./two-phone/sim').runSeed
  let shortest: typeof import('./two-phone/shortest')

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const programs = await import('@/app/api/workout-templates/route')
    env = {
      pool: getPool(),
      repo: await (await import('@/lib/data')).getRepositoryAsync(),
      signInAs: userId => { session.userId = userId },
      routes: {
        push: (await import('@/app/api/sync/push/route')).POST as never,
        pull: (await import('@/app/api/sync/pull/route')).GET as never,
        programs,
        restore: (await import('@/app/api/workout-templates/restore/route')).POST,
        injuries: (await import('@/app/api/injuries/route')).GET as never,
        savedMeals: (await import('@/app/api/nutrition/saved-meals/route')).GET as never,
      },
    }
    runSeed = (await import('./two-phone/sim')).runSeed
    shortest = await import('./two-phone/shortest')
  })

  it(`holds its rules over seeds ${FIRST} to ${FIRST + SEEDS - 1}`, async () => {
    const found = new Map<string, { seeds: number; first: number; detail: string }>()
    let edits = 0
    let refused = 0
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const result = await runSeed(env, seed)
      edits += result.edits
      refused += result.refused
      const seen = new Set<string>()
      for (const v of result.violations) {
        const kind = kindOf(v)
        if (seen.has(kind)) continue
        seen.add(kind)
        const entry = found.get(kind) ?? { seeds: 0, first: seed, detail: v.detail }
        entry.seeds++
        found.set(kind, entry)
      }
    }
    const report = [...found].sort().map(([kind, f]) => `${kind}: ${f.seeds} seeds, first seed ${f.first}: ${f.detail}`)
    process.stdout.write(
      `two phones: seeds ${FIRST}..${FIRST + SEEDS - 1}, ${edits} edits, ${refused} refused and told\n${report.join('\n')}\n`)
    expect(report.filter(line => !KNOWN.has(line.slice(0, line.indexOf(': '))))).toEqual([])
  }, 60_000 + SEEDS * 5_000)

  // Each of these asserts what happens today, which is wrong. A fix turns its test red: change the
  // expectation to the right answer and take its kinds out of KNOWN.
  it.each(OVERWRITTEN)(
    `KNOWN #${LAST_ARRIVAL}: %s decided first and uploaded last replaces the later one`, async domain => {
      expect(await shortest.overwritten[domain](env)).toBe('older')
    })

  it(`KNOWN #${TICK}: a tick decided first and uploaded last brings back an unticked dose`, async () => {
    expect(await shortest.tickedAfter(env, true)).toBe(true)
  })

  it(`KNOWN #${TICK}: an untick decided first and uploaded last removes a later tick`, async () => {
    expect(await shortest.tickedAfter(env, false)).toBe(false)
  })

  // The rules above do not flag this one: the phone is told. The set is still lost.
  it(`KNOWN #${LOST_WORKOUT}: an exercise logged after the workout's only other one is deleted is refused`, async () => {
    expect(await shortest.logAfterDeletingTheOnlyExercise(env)).toContain('Workout session not found')
  })
})

const kindOf = (v: Violation) => `rule ${v.rule} ${v.domain}`

/** Failures already filed, by rule and domain. The shortest sequence for each is a test above. */
const KNOWN = new Map<string, number>([
  ['rule 4 day_checkins', 5117],
  ['rule 4 food_logs', LAST_ARRIVAL],
  ['rule 4 injuries', LAST_ARRIVAL],
  ['rule 4 mood_logs', LAST_ARRIVAL],
  ['rule 4 saved_meals', LAST_ARRIVAL],
  ['rule 4 supplements', LAST_ARRIVAL],
  ['rule 3 supplement_logs', TICK],
  ['rule 4 supplement_logs', TICK],
])
