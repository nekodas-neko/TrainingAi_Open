// #4548 — the figures an answer SERVES on a lost read are what `main` serves for the same lost read.
// This PR changes what is stored and what is named, never what is shown.
//
// A sweep over the payload's own repository reads on a real database (skips without DATABASE_URL):
// for each read the payload makes, failed once at each call index it is made at, the answer (minus the
// `degraded` mark) must hash to what `main` served for the same failure, recorded once into
// fixtures/readiness-lost-read-sweep-4548.golden.json (WRITE_GOLDEN_4548_SWEEP=<path>, run on `main`'s
// code: the file imports nothing this PR added, and waits for the background finalise by a timer there).
// An answer the branch does NOT mark must also have stored exactly what `main` stored.
//
// The call index of a read is its position among that method's calls in one pass, so two calls of the
// same method (the switch-day lookup is made by six reads) are both swept. To make that position the same
// on every run, the repository's reads are run one at a time, in the order they were asked for (see
// `lanes` below): the answer to an earlier read can then never come back after a later one and reorder
// the calls that follow. The sync row mappers (`rowTo*`) are not reads and are not swept.
// Made-up accounts; the clock is faked at one fixed local midday so the golden never ages.
// #4696: the accounts are new on every run. With fixed ids a second run on the same database (a full suite beside a
// run of this file) deleted and reseeded the accounts under the first, and all three shapes failed.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const PINNED_DAY = '2026-11-18'

// The background finalise runs beside the payload. Calls made inside it are counted on their own ('name@bg')
// and queued on their own lane, so the foreground pass keeps the same call indices whatever the background
// pass is doing. `bg.pending` is how the test waits for it: it works on `main`, which has no way to ask.
const ctx = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks')
  return { inBackground: new AsyncLocalStorage<boolean>(), inRepoCall: new AsyncLocalStorage<boolean>() }
})
const bg = vi.hoisted(() => ({ pending: new Map<string, Promise<void>>() }))
vi.mock('@/lib/health/activity-finalise', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/health/activity-finalise')>()
  return {
    ...actual,
    runBackgroundFinalise: (userId: string, pass: () => Promise<void>) => {
      let done!: () => void
      const finished = new Promise<void>(r => { done = r })
      const started = actual.runBackgroundFinalise(userId, async () => {
        try { await ctx.inBackground.run(true, pass) } finally { done() }
      })
      if (started) bg.pending.set(userId, finished)
      return started
    },
  }
})
const sweep = vi.hoisted(() => ({
  method: null as string | null, nth: 1, calls: {} as Record<string, number>, hits: 0,
  /** When not undefined, what the switch-day lookup answers (a made-up account past its switch day). */
  switchDay: undefined as string | null | undefined,
  /** One first-in-first-out queue per lane ('fg' and 'bg'): the tail of the calls asked for so far. */
  lanes: { fg: Promise.resolve(), bg: Promise.resolve() } as Record<'fg' | 'bg', Promise<unknown>>,
}))
// The real repository's own methods are replaced on the instance, so a read one method makes of another
// (`listSleepSessions` looks the switch day up through `this`) is counted and failed too: a Proxy around the
// repository would only see the payload's own calls.
//
// Every top-level call goes through its lane's queue, so the answers come back in the order the calls were
// asked for and a call's index never depends on which database read happened to finish first. A call made
// from inside another repository call (marked by `inRepoCall`) runs straight away: queueing it would wait
// on its own caller. The injected failure rejects when its turn comes, not when it is asked for.
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const patched = new WeakSet<object>()
  const patch = (repo: object) => {
    if (patched.has(repo)) return
    patched.add(repo)
    const proto = Object.getPrototypeOf(repo) as object
    for (const name of Object.getOwnPropertyNames(proto)) {
      const original = (repo as Record<string, unknown>)[name]
      // The sync row mappers are not reads: they run when a row arrives, and counting them put the index of
      // every read after them at the mercy of which read came back first.
      if (name === 'constructor' || /^rowTo/.test(name) || typeof original !== 'function') continue
      Object.defineProperty(repo, name, {
        configurable: true, writable: true,
        value: (...args: unknown[]) => {
          const background = !!ctx.inBackground.getStore()
          const label = background ? `${name}@bg` : name
          const turn = () => {
            sweep.calls[label] = (sweep.calls[label] ?? 0) + 1
            if (sweep.method === label && sweep.calls[label] === sweep.nth) {
              sweep.method = null
              sweep.hits++
              return Promise.reject(new Error('connection terminated unexpectedly'))
            }
            if (name === 'getOuraCloudSwitchDay' && sweep.switchDay !== undefined) return Promise.resolve(sweep.switchDay)
            return ctx.inRepoCall.run(true, () => (original as (...a: unknown[]) => unknown).apply(repo, args))
          }
          if (ctx.inRepoCall.getStore()) return turn()
          const lane = background ? 'bg' : 'fg'
          const result = sweep.lanes[lane].then(turn)
          sweep.lanes[lane] = result.then(() => undefined, () => undefined)
          return result
        },
      })
    }
  }
  return { ...actual, getRepository: async () => { const r = await actual.getRepository(); patch(r); return r } }
})
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const ids = { full: randomUUID(), awaiting: randomUUID() }
const GOLDEN = resolve(__dirname, 'fixtures/readiness-lost-read-sweep-4548.golden.json')
const WRITES = /^(upsert|insert|save|delete|clear|release|set|update|add|remove|with|refresh|mark|record|append|log|create)/

