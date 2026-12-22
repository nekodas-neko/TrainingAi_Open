// #4943 — the server's explicit answer about the relationships a phone holds trainer notes for. Real
// Postgres, made-up accounts, the real route and slice; only the session and the rate limiter are
// stubbed. The phone deletes on `ended` alone, so every "not ended" case is pinned here too.
//
// Runs only against a real local dev Postgres, like its siblings: skips where there is no DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const canRun = !!process.env.DATABASE_URL

const TRAINER = '00000000-0000-4000-8000-000000e94301'
const TRAINEE = '00000000-0000-4000-8000-000000e94302'
const OTHER_A = '00000000-0000-4000-8000-000000e94303'
const OTHER_B = '00000000-0000-4000-8000-000000e94304'
const GONE = '00000000-0000-4000-8000-000000e94305'
const ALL = [TRAINER, TRAINEE, OTHER_A, OTHER_B, GONE]
const UNKNOWN = '10000000-0000-4000-8000-000000e943ff'

const { state } = vi.hoisted(() => ({ state: { user: null as string | null, limited: false } }))
vi.mock('@/auth', () => ({
  auth: vi.fn(async () => (state.user ? { user: { id: state.user, timezone: 'Australia/Brisbane' } } : null)),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => !state.limited }))

describe.skipIf(!canRun)('held trainer relationships (#4943)', () => {
  let pool: import('pg').Pool
  const wipe = () => pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ALL])
  const seedUser = (id: string) => pool.query(
    `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
    [id, `held-4943-${id.slice(-4)}@example.com`])
  async function relate(trainer: string, trainee: string, status: string) {
    const { rows } = await pool.query(
      `INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, $3) RETURNING id`, [trainer, trainee, status])
    return rows[0].id as string
  }
  const call = async (relationships: unknown) => {
    const { POST } = await import('@/app/api/trainer/relationships/held/route')
    return POST(new Request('http://t/api/trainer/relationships/held', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ relationships }),
    }))
  }
  const ask = async (id: string, otherUserId: string | null = TRAINEE) => {
    const res = await call([{ id, otherUserId }])
    expect(res.status).toBe(200)
    return (await res.json()).relationships[0] as { id: string; state: string; since: string | null }
  }
  const patch = async (id: string, as: string, action: 'accept' | 'revoke') => {
    state.user = as
    const { PATCH } = await import('@/app/api/trainer/relationships/[id]/route')
    const res = await PATCH(new Request(`http://t/api/trainer/relationships/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
    }), { params: Promise.resolve({ id }) })
    expect(res.status).toBe(200)
    state.user = TRAINER
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await wipe()
  })
  afterAll(async () => { if (canRun) await wipe() })
  beforeEach(async () => {
    state.limited = false
    for (const id of ALL) await seedUser(id)
    await pool.query(`DELETE FROM trainer_relationships WHERE trainer_id = ANY($1::uuid[]) OR trainee_id = ANY($1::uuid[])`, [ALL])
    state.user = TRAINER
  })

  it('answers active, with the moment of acceptance, for an accepted relationship', async () => {
    const id = await relate(TRAINER, TRAINEE, 'pending')
    await patch(id, TRAINEE, 'accept')
    const { rows } = await pool.query(`SELECT updated_at FROM trainer_relationships WHERE id = $1`, [id])
    expect(await ask(id)).toEqual({ id, state: 'active', since: rows[0].updated_at.toISOString() })
  })

  it('answers ended when the trainee revokes, and when the trainer revokes elsewhere', async () => {
    for (const by of [TRAINEE, TRAINER]) {
      await pool.query(`DELETE FROM trainer_relationships WHERE trainer_id = $1`, [TRAINER])
      const id = await relate(TRAINER, TRAINEE, 'accepted')
      await patch(id, by, 'revoke')
      expect(await ask(id)).toEqual({ id, state: 'ended', since: null })
    }
  })

  it('answers ended for a pair that was revoked and asked again but not yet accepted', async () => {
    const id = await relate(TRAINER, TRAINEE, 'pending')
    expect((await ask(id)).state).toBe('ended')
  })

  // An accepted row's `updated_at` is its accepted time, and a later one makes phones delete that trainee's notes.
  it('has no trigger on the table that could move updated_at', async () => {
    const { rows } = await pool.query(
      `SELECT tgname FROM pg_trigger WHERE tgrelid = 'trainer_relationships'::regclass AND NOT tgisinternal`)
    expect(rows).toEqual([])
  })

  it('gives a later since after a revoke and re-accept of the same row', async () => {
    const id = await relate(TRAINER, TRAINEE, 'accepted')
    await pool.query(`UPDATE trainer_relationships SET updated_at = now() - interval '30 days' WHERE id = $1`, [id])
    const first = (await ask(id)).since!
    await pool.query(`UPDATE trainer_relationships SET status = 'pending' WHERE id = $1`, [id])
    await patch(id, TRAINEE, 'accept')
    expect(Date.parse((await ask(id)).since!)).toBeGreaterThan(Date.parse(first))
  })

  it('answers ended once the other account is deleted, and only when the phone names it', async () => {
    const id = await relate(TRAINER, GONE, 'accepted')
    await pool.query(`DELETE FROM users WHERE id = $1`, [GONE])
    expect((await ask(id, GONE)).state).toBe('ended')
    expect((await ask(id, null)).state).toBe('active')
  })

  it('does not call a missing id ended while the other account exists', async () => {
    expect(await ask(UNKNOWN)).toEqual({ id: UNKNOWN, state: 'active', since: null })
  })

  it("answers another pair's relationship id exactly like an unknown one, whatever its status", async () => {
    for (const status of ['pending', 'accepted', 'revoked']) {
      await pool.query(`DELETE FROM trainer_relationships WHERE trainer_id = $1`, [OTHER_A])
      const theirs = await relate(OTHER_A, OTHER_B, status)
      for (const other of [null, OTHER_B, GONE]) {
        const { id: _a, ...real } = await ask(theirs, other)
        const { id: _b, ...unknown } = await ask(UNKNOWN, other)
        expect(real).toEqual(unknown)
      }
    }
  })

  it('answers every id asked, once', async () => {
    const id = await relate(TRAINER, TRAINEE, 'accepted')
    const res = await call([{ id, otherUserId: TRAINEE }, { id: UNKNOWN, otherUserId: null }, { id, otherUserId: TRAINEE }])
    const body = await res.json()
    expect(body.userId).toBe(TRAINER)
    expect(body.relationships.map((r: { id: string }) => r.id).sort()).toEqual([id, UNKNOWN].sort())
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('errors, with no list, when the signed-in account is not there', async () => {
    state.user = '00000000-0000-4000-8000-000000e943aa'
    const res = await call([{ id: UNKNOWN, otherUserId: TRAINEE }])
    expect(res.status).toBe(500)
    expect((await res.json()).relationships).toBeUndefined()
  })

  it('refuses the signed-out, the rate limited, bad bodies and more than 200 ids', async () => {
    const one = { id: UNKNOWN, otherUserId: null }
    expect((await call([{ id: 'nope', otherUserId: null }])).status).toBe(400)
    expect((await call([])).status).toBe(400)
    expect((await call([{ ...one, extra: 1 }])).status).toBe(400)
    expect((await call(Array.from({ length: 201 }, () => one))).status).toBe(400)
    expect((await call(Array.from({ length: 200 }, () => one))).status).toBe(200)
    state.limited = true
    expect((await call([one])).status).toBe(429)
    state.user = null
    expect((await call([one])).status).toBe(401)
  })
})

