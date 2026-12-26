// The read-only guarantee for /api/admin/db-query is a Postgres GRANT, not application logic — so
// it can only be tested against a real Postgres. Mocking these would prove nothing at all.
//
// Provisions the claude_readonly role against the local dev DB, applies the claude_ro view schema,
// then asserts the three properties the whole design rests on:
//   1. every write form fails, INCLUDING the CTE-wrapped INSERT a keyword allowlist would pass;
//   2. withheld columns are unreachable, and public.* is unreachable;
//   3. the curated views are readable;
//   4. ROW SCOPING — a second user's health data is invisible. Production holds several real
//      accounts with months of sleep/weight/food data; they cannot consent on the owner's behalf.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Client, Pool } from 'pg'
import { migrationTestLock } from './migration-test-lock'
import { runScoped } from '../readonly-client'
import { readFileSync } from 'fs'
import { join } from 'path'

const VIEWS_FILE = join(process.cwd(), 'lib/data/postgres/claude-ro-views.sql')

const ADMIN_URL = process.env.DATABASE_URL
// The whole test connects a SECOND time as `claude_readonly` by rewriting the URL's credentials
// (`roUrl()` below). That only works over TCP. On a Unix-socket URL — which is what
// `scripts/local-db/setup.sh` now writes (`postgresql://postgres:postgres@/db?host=/tmp&port=5433`)
// — the rewritten URL still connects as the superuser, so every "this write must be rejected"
// assertion sees the write succeed and 20 of the 21 tests fail at once. That looks like a broken
// read-only guarantee and is really a broken test harness; it cost a session on 2026-08-04.
// Skip loudly instead. Re-run with the TCP form to actually exercise the role:
//   DATABASE_URL='postgresql://postgres:postgres@localhost:5433/trainingai_dev' npx vitest run …
const isTcpUrl = (u: string) => { try { return !!new URL(u).hostname } catch { return false } }
const canRun = !!ADMIN_URL
  && !/railway|rlwy\.net/i.test(ADMIN_URL)   // never provision roles against prod
  && isTcpUrl(ADMIN_URL)

if (!!ADMIN_URL && !/railway|rlwy\.net/i.test(ADMIN_URL) && !isTcpUrl(ADMIN_URL)) {
  console.warn(
    '[claude-ro-readonly-role] SKIPPED: DATABASE_URL is a Unix-socket URL, which cannot be ' +
    're-pointed at the claude_readonly role. Re-run with the TCP form ' +
    '(postgresql://postgres:postgres@localhost:5433/trainingai_dev) to exercise this suite.',
  )
}

const RO_PASSWORD = 'claude_ro_test_pw'
// Any uuid will do now that the migration no longer names one — this is the value the test
// sets on the role, not a value read out of committed SQL (Q-456).
const OWNER_ID = 'fe481797-4114-4f59-824d-223e0281823e'
const OTHER_ID = '11111111-1111-1111-1111-111111111111'
const roUrl = () => {
  const u = new URL(ADMIN_URL!)
  u.username = 'claude_readonly'
  u.password = RO_PASSWORD
  return u.toString()
}

// DROP ROLE fails while the role still holds grants, so its privileges are dropped first. Guarded
// on existence because DROP OWNED BY errors on an unknown role.
const DROP_ROLE_SQL = `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'claude_readonly') THEN
    EXECUTE 'DROP OWNED BY claude_readonly';
    EXECUTE 'DROP ROLE claude_readonly';
  END IF;
END $$;`

async function exec(url: string, sql: string) {
  const c = new Client({ connectionString: url })
  await c.connect()
  try {
    return await c.query(sql)
  } finally {
    await c.end()
  }
}