interface Entry { resp: string; rows: string; head: Record<string, unknown> }

const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x)
const sha = (v: unknown) => createHash('sha1').update(canonical(v)).digest('hex').slice(0, 16)

describe.skipIf(!canRun)('a lost read serves what main serves (#4548)', () => {
  let pool: import('pg').Pool
  const today = PINNED_DAY
  const yesterday = shiftDateStr(today, -1)
  const writing = !!process.env.WRITE_GOLDEN_4548_SWEEP

  const rowsOf = async (user: string) => (await pool.query(
    `SELECT to_jsonb(d) - 'id' - 'user_id' - 'created_at' - 'updated_at' - 'computed_at' - 'training_load_evaluated_at' AS r
       FROM oura_daily_derived d WHERE user_id = $1 ORDER BY day`, [user])).rows.map(x => x.r as Record<string, unknown>)
  const reset = async (user: string) => { await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [user]) }

  /** Waits for every background finalise pass the test's own pass started (`main` has no way to ask). */
  const settle = async (user: string) => {
    while (bg.pending.has(user)) {
      const running = bg.pending.get(user)!
      bg.pending.delete(user)
      await running
    }
  }
  const pass = async (user: string) => {
    const { buildReadinessPayload } = await import('../readiness-payload')
    // A read the payload does not catch fails the whole read, on `main` and here alike.
    const raw = await buildReadinessPayload(user, TZ).catch((e: Error) => ({ threw: e.message }))
    await settle(user)
    const response = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>
    const degraded = response.degraded as string[] | undefined
    delete response.degraded
    return { response, degraded, rows: await rowsOf(user) }
  }

  holdClockAtMiddayOf(today, TZ)
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    for (const [k, id] of Object.entries(ids)) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `readiness-sweep-${k}-${id}-4548@example.com`, TZ])
    }
    await seedShadowHistory(pool, ids.full, { end: today, days: 45, tz: TZ })
    await seedShadowHistory(pool, ids.awaiting, { end: yesterday, days: 45, tz: TZ, seed: 4550 })
  }, 120_000)

  afterAll(async () => {
    if (canRun) for (const id of Object.values(ids)) await pool.query(`DELETE FROM users WHERE id = $1`, [id])
  })

  beforeEach(async () => {
    sweep.method = null; sweep.nth = 1; sweep.calls = {}; sweep.hits = 0; sweep.switchDay = undefined
    bg.pending.clear()
    const mod = await import('../withheld-write-report').catch(() => null)
    mod?.resetWithheldWriteReports()
    for (const id of Object.values(ids)) await reset(id)
  })

  const SHAPES: { name: string; user: string; switchDay: string | null }[] = [
    { name: 'a ring with a full night', user: ids.full, switchDay: null },
    { name: 'a ring with a full night, three days past its switch day', user: ids.full, switchDay: shiftDateStr(today, -3) },
    { name: 'a finished day awaiting its night', user: ids.awaiting, switchDay: null },
  ]

  // The least a real recording of each shape holds (measured, then set well under it). Checked when recording,
  // against the golden, and against what a run sweeps.
  const MIN_ENTRIES: Record<string, number> = Object.fromEntries(SHAPES.map(x => [x.name, 90]))
  const recorded: Record<string, Record<string, Entry>> = {}
  for (const shape of SHAPES) {
    it(`${shape.name}: every read failed once, at every call index`, async () => {
      const { getRepository } = await import('@/lib/data')
      await getRepository()
      sweep.switchDay = shape.switchDay

      // The healthy pass says which reads are made and how many times; it is also the stored-row baseline.
      const healthy = await pass(shape.user)
      expect(healthy.degraded).toBeUndefined()
      const counts = Object.entries(sweep.calls).filter(([m]) => !WRITES.test(m))
      const targets = counts.flatMap(([m, n]) => Array.from({ length: n }, (_, i) => ({ m, i: i + 1 })))
      expect(targets.length).toBeGreaterThan(20)

      const got: Record<string, Entry> = {}
      const unmarked = new Set<string>()
      for (const { m, i } of targets) {
        await reset(shape.user)
        sweep.method = m; sweep.nth = i; sweep.calls = {}; sweep.hits = 0
        const r = await pass(shape.user)
        // A call index the pass does not reach this time (a read made only when another succeeded) is not swept.
        if (sweep.hits !== 1) continue
        const key = `${m}#${i}`
        got[key] = {
          resp: sha(r.response), rows: sha(r.rows),
          head: { readiness: r.response.readinessDisplayScore ?? null, activity: r.response.activityScore ?? null, sleep: r.response.sleepScore ?? null },
        }
        // An older finished day whose background re-score hit the lost lookup stores nothing that pass (it is
        // re-scored by the next one), where `main` stored it from the stand-in: a missing row older than
        // yesterday is the one allowed difference in an answer that is not marked. Every row that is there
        // equals a clean pass's.
        const sameDay = (x: Record<string, unknown>, y: Record<string, unknown>) => String(x.day) === String(y.day)
        const onlyOlderDaysMissing = r.rows.every(x => healthy.rows.some(h => sameDay(h, x) && sha(h) === sha(x))) &&
          healthy.rows.filter(h => !r.rows.some(x => sameDay(h, x))).every(h => String(h.day).slice(0, 10) < yesterday)
        if (!r.degraded && !onlyOlderDaysMissing) unmarked.add(key)
      }
      recorded[shape.name] = got
      // A recording that swept next to nothing proves nothing: it fails here, and is never written (below).
      expect(Object.keys(got).length, `reads swept for ${shape.name}`).toBeGreaterThanOrEqual(MIN_ENTRIES[shape.name])
      if (writing) return

      // A golden that cannot be read, or has too little in it for this shape, fails the test.
      const want = golden()[shape.name] ?? {}
      expect(Object.keys(want).length, `entries in the golden for ${shape.name}`).toBeGreaterThanOrEqual(MIN_ENTRIES[shape.name])
      const differs = Object.keys(got).filter(k => want[k] && got[k].resp !== want[k].resp)
        .map(k => `${k}: served ${JSON.stringify(got[k].head)}, main served ${JSON.stringify(want[k].head)}`)
      expect(differs, 'figures served on a lost read that differ from main').toEqual([])
      // An answer the branch does not mark stored exactly what main stored for the same failure.
      const unmarkedRows = Object.keys(got).filter(k => want[k] && unmarked.has(k) && got[k].rows !== want[k].rows)
      expect(unmarkedRows, 'unmarked answers that stored differently from main').toEqual([])
      // Every failure swept on main is swept here (the branch may make more switch-day lookups than main, never fewer reads).
      expect(Object.keys(want).filter(k => !(k in got))).toEqual([])
    }, 600_000)
  }

  const golden = (): Record<string, Record<string, Entry>> => JSON.parse(readFileSync(GOLDEN, 'utf8'))

  afterAll(() => {
    const out = process.env.WRITE_GOLDEN_4548_SWEEP
    if (!out) return
    // Never write a golden with an empty shape in it: that is the file that once let this test pass over nothing.
    for (const shape of SHAPES) {
      const n = Object.keys(recorded[shape.name] ?? {}).length
      if (n < MIN_ENTRIES[shape.name]) throw new Error(`refusing to write ${out}: "${shape.name}" recorded ${n} entries, needs ${MIN_ENTRIES[shape.name]}`)
    }
    writeFileSync(out, JSON.stringify(recorded, null, 1) + '\n')
  })
})
