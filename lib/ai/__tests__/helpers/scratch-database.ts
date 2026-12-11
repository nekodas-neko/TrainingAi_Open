// Tearing a scratch database down without a late query meeting a terminated backend.
//
// The old teardown ended the app pool, swallowed any failure, then ran `DROP DATABASE … WITH (FORCE)`.
// FORCE kills every backend still connected, so anything still holding a connection (a route's
// background write, a pool that was not the one ended) got "terminating connection due to
// administrator command" after every test had passed. Here the order is: let the pool go quiet, end it
// and WAIT for that, wait for the server to report no backend left on the database, then drop without
// FORCE. A connection that is still there is a leak in the test, and it now fails loudly by name.
import type { Pool } from 'pg'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function until(what: string, done: () => boolean | Promise<boolean>, deadlineMs: number): Promise<void> {
  const started = Date.now()
  while (!(await done())) {
    if (Date.now() - started > deadlineMs) throw new Error(`timed out after ${deadlineMs} ms waiting for: ${what}`)
    await sleep(10)
  }
}

/** Waits until nothing is checked out or queued, then ends the pool and waits for every client to close. */
export async function endPoolWhenIdle(pool: Pool, deadlineMs = 10_000): Promise<void> {
  await until('the pool to have no query in flight', () => pool.totalCount === pool.idleCount && pool.waitingCount === 0, deadlineMs)
  await pool.end()
}

/** Drops `name` once the server reports no backend on it; throws (and drops nothing) if one stays. */
export async function dropScratchDatabase(admin: Pool, name: string, deadlineMs = 10_000): Promise<void> {
  const left = async () => Number((await admin.query('select count(*)::int as n from pg_stat_activity where datname = $1', [name])).rows[0].n)
  try {
    await until(`every connection to ${name} to close`, async () => (await left()) === 0, deadlineMs)
  } catch (e) {
    throw new Error(`${(e as Error).message} (${await left()} still connected: a pool in the test was not ended)`)
  }
  await admin.query(`DROP DATABASE IF EXISTS ${name}`)
}
