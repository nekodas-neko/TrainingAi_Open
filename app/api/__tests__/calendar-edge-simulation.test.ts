/**
 * The calendar edges (#5197, simulation 4). See `calendar-edge/sim.ts`.
 *
 * By default one fixed seed for each scenario in `DEFAULT`, which between them hold every kind of
 * edge. A longer run over all of them: CALENDAR_EDGE_SEEDS=300 (CALENDAR_EDGE_FIRST_SEED to start
 * elsewhere; seed N runs scenario N modulo the list). Needs DATABASE_URL; skips without it.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { SCENARIOS } from './calendar-edge/scenarios'
import type { Env } from './calendar-edge/sim'

const canRun = !!process.env.DATABASE_URL
const hoisted = vi.hoisted(() => ({
  user: { id: '', timezone: 'Australia/Brisbane' },
  reached: [] as string[],
  pending: new Set<Promise<unknown>>(),
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { ...hoisted.user } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, refundRateLimit: () => {}, rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {}, logWarn: () => {} }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: async () => {} }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => {} }))

/**
 * New Year 2026 into 2027, 29 February, 28 February, a 23-hour and a 25-hour day, moves east and
 * across the date line, and a far zone.
 */
const DEFAULT = [1, 5, 6, 8, 10, 13, 15, 17]
const LONG = process.env.CALENDAR_EDGE_SEEDS
const FIRST = Number(process.env.CALENDAR_EDGE_FIRST_SEED ?? 0)
const RUNS = LONG ? Array.from({ length: Number(LONG) }, (_, i) => FIRST + i) : DEFAULT
/** Failures already filed, by the text of the rule that reports them: the issue number. */
const KNOWN = new Map<string, number>([
  ['rule 1: the calendar dots a day whose day sheet does not list the workout', 5213],
  ['rule 7: a stored workout is on another day after a time-zone move', 5214],
  ['rule 7: the sleep list puts a stored night on another day after a time-zone move', 5215],
  ['rule 1: a night uploaded after a time-zone move is filed on another day than it was slept', 5216],
  ['rule 1: a second night woken on the same date replaces the first', 5217],
])

