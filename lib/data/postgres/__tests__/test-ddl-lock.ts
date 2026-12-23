/**
 * #4193: one cross-process lock for test DDL on tables other test files write to.
 *
 * Several lock-order files make a gate with `CREATE TRIGGER` / `DROP TRIGGER` on `programs`,
 * `session_periodization`, `coach_changes` and others. That DDL needs a lock that conflicts with row writes, so
 * it waits for every open writer transaction, and Postgres queues every NEW writer behind it. A second file's
 * writer with a 300–400 ms `lockWait` then goes busy because of someone else's setup, not its own lock. Two test
 * runs on one database (a second suite, or CI beside a local run) make it likely.
 *
 * The fix is an order, not a bigger bound. One advisory lock (`TEST_DDL_LOCK`), always taken BEFORE any table lock:
 *  - DDL takes it exclusively (`ddlUnderLock`): it starts only when no test is inside a timed step, and while it
 *    holds the lock no timed step starts. It still waits for plain writers, but nothing short-bound is queued
 *    behind it.
 *  - A short-bound test holds it shared for its whole body (`holdDdlLockSharedPerTest`, or `withDdlLockShared`
 *    for one step), so timed steps of different files never exclude each other.
 * One order everywhere (advisory, then table) means the two can never wait on each other in a cycle.
 *
 * A file must not run DDL (`ddlUnderLock`) while its own test holds the shared lock: that waits on itself.
 */
import { beforeEach, afterEach } from 'vitest'
import type { Pool, PoolClient } from 'pg'

/** The one key (two int4s) every test-DDL user shares. */
export const TEST_DDL_LOCK: readonly [number, number] = [4193, 1]

const code = (e: unknown): string | undefined =>
  [e, (e as { cause?: unknown } | null)?.cause].map(x => (x as { code?: unknown } | null)?.code).find((c): c is string => typeof c === 'string')

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** How long a test waits for the advisory lock before it fails. A leaked holder would otherwise hang a hook until its timeout. */
const ADVISORY_WAIT_MS = 20_000

/**
 * Take the advisory lock (`pg_advisory_lock` or `pg_advisory_lock_shared`) with a bounded wait. `lock_timeout`
 * covers advisory waits too; on expiry this throws a message naming the key. The timeout is reset afterwards.
 */
async function takeAdvisory(c: PoolClient, fn: 'pg_advisory_lock' | 'pg_advisory_lock_shared'): Promise<void> {
  await c.query(`SET lock_timeout = '${ADVISORY_WAIT_MS}ms'`)
  try {
    await c.query(`SELECT ${fn}($1, $2)`, [...TEST_DDL_LOCK])
  } catch (e) {
    if (code(e) === '55P03') {
      throw new Error(`test DDL advisory lock (${TEST_DDL_LOCK.join(', ')}, #4193) not free after ${ADVISORY_WAIT_MS} ms: a holder leaked or a test holds it shared while running DDL (${fn})`)
    }
    throw e
  } finally {
    await c.query(`RESET lock_timeout`).catch(() => undefined)
  }
}

/**
 * #5001: the timeout of any hook that runs DDL through `ddlUnderLock`. The helper waits its turn: up to
 * `ADVISORY_WAIT_MS` for the advisory lock, then 2 s per try for the table, retried while other files write
 * to it. A hook left at the default 10 s gives up before the helper's own bounds are reached.
 */
export const DDL_HOOK_TIMEOUT_MS = 60_000

/** Run DDL under the exclusive test-DDL lock, each attempt bounded by a 2 s lock_timeout and retried. */
export async function ddlUnderLock(pool: Pool, text: string): Promise<void> {
  for (let i = 0; ; i++) {
    const c = await pool.connect()
    let held = false
    try {
      await takeAdvisory(c, 'pg_advisory_lock')
      held = true
      await c.query(`SET lock_timeout = '2s'`)
      await c.query(text)
      return
    } catch (e) {
      if (i >= 12 || !['55P03', '40P01'].includes(code(e) ?? '')) throw e
    } finally {
      // Give the session lock back before the connection returns to the pool; if that fails, close it instead.
      let broken = false
      if (held) {
        broken = await c.query(`RESET lock_timeout`).then(() => c.query(`SELECT pg_advisory_unlock($1, $2)`, [...TEST_DDL_LOCK])).then(() => false, () => true)
      }
      c.release(broken)
    }
    await sleep(100 + i * 100)
  }
}

