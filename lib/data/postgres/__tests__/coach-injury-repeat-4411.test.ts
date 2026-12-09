/**
 * #4411: a second Apply of the same injury-create proposal updated the row the first one made and
 * recorded the change twice. It is now refused as out of date, by the rule every other domain uses
 * (the stored value is not the proposal's `from`), with one injury row and one history row.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()

describe.skipIf(!canRun)('an injury create is refused on repeat (#4411)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4411-injury-${U}@example.com`, TZ])
  })

  const create = (extra: { id: string; field: string; from: unknown; to: unknown }[] = [], area = 'left shoulder') => ({
    domain: 'injury' as const, targetId: null,
    changes: [{ id: 'm', field: 'muscleName', from: null, to: area }, ...extra],
  })
  const run = (patch: ReturnType<typeof create>) => apply.applyCoachPatch(db, U, patch as never, patch.changes.map(c => c.id), TODAY, TZ)
  const rows = async () => (await pool.query(`SELECT severity, notes FROM injuries WHERE user_id = $1 AND deleted_at IS NULL`, [U])).rows
  const history = async () => (await pool.query(`SELECT id FROM coach_changes WHERE user_id = $1`, [U])).rows

  it('a repeat of a create that names only the area is refused as stale: one injury, one history row', async () => {
    expect(await run(create())).toMatchObject({ ok: true })
    const second = await run(create())
    expect(second).toMatchObject({ ok: false, reason: 'stale' })
    expect(second.ok === false && second.reason === 'stale' && second.drift).toEqual([
      { changeId: 'm', field: 'muscleName', expected: '—', actual: 'left shoulder' },
    ])
    expect(await rows()).toHaveLength(1)
    expect(await history()).toHaveLength(1)
  })

  it('a repeat that carries severity and a note is refused too, and the first values stand', async () => {
    const withValues = (severity: string, note: string) => create([
      { id: 's', field: 'severity', from: null, to: severity }, { id: 'n', field: 'notes', from: null, to: note },
    ])
    expect(await run(withValues('mild', 'Pinches overhead'))).toMatchObject({ ok: true })
    expect(await run(withValues('severe', 'Different note'))).toMatchObject({ ok: false, reason: 'stale' })
    expect(await rows()).toEqual([{ severity: 'mild', notes: 'Pinches overhead' }])
    expect(await history()).toHaveLength(1)
  })

  it('the route answers a repeat with the same 409 a stale goal change gets', async () => {
    const { vi } = await import('vitest')
    vi.resetModules()
    vi.doMock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
    const { POST } = await import('@/app/api/coach/apply/route')
    const send = () => POST(new Request('http://localhost/api/coach/apply', {
      method: 'POST', body: JSON.stringify({ patch: create(), acceptedChangeIds: ['m'] }),
    }))
    expect((await send()).status).toBe(200)
    const again = await send()
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ error: 'This suggestion is out of date', drift: [{ field: 'muscleName', actual: 'left shoulder' }] })
    vi.doUnmock('@/auth')
  })

  it('a change that names the stored area as `from` still updates the injury, and the area may differ in case', async () => {
    expect(await run(create([{ id: 's', field: 'severity', from: null, to: 'mild' }]))).toMatchObject({ ok: true })
    const update = {
      domain: 'injury' as const, targetId: null,
      changes: [
        { id: 'm', field: 'muscleName', from: 'Left Shoulder', to: 'left shoulder' },
        { id: 's', field: 'severity', from: 'mild', to: 'severe' },
      ],
    }
    expect(await run(update as never)).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ severity: 'severe', notes: null }])
    expect(await history()).toHaveLength(2)
  })

  it('six creates at once for one area: one lands, five are refused, one injury and one history row', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => run(create([{ id: 's', field: 'severity', from: null, to: 'mild' }]))))
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect(results.filter(r => !r.ok)).toEqual(Array.from({ length: 5 }, () => expect.objectContaining({ ok: false, reason: 'stale' })))
    expect(await rows()).toHaveLength(1)
    expect(await history()).toHaveLength(1)
  })
})