describe.skipIf(!canRun)('the calendar edges', () => {
  let env: Env
  let sim: typeof import('./calendar-edge/sim')

  beforeAll(async () => {
    vi.stubGlobal('fetch', (input: unknown) => {
      hoisted.reached.push(`fetch ${String(input)}`)
      return Promise.reject(new Error('the simulation makes no network call'))
    })
    // The date only: the database driver keeps its real timers.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sim = await import('./calendar-edge/sim')
    const { trackRepo } = await import('./ai-plan-year/sim')
    const { getPool } = await import('@/lib/data/postgres/client')
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    trackRepo(repo, hoisted.pending)
    env = {
      pool: getPool(),
      repo,
      pending: hoisted.pending,
      signInAs: (id, timezone) => { hoisted.user = { id, timezone } },
      routes: {
        push: (await import('@/app/api/sync/push/route')).POST as never,
        dayLog: (await import('@/app/api/day-log/route')).GET as never,
        calendar: (await import('@/app/api/calendar-data/route')).GET as never,
        streak: (await import('@/app/api/streak-data/route')).GET as never,
        weeklyStats: (await import('@/app/api/weekly-stats/route')).GET as never,
        weekWindow: (await import('@/app/api/day-review/week-window/route')).GET as never,
        monthWindow: (await import('@/app/api/weekly-review/month-window/route')).GET as never,
        bodyMetadata: (await import('@/app/api/body-metadata/route')).GET as never,
        foodLogs: (await import('@/app/api/nutrition/food-logs/route')).GET as never,
        weeklyNutrition: (await import('@/app/api/nutrition/weekly-summary/route')).GET as never,
        dayCheckin: (await import('@/app/api/day-checkin/route')).GET as never,
        mood: (await import('@/app/api/mood/route')).GET as never,
        supplements: (await import('@/app/api/supplements/route')).GET as never,
        activityLogs: (await import('@/app/api/activity-logs/route')).GET as never,
        sleepSessions: (await import('@/app/api/sleep-sessions/route')).GET as never,
        progress: (await import('@/app/api/progress-summary/route')).GET as never,
        nextSession: (await import('@/app/api/next-session/route')).GET as never,
        programWeek: (await import('@/app/api/program-week/route')).GET as never,
        checkinState: (await import('@/app/api/weekly-checkin/route')).GET as never,
        checkinSave: (await import('@/app/api/weekly-checkin/save/route')).POST as never,
      },
    }
  })

  afterAll(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const which = `seeds ${LONG ? `${RUNS[0]} to ${RUNS.at(-1)}` : RUNS.join(', ')}`

  it(`holds its rules over ${which}`, async () => {
    const found = new Map<string, { seeds: number[]; scenarios: Set<string>; day: string; detail: string; trace: string[] }>()
    const counts: Record<string, number> = {}
    for (const seed of RUNS) {
      const result = await sim.runScenario(env, SCENARIOS[seed % SCENARIOS.length], seed)
      for (const [k, v] of Object.entries(result.counts)) counts[k] = (counts[k] ?? 0) + v
      for (const v of result.violations) {
        const entry = found.get(v.code) ?? { seeds: [], scenarios: new Set<string>(), day: v.day, detail: v.detail, trace: v.trace }
        entry.seeds.push(seed)
        entry.scenarios.add(result.scenario)
        found.set(v.code, entry)
      }
    }
    const report = [...found].sort().map(([code, f]) =>
      `${code}: ${f.seeds.length} seeds, first seed ${f.seeds[0]} on ${f.day}: ${f.detail}\n    in: ${[...f.scenarios].join('; ')}`)
    const traces = process.env.CALENDAR_EDGE_TRACE
      ? [...found].map(([code, f]) => `\n== ${code} (seed ${f.seeds[0]})\n${f.trace.join('\n')}`).join('') : ''
    const list = Object.entries(counts).sort().map(([k, v]) => `${k} ${v}`).join(', ')
    process.stdout.write(`Calendar edges: ${which}\n${list}\n${report.join('\n')}${traces}\n`)
    expect(hoisted.reached).toEqual([])
    expect(report.filter(line => ![...KNOWN.keys()].some(code => line.startsWith(`${code}:`)))).toEqual([])
  }, 60_000 + RUNS.length * 10_000)

  // Today's behaviour, not the wanted one, for each failure the runs found.
  const shortest = () => import('./calendar-edge/shortest')

  it('dots 1 January for a workout that the day sheet lists on 31 December (#5213)', async () => {
    expect(await (await shortest()).workoutOverNewYear(env)).toEqual({
      january: { trained: [], dots: ['2027/01/01'] },
      daySheet1January: { exercises: 0, sleptFrom: null },
      daySheet31December: { exercises: 1, sleptFrom: null },
    })
  })

  it('moves a stored workout to another day after a time-zone move (#5214)', async () => {
    expect(await (await shortest()).workoutReadAfterAMove(env)).toEqual({
      monday: { exercises: 0, sleptFrom: null },
      tuesday: { exercises: 1, sleptFrom: null },
      calendar: { trained: ['2026/05/05'], dots: ['2026/05/05'] },
    })
  })

  it('lists a stored night on another day than its day sheet after a time-zone move (#5215)', async () => {
    expect(await (await shortest()).nightListedAfterAMove(env)).toEqual({
      list: ['2026-05-04 from 2026-05-04T14:00:00.000Z'],
      daySheet5May: { exercises: 0, sleptFrom: '2026-05-04T14:00:00.000Z' },
      daySheet4May: { exercises: 0, sleptFrom: null },
    })
  })

  it('writes a night uploaded after a move over the night of the day before (#5216)', async () => {
    // Two nights were uploaded; the London one of 3 to 4 May is gone.
    expect(await (await shortest()).nightUploadedAfterAMove(env)).toEqual({
      list: ['2026-05-04 from 2026-05-04T14:00:00.000Z'],
    })
  })

  it('keeps one of two nights woken on the same date (#5217)', async () => {
    // The Auckland night is gone.
    expect(await (await shortest()).twoNightsOnOneDate(env)).toEqual({
      list: ['2026-12-29 from 2026-12-29T09:00:00.000Z'],
    })
  })
})
