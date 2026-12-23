/**
 * #4411: a second Apply of the same injury-create proposal updated the row the first one made and
 * recorded the change twice. An exact repeat (the stored injury already holds what the change would
 * write) is now refused as out of date, with one injury row and one history row; a change that differs
 * from what is stored still updates it, as it always did, and one that names its `from` is checked
 * against the stored values. Resolving an injury that is already recovered is a repeat too.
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

  const withValues = (severity: string, note: string, area = 'left shoulder') => create([
    { id: 's', field: 'severity', from: null, to: severity }, { id: 'n', field: 'notes', from: null, to: note },
  ], area)

  it('an exact repeat that carries severity and a note is refused too, and the first values stand', async () => {
    expect(await run(withValues('mild', 'Pinches overhead'))).toMatchObject({ ok: true })
    expect(await run(withValues('mild', 'Pinches overhead', ' LEFT shoulder '))).toMatchObject({ ok: false, reason: 'stale' })
    expect(await rows()).toEqual([{ severity: 'mild', notes: 'Pinches overhead' }])
    expect(await history()).toHaveLength(1)
  })

  it('a change with `from` null that differs from what is stored updates it, and adds to the note (#4452)', async () => {
    expect(await run(withValues('mild', 'Pinches overhead'))).toMatchObject({ ok: true })
    expect(await run(create([{ id: 's', field: 'severity', from: null, to: 'severe' }]))).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ severity: 'severe', notes: 'Pinches overhead' }])
    expect(await run(create([{ id: 'n', field: 'notes', from: null, to: 'Worse at night' }]))).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ severity: 'severe', notes: 'Pinches overhead. Also worse at night.' }])
    expect(await history()).toHaveLength(3)
  })

  it('a change that names a `from` that is not what is stored is refused', async () => {
    expect(await run(create([{ id: 's', field: 'severity', from: null, to: 'mild' }]))).toMatchObject({ ok: true })
    const wrong = { domain: 'injury' as const, targetId: null, changes: [
      { id: 'm', field: 'muscleName', from: null, to: 'left shoulder' }, { id: 's', field: 'severity', from: 'severe', to: 'moderate' },
    ] }
    expect(await run(wrong as never)).toMatchObject({ ok: false, reason: 'stale', drift: [{ field: 'severity', expected: 'severe', actual: 'mild' }] })
    expect(await rows()).toEqual([{ severity: 'mild', notes: null }])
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

  it('resolving an injury that is already recovered is a repeat: refused, one history row for the resolve', async () => {
    expect(await run(create())).toMatchObject({ ok: true })
    const id = (await pool.query(`SELECT id FROM injuries WHERE user_id = $1`, [U])).rows[0].id as string
    const resolve = () => run({ domain: 'injury' as const, targetId: id, changes: [{ id: 'r', field: 'resolved', from: false, to: true }] } as never)
    expect(await resolve()).toMatchObject({ ok: true })
    expect(await resolve()).toMatchObject({ ok: false, reason: 'stale', drift: [{ changeId: 'r', field: 'resolved', actual: 'true' }] })
    expect(await history()).toHaveLength(2)
  })

  it('six resolves at once: one lands, five are refused, one history row for the resolve', async () => {
    expect(await run(create())).toMatchObject({ ok: true })
    const id = (await pool.query(`SELECT id FROM injuries WHERE user_id = $1`, [U])).rows[0].id as string
    const results = await Promise.all(Array.from({ length: 6 }, () =>
      run({ domain: 'injury' as const, targetId: id, changes: [{ id: 'r', field: 'resolved', from: false, to: true }] } as never)))
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect(results.filter(r => !r.ok).every(r => !r.ok && r.reason === 'stale')).toBe(true)
    expect(await history()).toHaveLength(2)
  })

  // Review round 2: the preview and the apply use one predicate for the injury area.
  const previewOf = (patch: ReturnType<typeof create>) => apply.handlerFor('injury', TODAY, TZ).preview(db, U, patch as never)
  const seed = (area: string, severity: string, updated = 'now()') => pool.query(
    `INSERT INTO injuries (user_id, muscle_name, severity, started_date, updated_at) VALUES ($1,$2,$3,$4,${updated}) RETURNING id`, [U, area, severity, TODAY])

  it('a stored "Left Shoulder / mild" and an update with the area `from` null: no drift in the preview, and the apply is ok', async () => {
    await seed('Left Shoulder', 'mild')
    const patch = create([{ id: 's', field: 'severity', from: 'mild', to: 'severe' }], 'left shoulder')
    expect((await previewOf(patch)).drift).toEqual([])
    expect(await run(patch)).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ severity: 'severe', notes: null }])
  })

  it('an exact repeat is reported by the preview with the proposed area as `actual` (holds), and the apply refuses it', async () => {
    await seed('Left Shoulder', 'mild')
    const patch = create([{ id: 's', field: 'severity', from: null, to: 'mild' }], ' left SHOULDER ')
    expect((await previewOf(patch)).drift).toEqual([
      { changeId: 'm', field: 'muscleName', expected: '—', actual: ' left SHOULDER ' },
      { changeId: 's', field: 'severity', expected: '—', actual: 'mild' },
    ])
    expect(await run(patch)).toMatchObject({ ok: false, reason: 'stale' })
  })

  it('two active injuries for one area: the most recently updated one is the one looked up, every time', async () => {
    await seed('knee', 'mild', `now() - interval '2 days'`)
    const newer = (await seed('Knee', 'moderate', `now() - interval '1 day'`)).rows[0].id as string
    const patch = create([{ id: 's', field: 'severity', from: null, to: 'severe' }], 'knee')
    expect((await previewOf(patch)).target?.id).toBe(newer)
    expect(await run(patch)).toMatchObject({ ok: true })
    expect((await pool.query(`SELECT severity FROM injuries WHERE id = $1`, [newer])).rows[0].severity).toBe('severe')
  })

  it('"Knee", "knee" and "KNEE " at once leave one injury row and one history row', async () => {
    const results = await Promise.all(['Knee', 'knee', 'KNEE '].map(area => run(create([], area))))
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect(await rows()).toHaveLength(1)
    expect(await history()).toHaveLength(1)
  })

  it('six creates at once for one area: one lands, five are refused, one injury and one history row', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => run(create([{ id: 's', field: 'severity', from: null, to: 'mild' }]))))
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect(results.filter(r => !r.ok)).toEqual(Array.from({ length: 5 }, () => expect.objectContaining({ ok: false, reason: 'stale' })))
    expect(await rows()).toHaveLength(1)
    expect(await history()).toHaveLength(1)
  })
})
