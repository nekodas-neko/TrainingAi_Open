// #4504 — the glue between the cases and a way to run them: the gate in front, the in-process route
// poster, the counters, and the readers of `ai_call_log`. `runLiveSuite` is what the two
// `*.live.test.ts` files call. With the gate closed it returns before it builds anything, so no
// request can leave.
import { and, eq, gte } from 'drizzle-orm'
import { assertScratchDatabase, liveGate, LiveRun, recordFixture, capCallsInWindow, type CaseContext, type CaseResult, type LiveCase, type LogReader, type Meter, type RouteKey } from './live-harness'
import { SEED, SEED_UUIDS, seedScratch } from './live-seed'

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
  /** Undoes whatever `makeDeps` installed (the fetch tap). */
  dispose?: () => void
}

/** Counts what Google answers by wrapping `fetch`. Records statuses only: no URL, header or body is kept. */
export function installFetchTap(): { statuses: number[]; dispose: () => void } {
  const original = globalThis.fetch
  const statuses: number[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const res = await original(input, init)
    if (/generativelanguage\.googleapis\.com/.test(url)) statuses.push(res.status)
    return res
  }) as typeof fetch
  return { statuses, dispose: () => { globalThis.fetch = original } }
}

/** The real run: the cap's store is the running total, a tap on `fetch` sees Google's statuses, `ai_call_log` is read from the scratch database. */
export async function liveDeps(env: Record<string, string | undefined> = process.env): Promise<SuiteDeps> {
  const { getDb, ensureSchema } = await import('@/lib/data/postgres/client')
  const s = await import('@/lib/data/postgres/schema')
  await ensureSchema()
  const tap = installFetchTap()
  const readLog: LogReader = async since => {
    const rows = await getDb().select().from(s.aiCallLog).where(and(eq(s.aiCallLog.userId, SEED.userId), gte(s.aiCallLog.createdAt, since)))
    return rows.map(r => ({ section: r.section, ok: r.ok, inputTokens: r.inputTokens, outputTokens: r.outputTokens, latencyMs: r.latencyMs }))
  }
  return {
    meter: { used: () => capCallsInWindow(env), statuses: () => tap.statuses },
    readLog,
    ctx: routeContext,
    recorder: (c, res) => recordFixture(c, res, { email: SEED.email, uuids: SEED_UUIDS }, env),
    dispose: tap.dispose,
  }
}

/** `liveDeps` after the scratch-database checks and the seed: the name first (before any connection), then the schema, then the seed's own count of users. */
export async function scratchLiveDeps(env: Record<string, string | undefined> = process.env): Promise<SuiteDeps> {
  assertScratchDatabase(env.DATABASE_URL, 0)
  const { ensureSchema } = await import('@/lib/data/postgres/client')
  await ensureSchema()
  await seedScratch(env.DATABASE_URL)
  return liveDeps(env)
}

export async function runCases(cases: LiveCase[], deps: SuiteDeps, print: (line: string) => void = console.info): Promise<CaseResult[]> {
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
 * reason, and builds nothing: `makeDeps` is not called, so no tap, no database and no request.
 */
export async function runLiveSuite(
  cases: LiveCase[],
  opts: { env?: Record<string, string | undefined>; first: boolean; makeDeps?: () => Promise<SuiteDeps>; print?: (line: string) => void },
): Promise<{ skipped: string | null; results: CaseResult[] }> {
  const env = opts.env ?? process.env
  const print = opts.print ?? console.info
  const gate = liveGate(env, { first: opts.first })
  if (!gate.open) {
    print(`[live] skipped all ${cases.length} cases: ${gate.reason}`)
    return { skipped: gate.reason, results: cases.map(c => ({ n: c.n, id: c.id, ran: false, skipped: gate.reason })) }
  }
  const deps = await (opts.makeDeps ?? (() => scratchLiveDeps(env)))()
  return { skipped: null, results: await runCases(cases, deps, print) }
}
