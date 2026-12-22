// #4504 — the REAL live wiring (`liveDeps`: the wire guard, the meter, the log reader, the routes) run end
// to end over a stub `fetch` and a made-up key, against a throwaway database. No model, no network: the
// stub is the only thing that answers, and its own call count is the truth every assertion is checked
// against. This is the test that keeps the meter and the tap honest: a meter that always says 0, or a tap
// that records nothing, fails here.
//
// Needs a Postgres (DATABASE_URL), as the other database tests; it makes its own scratch database.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { Pool } from 'pg'
import { withDatabase } from '@/lib/data/postgres/__tests__/migration-test-lock'
import { dropScratchDatabase, endPoolWhenIdle, SCRATCH_TEARDOWN_HOOK_MS, tearDownScratchDatabase } from './helpers/scratch-database'
import { scratchFixtureDir } from './live-harness'
import { liveCases } from './live-cases'
import { liveDeps, runCases, scratchLiveDeps, countOtherUsers } from './live-suite'
import { REQUEST_CEILING } from './live-harness'
import { seedScratch, SEED } from './live-seed'
import { wireCountFile } from './live-wire'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-00000000a501', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/ai/retry', async importOriginal =>
  (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))

const canRun = !!process.env.DATABASE_URL
// Unique per process, so two runs on one Postgres cannot drop each other's database.
const SCRATCH = `live_wiring_4504_${process.pid}_${Date.now().toString(36)}`
const BARE = `live_wiring_bare_${process.pid}`
const realFetch = globalThis.fetch
const dirs: string[] = []

function freshEnv(extra: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-wiring-'))
  dirs.push(dir)
  return { DATABASE_URL: process.env.DATABASE_URL, LIVE_AI_COUNT_FILE: path.join(dir, 'count.json'), ...extra } as Record<string, string | undefined>
}

/** Every request to Google answers `status`; the stub counts what reaches it. */
function stubGoogle(status: number, headers: Record<string, string> = {}) {
  const seen = { n: 0 }
  globalThis.fetch = (async () => {
    seen.n++
    return new Response(JSON.stringify({ error: { code: status, message: 'stub refusal' } }), { status, headers: { 'content-type': 'application/json', ...headers } })
  }) as typeof fetch
  return seen
}

