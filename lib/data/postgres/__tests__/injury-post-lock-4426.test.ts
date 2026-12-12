/**
 * #4426 fix round, against a real Postgres: `POST /api/injuries` takes the SAME area lock as the Coach
 * (`lockInjuryAreaKey`, one helper), so (1) a POST for an area whose lock another connection holds waits for
 * it, and goes on when it is released; (2) one that waits past the bounded wait answers 503 "busy" with the
 * driver's real, wrapped error (a mocked bare `{ code }` hid that this was a 500). Runs only with DATABASE_URL.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: 'Australia/Brisbane' } }) }))

describe.skipIf(!canRun)('POST /api/injuries and the Coach share one area lock (#4426)', () => {
  let pool: import('pg').Pool
  let POST: typeof import('@/app/api/injuries/route').POST
  let hold: (area: string) => Promise<() => Promise<void>>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    ;({ POST } = await import('@/app/api/injuries/route'))
    const { lockInjuryAreaKey, injuryAreaKeySql } = await import('@/lib/coach/domains/injury')
    // Held as the Coach holds it: through the helper, in a transaction on its own connection.
    hold = async (area) => {
      let release!: () => void
      let held!: () => void
      const heldP = new Promise<void>(r => { held = r })
      const done = client.getDb().transaction(async tx => {
        await lockInjuryAreaKey(tx as never, U, injuryAreaKeySql(area))
        held()
        await new Promise<void>(r => { release = r })
      })
      await heldP
      return async () => { release(); await done }
    }
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [U, `q4426-lock-${U}@example.com`])
  })

  const post = (body: unknown) => POST(new Request('http://localhost/api/injuries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) as never)
  const count = async () => Number((await pool.query(`SELECT count(*) AS n FROM injuries WHERE user_id = $1`, [U])).rows[0].n)

  it('waits for a Coach-held lock of the same area (spelled differently), then writes', async () => {
    const release = await hold('upper  back')
    let settled = false
    const p = post({ muscleName: 'Upper back ', severity: 'mild' }).then(r => { settled = true; return r })
    await new Promise(r => setTimeout(r, 600))
    expect(settled).toBe(false)
    expect(await count()).toBe(0)
    await release()
    const res = await p
    expect(res.status).toBe(201)
    expect(await count()).toBe(1)
  }, 20_000)

  it('a lock another connection holds past the wait is a 503 busy, nothing written', async () => {
    const release = await hold('calf')
    try {
      const res = await post({ muscleName: 'Calf', severity: 'mild' })
      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({ busy: true })
      expect(await count()).toBe(0)
    } finally { await release() }
  }, 30_000)

  it('another area is not held up by it', async () => {
    const release = await hold('calf')
    try {
      expect((await post({ muscleName: 'Wrist', severity: 'mild' })).status).toBe(201)
    } finally { await release() }
  }, 20_000)
})
