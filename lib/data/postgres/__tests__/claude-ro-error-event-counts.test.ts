/**
 * #5232: `claude_ro.error_event_counts` counts every account's faults without showing anything a
 * person stored. The views file is already applied to the test database.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Client, type Pool, type PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import { migrationTestLock } from './migration-test-lock'

const DATABASE_URL = process.env.DATABASE_URL
const canRun = !!DATABASE_URL && !/railway|rlwy\.net/i.test(DATABASE_URL)
const OWNER = randomUUID()
const OTHER = randomUUID()
// Three days of its own, so no other file's rows share a bucket.
const COUNTED = '2001-03-04T05:10:00Z'
const MASKED = '2001-03-05T05:10:00Z'

describe.skipIf(!canRun)('claude_ro.error_event_counts (#5232)', () => {
  let pool: Pool
  let client: PoolClient
  const lock = migrationTestLock(() => pool)

  const insert = (userId: string | null, url: string | null, at: string, source = 'server') => client.query(
    `INSERT INTO error_events (user_id, source, message, stack, url, user_agent, created_at)
     VALUES ($1, $2, 'made-up message', 'made-up stack', $3, 'made-up agent', $4)`,
    [userId, source, url, at])

  const counts = (at: string) => client.query<{ source: string; method: string | null; path: string | null; whose: string; faults: string }>(
    `SELECT source, method, path, whose, faults FROM claude_ro.error_event_counts
      WHERE hour = date_trunc('hour', $1::timestamptz) ORDER BY path, whose`, [at])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    // Another file drops and rebuilds the claude_ro schema.
    await lock.acquire()
    client = await pool.connect()
    for (const id of [OWNER, OTHER]) {
      await client.query('INSERT INTO users (id, email, name) VALUES ($1, $2, $3)', [id, `counts-5232-${id}@example.test`, 'Test Person'])
    }
    await client.query(`SELECT set_config('app.claude_ro_owner', $1, false)`, [OWNER])
  }, 60_000)

  afterAll(async () => {
    await client.query(`DELETE FROM error_events WHERE created_at < '2002-01-01'`)
    await client.query('DELETE FROM users WHERE id = ANY($1)', [[OWNER, OTHER]])
    await client.query('RESET app.claude_ro_owner')
    client.release(true)
    await lock.release()
  })

  it('exposes only the hour, source, method, path, whose and count', async () => {
    const { rows } = await client.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'claude_ro' AND table_name = 'error_event_counts' ORDER BY ordinal_position`)
    expect(rows.map(r => r.column_name)).toEqual(['hour', 'source', 'method', 'path', 'whose', 'faults'])
  })

  it('counts the owner\'s, another person\'s and nobody\'s faults apart', async () => {
    await insert(OWNER, 'GET /api/water-log', COUNTED)
    await insert(OWNER, 'GET /api/water-log?date=2001-03-04', COUNTED)
    await insert(OTHER, 'GET /api/water-log', COUNTED)
    await insert(null, 'GET /api/water-log', COUNTED)
    const { rows } = await counts(COUNTED)
    expect(rows).toEqual([
      { source: 'server', method: 'GET', path: '/api/water-log', whose: 'none', faults: '1' },
      { source: 'server', method: 'GET', path: '/api/water-log', whose: 'other', faults: '1' },
      { source: 'server', method: 'GET', path: '/api/water-log', whose: 'owner', faults: '2' },
    ])
  })

  it('masks every segment that is not a fixed word', async () => {
    const cases: [stored: string | null, path: string | null][] = [
      [`PATCH /api/workout-sessions/${randomUUID()}/timing`, '/api/workout-sessions/:x/timing'],
      ['DELETE /api/friends/12345', '/api/friends/:x'],
      ['https://app.example.test/more/pat@example.test?token=abc', '/more/:x'],
      ['/api/exercises/My%20knee%20hurts', '/api/exercises/:x'],
      ['pat felt unwell today', ':x'],
      ['GET /api/body-battery#stress', '/api/body-battery#stress'],
      ['GET /api/day-log#pat@example.test', '/api/day-log#:x'],
      ['oura:webhook', 'oura:webhook'],
      ['walking-plan settle', 'walking-plan settle'],
      [null, null],
    ]
    for (const [stored] of cases) await insert(null, stored, MASKED, 'client')
    const { rows } = await counts(MASKED)
    expect(rows.map(r => r.path).sort()).toEqual(cases.map(([, p]) => p).sort())
    expect(rows.map(r => r.path).join(' ')).not.toMatch(/pat@|unwell|12345|knee|token|example/)
  })

  it('shows a native app row as native and its masked api path, never the screen', async () => {
    const at = '2001-03-07T05:10:00Z'
    for (const url of [
      'native://Workouts?api=/api/workout-data',
      `native://PatsSecretScreen?api=/api/workout-sessions/${randomUUID()}/timing?token=abc`,
      'native://Home',
      'native://Home?api=pat felt unwell',
    ]) await insert(null, url, at, 'client')
    const { rows } = await counts(at)
    expect(rows.map(r => r.path).sort()).toEqual([
      'native', 'native?api=/api/workout-data', 'native?api=/api/workout-sessions/:x/timing', 'native?api=:x',
    ])
  })

  it('masks a method that is not one of the known ones', async () => {
    const at = '2001-03-06T05:10:00Z'
    await insert(null, 'PAT /api/water-log', at)
    const { rows } = await counts(at)
    expect(rows).toEqual([{ source: 'server', method: null, path: ':x/api/water-log', whose: 'none', faults: '1' }])
  })

  it('reads nothing on a connection with no owner set', async () => {
    const fresh = new Client({ connectionString: DATABASE_URL })
    await fresh.connect()
    try {
      const { rows } = await fresh.query('SELECT * FROM claude_ro.error_event_counts')
      expect(rows).toEqual([])
    } finally {
      await fresh.end()
    }
  })
})