async function takeShared(pool: Pool): Promise<PoolClient> {
  const c = await pool.connect()
  try {
    await takeAdvisory(c, 'pg_advisory_lock_shared')
  } catch (e) {
    c.release(true)
    throw e
  }
  return c
}

async function dropShared(c: PoolClient): Promise<void> {
  try {
    await c.query(`SELECT pg_advisory_unlock_shared($1, $2)`, [...TEST_DDL_LOCK])
    c.release()
  } catch {
    c.release(true) // closing the connection drops its session locks
  }
}

/** Hold the lock shared for the length of `step`. */
export async function withDdlLockShared<T>(pool: Pool, step: () => Promise<T>): Promise<T> {
  const c = await takeShared(pool)
  try {
    return await step()
  } finally {
    await dropShared(c)
  }
}

/**
 * Register hooks that hold the lock shared across every test of the enclosing describe. `getPool` is read at
 * hook time, because the pool does not exist until the suite's own `beforeAll` has run. For a describe whose
 * every test is short-bound; mixed files use `ddlLockForTimedSteps`, which holds it only where a test asks.
 */
export function holdDdlLockSharedPerTest(getPool: () => Pool | undefined): void {
  let held: PoolClient | null = null
  beforeEach(async () => {
    const pool = getPool()
    if (pool) held = await takeShared(pool)
  })
  afterEach(async () => {
    const c = held
    held = null
    if (c) await dropShared(c)
  })
}

/**
 * For a file where only some tests are short-bound: returns `enterTimedStep()`, which a test awaits right before it
 * shortens `lockWait`. The lock is then held shared until that test ends (an `afterEach` gives it back), so DDL
 * from other files waits for the test instead of queueing ahead of its writer. Tests that never call it hold
 * nothing, which keeps other files' setup from waiting on them. Calling it twice in one test is a no-op.
 */
export function ddlLockForTimedSteps(getPool: () => Pool | undefined): () => Promise<void> {
  let held: PoolClient | null = null
  afterEach(async () => {
    const c = held
    held = null
    if (c) await dropShared(c)
  })
  return async () => {
    if (held) return
    const pool = getPool()
    if (pool) held = await takeShared(pool)
  }
}

/** A gate function older than this is left over from a run that was killed before its `afterAll`. */
export const STALE_GATE_MS = 3_600_000

/**
 * Stamp a gate function with the time it was made, right after `CREATE FUNCTION`. Postgres keeps no creation time
 * for a function, so the stamp is how a later run tells a leftover from one a run beside it is using.
 */
export async function stampGate(pool: Pool, fn: string, now: number = Date.now()): Promise<void> {
  await pool.query(`COMMENT ON FUNCTION ${fn}() IS 'test gate made at ${Math.trunc(now)}'`)
}

/**
 * #4549: drop the gate functions (and the triggers that call them) left by earlier runs that were killed.
 * `prefix` is the file's own name stem, for example `test_4082_gate_`; only functions with it, stamped by
 * `stampGate`, and older than `STALE_GATE_MS` go. A function with no stamp is left alone: it may be a run's
 * that has made the function and not yet stamped it, or one from before the stamp existed. Returns the names dropped.
 */
export async function dropStaleGates(pool: Pool, prefix: string, now: number = Date.now()): Promise<string[]> {
  const like = prefix.replace(/[\\_%]/g, m => `\\${m}`) + '%'
  const { rows } = await pool.query(
    `SELECT p.proname AS name, obj_description(p.oid, 'pg_proc') AS note
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = current_schema() AND p.proname LIKE $1`, [like])
  const dropped: string[] = []
  for (const r of rows as { name: string; note: string | null }[]) {
    const made = /^test gate made at (\d+)$/.exec(r.note ?? '')
    if (!made || now - Number(made[1]) < STALE_GATE_MS) continue
    // CASCADE takes the trigger with the function, so a stale trigger cannot outlive it.
    await ddlUnderLock(pool, `DROP FUNCTION IF EXISTS ${r.name}() CASCADE`)
    dropped.push(r.name)
  }
  return dropped
}
