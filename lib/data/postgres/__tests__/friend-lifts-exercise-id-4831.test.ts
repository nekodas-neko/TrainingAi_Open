// #4831 — `GET /api/friends/[id]/lifts` carries the shared library id, against real rows.
//
//   · a friend gets library ids for library exercises;
//   · an exercise a user added (library row with `created_by`) and a record with no library row give null,
//     and the custom id appears nowhere in the body;
//   · a non-friend gets the same 404 as ever and no lifts.
//
// Runs only against a real Postgres. CI's "Tests" job sets DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL

const ME = '00000000-0000-4000-8000-000000004831'
const FRIEND = '00000000-0000-4000-8000-000000004832'
const STRANGER = '00000000-0000-4000-8000-000000004833'
const users = [ME, FRIEND, STRANGER]

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: ME } }) }))

describe.skipIf(!canRun)('friend lifts carry the library exercise id (#4831)', () => {
  let pool: import('pg').Pool
  let GET: typeof import('@/app/api/friends/[id]/lifts/route').GET
  let libId = '', customId = ''

  const call = async (id: string) => {
    const res = await GET(new Request(`http://x/api/friends/${id}/lifts`), { params: Promise.resolve({ id }) })
    return { status: res.status, text: await res.text() }
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    ;({ GET } = await import('@/app/api/friends/[id]/lifts/route'))
    pool = getPool()
    for (const id of users) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1,$2,'x','Australia/Brisbane', true)
         ON CONFLICT (id) DO NOTHING`, [id, `fl4831-${id}@example.com`])
    }
    await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1,$2,'accepted')`, [FRIEND, ME])
    libId = (await pool.query(
      `INSERT INTO exercise_library (name) VALUES ('Test Library Lift 4831') RETURNING id`)).rows[0].id
    customId = (await pool.query(
      `INSERT INTO exercise_library (name, created_by) VALUES ('Test Custom Lift 4831', $1) RETURNING id`, [FRIEND])).rows[0].id
    const rec = (name: string, exId: string | null, kg: number) => pool.query(
      `INSERT INTO personal_records (user_id, exercise_name, exercise_id, estimated_1rm) VALUES ($1,$2,$3,$4)`,
      [FRIEND, name, exId, kg])
    await rec('Test Library Lift 4831', libId, 100)
    await rec('Test Custom Lift 4831', customId, 60)
    await rec('Test Unmapped Lift 4831', null, 50)
  })

  afterAll(async () => {
    await pool.query(`DELETE FROM personal_records WHERE user_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1) OR addressee_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM exercise_library WHERE id = ANY($1)`, [[libId, customId]])
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [users])
  })

  it('gives a friend library ids, and null for a custom or unmapped exercise', async () => {
    const { status, text } = await call(FRIEND)
    expect(status).toBe(200)
    const byName = Object.fromEntries(JSON.parse(text).lifts.map((l: { exerciseName: string; exerciseId: string | null }) => [l.exerciseName, l.exerciseId]))
    expect(byName).toEqual({
      'Test Library Lift 4831': libId,
      'Test Custom Lift 4831': null,
      'Test Unmapped Lift 4831': null,
    })
    expect(text).not.toContain(customId)
  })

  it('gives a non-friend nothing', async () => {
    const { status, text } = await call(STRANGER)
    expect(status).toBe(404)
    expect(text).not.toContain(libId)
  })
})
