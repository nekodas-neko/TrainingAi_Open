// #4504 — the glue between the cases and a way to run them: the gate in front, the in-process route
// poster, the counters, and the readers of `ai_call_log`. `runLiveSuite` is what the two
// `*.live.test.ts` files call. With the gate closed it returns before it builds anything, so no
// request can leave.
import { and, eq, gte } from 'drizzle-orm'
import { assertScratchDatabase, liveGate, LiveRun, recordFixture, scratchFixtureDir, REQUEST_CEILING, type CaseContext, type CaseResult, type LiveCase, type LogReader, type Meter, type RouteKey } from './live-harness'
import { SEED, SEED_UUIDS, seedScratch } from './live-seed'
import { installWire, type Wire } from './live-wire'

/** The route handlers, loaded when first posted to. The test file's `vi.mock` of auth and rate limit applies to these imports. */
const ROUTES: Record<RouteKey, { path: string; load: () => Promise<{ POST: (req: never) => Promise<Response> }> }> = {
  scan: { path: '/api/nutrition/scan', load: () => import('@/app/api/nutrition/scan/route') },
  coach: { path: '/api/coach', load: () => import('@/app/api/coach/route') },
  'meal-plan': { path: '/api/nutrition/meal-plans/generate', load: () => import('@/app/api/nutrition/meal-plans/generate/route') },
  'meal-reroll': { path: '/api/nutrition/meal-plans/generate/meal', load: () => import('@/app/api/nutrition/meal-plans/generate/meal/route') },
  program: { path: '/api/generate-program', load: () => import('@/app/api/generate-program/route') },
  'builder-chat': { path: '/api/builder-chat', load: () => import('@/app/api/builder-chat/route') },
  exercise: { path: '/api/exercises/generate', load: () => import('@/app/api/exercises/generate/route') },
}

export const routeContext: CaseContext = {
  async post(route, body) {
    const { path, load } = ROUTES[route]
    const { POST } = await load()
    return (POST as (req: Request) => Promise<Response>)(new Request(`http://test${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }))
  },
}

export interface SuiteDeps {
  meter: Meter
  readLog: LogReader
  ctx: CaseContext
  recorder?: (c: LiveCase, response: Response) => Promise<string | null>
  /** Where the recorder writes (outside the source tree); printed once at the start. */
  fixtureDir?: string
  /** Undoes whatever `makeDeps` installed (the wire guard). */
  dispose?: () => void
}

/** The wire guard as a meter: attempts, statuses, billing and the latch all come from it. */
export function wireMeter(wire: Wire): Meter {
  return { used: wire.attempts, statuses: wire.statuses, billing: wire.billing, latched: wire.latched }
}

/**
 * The real run: the wire guard (installed first, before any route is imported) counts every attempt and
 * holds the ceiling; `ai_call_log` is read from the scratch database.
 */
export async function liveDeps(env: Record<string, string | undefined> = process.env, ceiling: number = REQUEST_CEILING): Promise<SuiteDeps> {
  // A caller may only lower the ceiling.
  const wire = installWire({ env, ceiling: Math.min(ceiling, REQUEST_CEILING) })
  try {
    const { getDb, ensureSchema } = await import('@/lib/data/postgres/client')
    const s = await import('@/lib/data/postgres/schema')
    await ensureSchema()
    const readLog: LogReader = async since => {
      const rows = await getDb().select().from(s.aiCallLog).where(and(eq(s.aiCallLog.userId, SEED.userId), gte(s.aiCallLog.createdAt, since)))
      return rows.map(r => ({ section: r.section, ok: r.ok, inputTokens: r.inputTokens, outputTokens: r.outputTokens, latencyMs: r.latencyMs }))
    }
    return {
      meter: wireMeter(wire),
      readLog,
      ctx: routeContext,
      recorder: (c, res) => recordFixture(c, res, { email: SEED.email, uuids: SEED_UUIDS }, env, scratchFixtureDir()),
      fixtureDir: env.RECORD_AI_FIXTURES === '1' ? scratchFixtureDir() : undefined,
      dispose: wire.dispose,
    }
  } catch (e) {
    wire.dispose()
    throw e
  }
}

/** Users other than the seed's, counted with a bare query: no schema is created and no migration runs. A database with no `users` table has none. */
export async function countOtherUsers(url: string): Promise<number> {
  const { Client } = await import('pg')
  const client = new Client({ connectionString: url })
  client.on('error', () => {})
  await client.connect()
  try {
    const r = await client.query('select count(*)::int as n from users where id <> $1', [SEED.userId])
    return r.rows[0].n as number
  } catch (e) {
    if ((e as { code?: string }).code === '42P01') return 0
    throw e
  } finally {
    await client.end().catch(() => {})
  }
}

/**
 * `liveDeps` after the scratch-database checks: the name and host first (no connection), then a bare count
 * of other users (before `ensureSchema` or any migration can touch the database), then the schema and seed.
 */
export async function scratchLiveDeps(env: Record<string, string | undefined> = process.env, ceiling?: number): Promise<SuiteDeps> {
  assertScratchDatabase(env.DATABASE_URL, 0)
  const others = await countOtherUsers(env.DATABASE_URL!)
  assertScratchDatabase(env.DATABASE_URL, others + 1)
  const { ensureSchema } = await import('@/lib/data/postgres/client')
  await ensureSchema()
  await seedScratch(env.DATABASE_URL)
  return liveDeps(env, ceiling)
}

/** #5065: vitest shows `console.info` only for a failing test, so a passing paid run ended with no counts on screen. */
export const printReport = (line: string): void => { process.stdout.write(`${line}\n`) }

export async function runCases(cases: LiveCase[], deps: SuiteDeps, print: (line: string) => void = printReport): Promise<CaseResult[]> {
  if (deps.fixtureDir) print(`[live] recording responses to ${deps.fixtureDir} (outside the source tree): review them, then copy into lib/ai/__fixtures__/live/ by hand`)
  const run = new LiveRun({ ...deps, print })
  try {
    for (const c of cases) await run.runCase(c)
  } finally {
    deps.dispose?.()
  }
  return run.results
}

/**
 * Runs `cases` only when `liveGate` is open. A closed gate answers every case as skipped with the one
 * reason, and builds nothing: `makeDeps` is not called, so no guard, no database and no request.
 */
export async function runLiveSuite(
  cases: LiveCase[],
  opts: { env?: Record<string, string | undefined>; makeDeps?: () => Promise<SuiteDeps>; print?: (line: string) => void } = {},
): Promise<{ skipped: string | null; results: CaseResult[] }> {
  const env = opts.env ?? process.env
  const print = opts.print ?? printReport
  const gate = liveGate(env)
  if (!gate.open) {
    print(`[live] skipped all ${cases.length} cases: ${gate.reason}`)
    return { skipped: gate.reason, results: cases.map(c => ({ n: c.n, id: c.id, ran: false, skipped: gate.reason })) }
  }
  const deps = await (opts.makeDeps ?? (() => scratchLiveDeps(env)))()
  return { skipped: null, results: await runCases(cases, deps, print) }
}