// The other half of the same guard, needing no database: a new writer of this table has to be looked at, because
// touching an accepted row deletes trainers' notes.
describe('writers of trainer_relationships (#4943)', () => {
  const root = join(__dirname, '../../../..')
  const sources = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) return ['node_modules', '__tests__', '__check_fixture__', '.next'].includes(entry.name) ? [] : sources(path)
    return /\.(ts|tsx|js|mjs|sql)$/.test(entry.name) ? [path] : []
  })

  it('updates it only in the request, accept and revoke functions', () => {
    const writes = /\bupdate\(\s*(?:s\.)?trainerRelationships\b|\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?"?trainer_relationships\b/gi
    const found = ['app', 'lib', 'scripts', 'packages/shared/src'].flatMap(sources).flatMap(path => {
      const text = readFileSync(join(root, path), 'utf8')
      return [...text.matchAll(writes)].map(match => {
        const name = [...text.slice(0, match.index).matchAll(/\bfunction (\w+)/g)].at(-1)?.[1]
        return `${path}:${name}`
      })
    })
    const slice = 'lib/data/postgres/slices/trainer.ts'
    expect(found.sort()).toEqual([
      `${slice}:acceptTrainer`, `${slice}:requestTrainee`, `${slice}:revokeTrainerRelationship`,
    ])
  })
})