/** Run `sql` as claude_readonly and return the Postgres error message, or null if it succeeded. */
async function errorFrom(sql: string): Promise<string | null> {
  try {
    await exec(roUrl(), sql)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

describe.skipIf(!canRun)('claude_readonly role — the read-only guarantee', () => {
  // PS-23. This file applies a whole views migration, and every one of them opens with
  // `DROP SCHEMA IF EXISTS claude_ro CASCADE`. That is a global, table-wide rewrite in exactly the
  // sense `migrationTestLock` was built for — it destroys the schema and every GRANT on it,
  // including grants held by a *different* test's role, mid-run. The symptom in
  // `db-snapshot-integration.test.ts` was `permission denied for schema claude_ro`, and worse, a
  // **false schema-drift error naming an innocent column**: `information_schema.columns` is
  // privilege-filtered, so losing the grant mid-read does not raise — the columns just stop being
  // listed and `checkDrift` blames whatever it reaches first.
  //
  // ⚠ The rename in that file (its own `claude_ro_snapshot_test` role) was necessary and is NOT
  // sufficient, which is where PS-23's own proposed fix stopped: renaming removes the role as a
  // shared resource, but the *schema* is shared too and no rename reaches it. Measured — with the
  // rename alone, 3 of 5 paired runs still failed on the grant.
  const lock = migrationTestLock(() => pool)
  let pool: Pool

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await lock.acquire()
    await exec(ADMIN_URL!, DROP_ROLE_SQL)
    await exec(ADMIN_URL!, `
      CREATE ROLE claude_readonly LOGIN PASSWORD '${RO_PASSWORD}';
      ALTER ROLE claude_readonly SET default_transaction_read_only = on;
      ALTER ROLE claude_readonly SET statement_timeout = '10s';
      REVOKE ALL ON SCHEMA public FROM claude_readonly;
    `)
    // Two users so scoping has something to hide.
    await exec(ADMIN_URL!, `
      INSERT INTO users (id, email, is_active) VALUES
        ('${OWNER_ID}', 'owner@test.dev', true),
        ('${OTHER_ID}', 'other@test.dev', true)
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours) VALUES
        ('${OWNER_ID}', '2026-07-20', now(), now(), 8),
        ('${OTHER_ID}', '2026-07-20', now(), now(), 7)
      ON CONFLICT DO NOTHING;
    `)
    // The one views file (BF-214). This used to find "the newest numbered views migration" by
    // filename sort, after a hardcoded name went stale twice; there is now only one file to find.
    await exec(ADMIN_URL!, readFileSync(VIEWS_FILE, 'utf8'))

    // Q-456: the owner id is no longer baked into the SQL. The role resolves it from a setting the
    // owner applies once, out of band, the same way the role's password is kept out of committed
    // migrations. Without this the views return zero rows — see the fail-closed test below.
    await exec(ADMIN_URL!, `ALTER ROLE claude_readonly SET app.claude_ro_owner = '${OWNER_ID}'`)
  }, 60_000)

  afterAll(async () => {
    if (canRun) await exec(ADMIN_URL!, DROP_ROLE_SQL).catch(() => {})
    // Released last, and after the teardown: the schema this file rebuilt must stay excluded until
    // its own role is gone, or the next file in can observe the half-torn-down state instead.
    await lock.release()
  })

  it('returns ZERO rows when the owner setting is absent — fail-closed (Q-456)', async () => {
    // The property the whole change rests on. The owner id left the committed SQL and became
    // `current_setting('app.claude_ro_owner', true)`; if that resolves to NULL the predicate is
    // `user_id = NULL`, which is never true. So a role nobody has configured reads NOTHING rather
    // than every user's rows — the direction a mistake has to fail in.
    //
    // The two-argument form is load-bearing: one-argument `current_setting` throws on an unknown
    // setting, which would surface as a driver error from inside a view rather than an empty
    // result a caller can diagnose.
    await exec(ADMIN_URL!, 'ALTER ROLE claude_readonly RESET app.claude_ro_owner')
    try {
      const res = await exec(roUrl(), 'SELECT count(*)::int AS n FROM claude_ro.body_metrics')
      expect(res.rows[0].n).toBe(0)
      // And the joined (VIA) views, which scope through a parent table rather than a `user_id`.
      const via = await exec(roUrl(), 'SELECT count(*)::int AS n FROM claude_ro.set_logs')
      expect(via.rows[0].n).toBe(0)
    } finally {
      await exec(ADMIN_URL!, `ALTER ROLE claude_readonly SET app.claude_ro_owner = '${OWNER_ID}'`)
    }
  })

  it('the committed views file names no user id (Q-456)', async () => {
    // The reason for the change: the generated SQL is committed and regenerated on every schema
    // change, so a baked id was re-published each time. The 18 old numbered copies that carried it
    // were deleted by BF-214; git history still holds them.
    const newest = 'claude-ro-views.sql'
    const sql = readFileSync(VIEWS_FILE, 'utf8')
    expect(sql, `${newest} still contains a bare uuid`).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)
    expect(sql).toContain("current_setting('app.claude_ro_owner', true)")
  })

  // BF-21. Two properties, and both are things a regeneration could quietly drop.
  it('emits pg_stat_statements guarded, and with only the five safe columns', async () => {
    const newest = 'claude-ro-views.sql'
    const sql = readFileSync(VIEWS_FILE, 'utf8')

    // Guarded: the extension is production-only (it needs `shared_preload_libraries` and a restart),
    // so an unguarded CREATE VIEW over a missing relation fails on every cold start — this migration
    // runs through `ensureSchema`, so that would take the app down rather than log a warning.
    expect(sql, `${newest} creates the view unguarded`)
      .toMatch(/IF to_regclass\('public\.pg_stat_statements'\) IS NOT NULL THEN/)

    const view = sql.slice(sql.indexOf('CREATE VIEW claude_ro.pg_stat_statements'))
    const select = view.slice(0, view.indexOf('FROM public.pg_stat_statements'))
    // This is the ONE view here that is not row-scoped, which is only safe because normalised query
    // text carries shapes rather than values. Widening the column list is how that stops being true:
    // `userid` names a database role and the block-I/O counters are noise, but `queryid` is the one
    // that would let a reader join back to something.
    expect(select).toContain('SELECT query, calls, total_exec_time, mean_exec_time, rows')
    for (const col of ['queryid', 'userid', 'dbid', 'shared_blks', 'wal_bytes']) {
      expect(select, `${col} must not be exposed`).not.toContain(col)
    }
  })

  it('reads the curated views', async () => {
    const res = await exec(roUrl(), 'SELECT count(*)::int AS n FROM claude_ro.users')
    expect(res.rows[0].n).toBeGreaterThanOrEqual(0)
  })

  it('resolves unqualified names to claude_ro via search_path', async () => {
    const res = await exec(roUrl(), 'SELECT is_admin FROM users LIMIT 1')
    expect(res.rows.length).toBeGreaterThanOrEqual(0)
  })

  // The property that matters most: a keyword/regex allowlist would pass the CTE form, because it
  // begins with WITH and ends in SELECT. The role rejects it regardless.
  it.each([
    ['INSERT',            `INSERT INTO public.users(email) VALUES ('x@y.z')`],
    ['UPDATE',            `UPDATE public.users SET is_admin = true`],
    ['DELETE',            `DELETE FROM public.users`],
    ['CREATE TABLE',      `CREATE TABLE public.evil (id int)`],
    ['DROP VIEW',         `DROP VIEW claude_ro.users`],
    ['CTE-wrapped INSERT', `WITH x AS (INSERT INTO public.users(email) VALUES ('a@b.c') RETURNING *) SELECT * FROM x`],
  ])('rejects %s', async (_label, sql) => {
    const err = await errorFrom(sql)
    expect(err).not.toBeNull()
    expect(err).toMatch(/read-only transaction|permission denied/i)
  })

  it.each([
    ['users.password_hash',                    `SELECT password_hash FROM users LIMIT 1`],
    ['oura_tokens.personal_access_token',      `SELECT personal_access_token FROM oura_tokens LIMIT 1`],
    ['oura_tokens.webhook_signing_key',        `SELECT webhook_signing_key FROM oura_tokens LIMIT 1`],
    ['feedback_submissions.screenshot_data',   `SELECT screenshot_data FROM feedback_submissions LIMIT 1`],
    // `push_subscriptions.p256dh` / `.endpoint` were here until Q-285 dropped the table. Their
    // replacement is the table/view parity check below, which is what actually generalises: a
    // withheld column can only be reached through a view, and an unclassified table has none.
  ])('withholds %s', async (_label, sql) => {
    const err = await errorFrom(sql)
    expect(err).not.toBeNull()
    expect(err).toMatch(/does not exist|permission denied/i)
  })

  it('cannot reach the underlying public tables at all', async () => {
    const err = await errorFrom('SELECT * FROM public.users LIMIT 1')
    expect(err).toMatch(/permission denied/i)
  })

  it('still exposes presence/size stand-ins for the withheld columns', async () => {
    const res = await exec(roUrl(),
      `SELECT has_pat, has_webhook_key FROM claude_ro.oura_tokens LIMIT 1`)
    expect(res).toBeTruthy() // shape is what matters; the seed may hold no rows
  })

  it('hides another user entirely — only the scoped owner is visible', async () => {
    const res = await exec(roUrl(), 'SELECT id FROM users')
    expect(res.rows.map(r => r.id)).toEqual([OWNER_ID])
  })

  it('hides another user\'s health data', async () => {
    const all = await exec(roUrl(), 'SELECT count(*)::int AS n FROM sleep_sessions')
    const theirs = await exec(roUrl(),
      `SELECT count(*)::int AS n FROM sleep_sessions WHERE user_id = '${OTHER_ID}'`)
    const truth = await exec(ADMIN_URL!, 'SELECT count(*)::int AS n FROM public.sleep_sessions')
    expect(theirs.rows[0].n).toBe(0)
    expect(all.rows[0].n).toBeLessThan(truth.rows[0].n) // the view really is a subset
  })

  // #4744. The audit log of admin SQL: a pivoted query's text can name another user's id, so the
  // view shows the owner's rows and the unscoped ones, never a row scoped to someone else.
  it('shows the owner and unscoped query-log rows but not another user\'s', async () => {
    const marker = `/* 4744 ${OWNER_ID} */`
    await exec(ADMIN_URL!, `
      DELETE FROM public.db_query_log WHERE sql_text LIKE '${marker}%';
      INSERT INTO public.db_query_log (sql_text, ok, scoped_user_id) VALUES
        ('${marker} unscoped', true, NULL),
        ('${marker} owner', true, '${OWNER_ID}'),
        ('${marker} other', true, '${OTHER_ID}');
    `)
    try {
      const res = await exec(roUrl(), `SELECT sql_text FROM claude_ro.db_query_log WHERE sql_text LIKE '${marker}%' ORDER BY sql_text`)
      expect(res.rows.map(r => r.sql_text)).toEqual([`${marker} owner`, `${marker} unscoped`])
    } finally {
      await exec(ADMIN_URL!, `DELETE FROM public.db_query_log WHERE sql_text LIKE '${marker}%'`)
    }
  })

  it('scopes transitively-owned child tables too (no user_id column of their own)', async () => {
    // set_logs -> exercise_logs -> workout_sessions.user_id
    const res = await exec(roUrl(), 'SELECT count(*)::int AS n FROM set_logs')
    expect(res.rows[0].n).toBeGreaterThanOrEqual(0) // predicate must at least be valid SQL
  })

  it('denies tables holding third-party personal data outright', async () => {
    for (const t of ['invited_emails', 'rate_limits']) {
      const err = await errorFrom(`SELECT * FROM ${t} LIMIT 1`)
      expect(err).toMatch(/does not exist|permission denied/i)
    }
  })

  it('covers every base table with a view — default-deny must not silently hide data either', async () => {
    const tables = await exec(ADMIN_URL!, `
      SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)
    // Q-530's `_meta_excluded_tables`/`_meta_withheld_columns` are synthetic drift-gate views with
    // no corresponding base table — excluded here so this stays a 1:1 table-to-view count. BF-21's
    // `pg_stat_statements` is excluded for the same reason and one more: it exists only where the
    // extension is installed, so counting it would make this assertion depend on which database it
    // ran against.
    const views = await exec(ADMIN_URL!, `
      SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'claude_ro'
        AND table_name NOT LIKE '\\_meta\\_%' AND table_name NOT IN ('pg_stat_statements', 'error_event_counts')`)
    // Denied tables get no view by design; the generator publishes that list, so read it rather than
    // hardcoding a count (it was "2" until LA-61 denied a third). Any OTHER mismatch means the
    // generator needs re-running after a schema change.
    const denied = await exec(ADMIN_URL!, `SELECT count(*)::int AS n FROM claude_ro._meta_excluded_tables`)
    expect(denied.rows[0].n).toBeGreaterThanOrEqual(2)
    expect(views.rows[0].n).toBe(tables.rows[0].n - denied.rows[0].n)
  })

  /**
   * RV-190 — the role's three protections are session DEFAULTS, and a caller can overwrite all
   * three. The endpoint runs each query in autocommit on a pool of 2 that is never reset, so an
   * override does not end with the request: it rides the pooled connection into whatever query
   * comes next, and a later honest query can read another user's rows.
   *
   * These drive a real `pg.Pool` as `claude_readonly`, the same shape `getReadonlyPool()` has, and
   * assert the property the route needs rather than the wrapper it happens to use: **a setting
   * changed by one query must not be visible to the next one on the same pool.**
   */
  describe('session state must not survive a query (RV-190)', () => {
    let roPool: Pool

    beforeAll(() => { roPool = new Pool({ connectionString: roUrl(), max: 1 }) })
    afterAll(async () => { await roPool.end() })

    // `max: 1` forces every query onto the same backend, which is the pooled-reuse case. With
    // `max: 2` a second query can land on a fresh connection and the leak hides.
    const run = (sql: string) => runScoped(roPool, sql)

    it('does not carry a changed owner scope into the next query', async () => {
      await run(`SET app.claude_ro_owner = '${OTHER_ID}'`)
      const { rows } = await run(`SELECT current_setting('app.claude_ro_owner', true) AS owner`)
      expect(rows[0].owner, 'the next query saw the previous query\'s owner scope').toBe(OWNER_ID)
    })

    it('does not carry a relaxed read-only flag into the next query', async () => {
      await run('SET default_transaction_read_only = off')
      const { rows } = await run(`SELECT current_setting('default_transaction_read_only') AS ro`)
      expect(rows[0].ro, 'the next query ran with writes enabled').toBe('on')
    })

    it('does not carry a lifted statement timeout into the next query', async () => {
      await run(`SET statement_timeout = 0`)
      const { rows } = await run(`SELECT current_setting('statement_timeout') AS t`)
      expect(rows[0].t, 'the next query ran with no time limit').not.toBe('0')
    })

    // The control: the wrapper must not break the endpoint's actual job, which is reading a
    // `claude_ro` view scoped to the owner.
    it('still answers a scoped read', async () => {
      const { rows } = await run(`SELECT current_setting('app.claude_ro_owner', true) AS owner`)
      expect(rows[0].owner).toBe(OWNER_ID)
    })

    /**
     * `RESET ALL` on the way in handles what the PREVIOUS query left behind. The read-only
     * transaction is what handles the query in front of you: `SET default_transaction_read_only`
     * changes the SESSION default and does not lift the read-only state of a transaction already
     * in progress, so a submitted statement cannot write its way out mid-query.
     *
     * Without this case the transaction is untested — the mutation pass showed `BEGIN` in place of
     * `BEGIN TRANSACTION READ ONLY` surviving every other assertion in this file.
     */
    it('refuses a write even when the query turns the read-only flag off first', async () => {
      await expect(
        run('SET default_transaction_read_only = off; CREATE TEMP TABLE rv190_probe(i int)'),
      ).rejects.toThrow(/read-only transaction/i)
    })

    // The control for it: the same statement is not refused for some unrelated reason — outside a
    // read-only transaction this role really can create a temp table.
    it('can create that temp table when nothing is holding it read-only', async () => {
      const bare = new Pool({ connectionString: roUrl(), max: 1 })
      try {
        await bare.query('SET default_transaction_read_only = off')
        await expect(bare.query('CREATE TEMP TABLE rv190_control(i int)')).resolves.toBeTruthy()
      } finally {
        await bare.end()
      }
    })

    // #2119. The scoped read: `ownerId` re-points the views at one user for one query.
    describe('a named scope (#2119)', () => {
      const sleepHours = async (opts?: { ownerId?: string }) =>
        (await runScoped(roPool, 'SELECT DISTINCT duration_hours::float AS h FROM claude_ro.sleep_sessions ORDER BY h', opts)).rows.map(r => r.h)

      it('an owner query is unchanged: it sees the owner and nobody else', async () => {
        expect(await sleepHours()).toEqual([8])
      })

      it('a scoped query sees only that user\'s rows', async () => {
        expect(await sleepHours({ ownerId: OTHER_ID })).toEqual([7])
      })

      it('a scope that names nobody reads nothing, not everyone', async () => {
        expect(await sleepHours({ ownerId: '22222222-2222-2222-2222-222222222222' })).toEqual([])
      })

      it('does not leak the scope into the next query on the same connection', async () => {
        // `max: 1`: the second query reuses the backend that just ran as OTHER_ID.
        await sleepHours({ ownerId: OTHER_ID })
        expect(await sleepHours()).toEqual([8])
        const { rows } = await runScoped(roPool, `SELECT current_setting('app.claude_ro_owner', true) AS owner`)
        expect(rows[0].owner).toBe(OWNER_ID)
      })

      it('does not leak the scope after a scoped query fails', async () => {
        await expect(runScoped(roPool, 'SELECT 1/0', { ownerId: OTHER_ID })).rejects.toThrow()
        expect(await sleepHours()).toEqual([8])
      })

      it('refuses a scope that is not a uuid without running anything', async () => {
        await expect(runScoped(roPool, 'SELECT 1', { ownerId: `${OTHER_ID}'; --` })).rejects.toThrow(/uuid/)
        expect(await sleepHours()).toEqual([8])
      })
    })

    /**
     * **The defect itself, pinned — without this the three cases above prove nothing.** They only
     * exercise `runScoped`, which did not exist before the fix, so they could never have run
     * against the broken path and could not have failed. This one drives the OLD shape — a plain
     * `pool.query` in autocommit, which is exactly what the route did — and shows the override
     * surviving into the next query on the same connection.
     *
     * It asserts the leak on purpose. If Postgres ever stops behaving this way the test fails
     * loudly, which is the right outcome: the wrapper's justification would have changed.
     */
    it('leaks without the wrapper — which is why the wrapper exists', async () => {
      const bare = new Pool({ connectionString: roUrl(), max: 1 })
      try {
        await bare.query(`SET app.claude_ro_owner = '${OTHER_ID}'`)
        const leaked = await bare.query(`SELECT current_setting('app.claude_ro_owner', true) AS owner`)
        expect(leaked.rows[0].owner, 'expected the unwrapped path to leak the override').toBe(OTHER_ID)

        // And the same connection, driven through `runScoped`, is back to the role's own scope.
        const scoped = await runScoped(bare, `SELECT current_setting('app.claude_ro_owner', true) AS owner`)
        expect(scoped.rows[0].owner).toBe(OWNER_ID)
      } finally {
        await bare.end()
      }
    })
  })
})