describe.skipIf(!canRun)('the real live wiring over a stub fetch', () => {
  let admin: Pool
  const original = process.env.DATABASE_URL

  beforeAll(async () => {
    admin = new Pool({ connectionString: withDatabase(original!, 'postgres'), max: 1 })
    admin.on('error', () => {})
    await admin.query(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`)
    await admin.query(`CREATE DATABASE ${SCRATCH}`)
    process.env.DATABASE_URL = withDatabase(original!, SCRATCH)
    const { ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    await seedScratch(process.env.DATABASE_URL)
  }, 180_000)

  afterEach(() => {
    globalThis.fetch = realFetch
    vi.unstubAllEnvs()
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  afterAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    // End the pool and wait for it, then drop only once the server shows no backend left on the database:
    // a drop under an open pool kills its connections ("terminating connection") after the tests passed (#4552).
    // A pool left open still fails here by name, and the database is dropped all the same.
    await tearDownScratchDatabase({ admin, pool: getPool(), name: SCRATCH, restore: () => { process.env.DATABASE_URL = original } })
  }, SCRATCH_TEARDOWN_HOOK_MS)

  it('Google refuses with 400: the wire count, the tap and the file all agree with the stub, and each feature stops after one', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key-not-real')
    const stub = stubGoogle(400)
    const env = freshEnv()
    const deps = await liveDeps(env)
    const lines: string[] = []
    const results = await runCases(liveCases(), deps, l => lines.push(l))
    // The meter and the tap moved: a meter stuck at 0 or a tap that records nothing fails these.
    expect(stub.n).toBeGreaterThan(0)
    expect(deps.meter.used()).toBe(stub.n)
    expect(deps.meter.statuses()).toHaveLength(stub.n)
    expect(deps.meter.statuses().every(s => s === 400)).toBe(true)
    expect(JSON.parse(fs.readFileSync(wireCountFile(env), 'utf8'))).toEqual({ attempts: stub.n })
    // One case of each of the five features was tried, then each stopped: 5 sent, 7 skipped.
    expect(stub.n).toBe(5)
    expect(results.filter(r => r.ran)).toHaveLength(5)
    expect(results.filter(r => r.ran).every(r => r.refusedByGoogle && r.requests === 1)).toBe(true)
    expect(lines.filter(l => l.includes('google=400'))).toHaveLength(5)
    expect(lines.join('\n')).not.toContain('stub refusal')
  }, 120_000)

  for (const status of [400, 200]) {
    it(`RECORD_AI_FIXTURES=1 on the default path (a ${status}): the run finishes, the files land in a temp folder, attempts and the count file agree`, async () => {
      vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key-not-real')
      const seen = { n: 0 }
      globalThis.fetch = (async () => {
        seen.n++
        return status === 400
          ? new Response(JSON.stringify({ error: { code: 400, message: 'stub refusal' } }), { status, headers: { 'content-type': 'application/json' } })
          : new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }), { status, headers: { 'content-type': 'application/json' } })
      }) as typeof fetch
      const env = freshEnv({ RECORD_AI_FIXTURES: '1' })
      const deps = await liveDeps(env)
      const lines: string[] = []
      const srcDir = path.join(process.cwd(), 'lib/ai/__fixtures__/live')
      const srcBefore = fs.existsSync(srcDir)
      try {
        const results = await runCases(liveCases(), deps, l => lines.push(l))
        expect(results).toHaveLength(12) // the run was not aborted
        expect(deps.fixtureDir).toBe(scratchFixtureDir())
        expect(deps.fixtureDir!.startsWith(os.tmpdir())).toBe(true)
        expect(lines[0]).toContain(deps.fixtureDir!)
        expect(lines.filter(l => l.includes('fixture=error'))).toEqual([])
        expect(lines.some(l => l.includes('fixture=saved') || l.includes('fixture=refused'))).toBe(true)
        expect(fs.readdirSync(deps.fixtureDir!).length).toBeGreaterThan(0)
        expect(deps.meter.used()).toBe(seen.n)
        expect(JSON.parse(fs.readFileSync(wireCountFile(env), 'utf8'))).toEqual({ attempts: seen.n })
        expect(fs.existsSync(srcDir)).toBe(srcBefore) // nothing created in the source tree
      } finally {
        fs.rmSync(scratchFixtureDir(), { recursive: true, force: true })
      }
    }, 120_000)
  }

  it('every request answers 500 and is retried: never more than 49 leave, and the wire count is the stub count', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key-not-real')
    const stub = stubGoogle(500, { 'retry-after-ms': '1' })
    const env = freshEnv()
    const deps = await liveDeps(env)
    const results = await runCases(liveCases(), deps, () => {})
    expect(stub.n).toBeGreaterThan(5)
    expect(stub.n).toBeLessThanOrEqual(REQUEST_CEILING)
    expect(deps.meter.used()).toBe(stub.n)
    expect(deps.meter.statuses()).toHaveLength(stub.n)
    expect(results).toHaveLength(12)
  }, 180_000)

  it('the connection is refused every time: attempts are counted, nothing answers, and 49 is the most', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key-not-real')
    const seen = { n: 0 }
    globalThis.fetch = (async () => { seen.n++; throw new TypeError('fetch failed') }) as typeof fetch
    const env = freshEnv()
    const deps = await liveDeps(env)
    await runCases(liveCases(), deps, () => {})
    expect(seen.n).toBeLessThanOrEqual(REQUEST_CEILING)
    expect(deps.meter.used()).toBe(seen.n)
    expect(deps.meter.statuses().every(s => s === 0)).toBe(true)
  }, 180_000)

  it('a dead cap store, a Railway variable and production in the environment do not change what the wire allows', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key-not-real')
    const stub = stubGoogle(500, { 'retry-after-ms': '1' })
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-wiring-dead-'))
    dirs.push(dir)
    const env = freshEnv({ AI_DEV_CALL_LOG_PATH: dir, RAILWAY_ENVIRONMENT_NAME: 'production', NODE_ENV: 'production' })
    const deps = await liveDeps(env)
    await runCases(liveCases(), deps, () => {})
    expect(stub.n).toBeLessThanOrEqual(REQUEST_CEILING)
    expect(deps.meter.used()).toBe(stub.n)
  }, 180_000)

  it('counts users with a bare query, and refuses a database that holds another before any schema work', async () => {
    expect(await countOtherUsers(process.env.DATABASE_URL!)).toBe(0)
    await admin.query(`DROP DATABASE IF EXISTS ${BARE} WITH (FORCE)`)
    await admin.query(`CREATE DATABASE ${BARE}`)
    const bare = withDatabase(original!, BARE)
    try {
      // No `users` table at all: zero others, and the count made none.
      expect(await countOtherUsers(bare)).toBe(0)
      const p = new Pool({ connectionString: bare, max: 1 })
      p.on('error', () => {})
      try {
        await p.query('create table users (id uuid primary key)')
        await p.query("insert into users values ('11111111-2222-4333-8444-555555555555'), ('00000000-0000-4000-8000-00000000a501')")
        expect(await countOtherUsers(bare)).toBe(1)
        const tablesBefore = (await p.query("select count(*)::int n from information_schema.tables where table_schema = 'public'")).rows[0].n
        await expect(scratchLiveDeps({ ...freshEnv(), DATABASE_URL: bare })).rejects.toThrow(/2 users/)
        expect((await p.query("select count(*)::int n from information_schema.tables where table_schema = 'public'")).rows[0].n).toBe(tablesBefore)
        expect((await p.query("select count(*)::int n from information_schema.tables where table_name = 'schema_migrations'")).rows[0].n).toBe(0)
      } finally {
        await endPoolWhenIdle(p) // also when an assertion above threw: the drop below must not meet an open pool
      }
    } finally {
      await dropScratchDatabase(admin, BARE)
    }
    expect(SEED.userId).toBeTruthy()
  }, 60_000)
})
