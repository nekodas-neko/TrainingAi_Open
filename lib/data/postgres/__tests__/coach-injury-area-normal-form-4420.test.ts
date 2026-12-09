/**
 * #4420 item 2: "Left  shoulder" and "Left shoulder" were two injuries, and an area was stored exactly as
 * typed. One normal form (trimmed, single inner spaces) is now used to store a new area and to match every
 * area; rows already stored are matched through it and are not rewritten. The preview and the apply find
 * the injury through the same match.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()

describe.skipIf(!canRun)('one normal form for an injury area (#4420)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let preview: typeof import('@/lib/coach/consequences')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    preview = await import('@/lib/coach/consequences')
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4420-area-${U}@example.com`, TZ])
  })

  const patch = (area: string, extra: { id: string; field: string; from: unknown; to: unknown }[] = []) => ({
    domain: 'injury' as const, targetId: null,
    changes: [{ id: 'm', field: 'muscleName', from: null, to: area }, ...extra],
  })
  const run = (p: ReturnType<typeof patch>) => apply.applyCoachPatch(db, U, p as never, p.changes.map(c => c.id), TODAY, TZ)
  const rows = async () => (await pool.query(`SELECT muscle_name, severity FROM injuries WHERE user_id = $1 AND deleted_at IS NULL ORDER BY muscle_name`, [U])).rows
  const history = async () => (await pool.query(`SELECT id FROM coach_changes WHERE user_id = $1`, [U])).rows
  const sev = (to: string) => [{ id: 's', field: 'severity', from: null, to }]

  it('"Left  shoulder" updates a stored "Left shoulder" instead of making a second injury', async () => {
    expect(await run(patch('Left shoulder', sev('mild')))).toMatchObject({ ok: true })
    expect(await run(patch('Left  shoulder', sev('severe')))).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ muscle_name: 'Left shoulder', severity: 'severe' }])
    expect(await history()).toHaveLength(2)
  })

  it('a stored "Left  shoulder " (typed before this change) is matched and is not rewritten', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'Left  shoulder ','mild','2026-11-01')`, [U])
    expect(await run(patch('left shoulder', sev('severe')))).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ muscle_name: 'Left  shoulder ', severity: 'severe' }])
  })

  it('an exact repeat that differs only in inner spacing is refused as a repeat', async () => {
    expect(await run(patch('Left shoulder', sev('mild')))).toMatchObject({ ok: true })
    expect(await run(patch('Left   shoulder', sev('mild')))).toMatchObject({ ok: false, reason: 'stale' })
    expect(await rows()).toHaveLength(1)
    expect(await history()).toHaveLength(1)
  })

  it('a new area is stored in the normal form (trimmed, single inner spaces), keeping the person\'s case', async () => {
    expect(await run(patch('  Left \t  shoulder  '))).toMatchObject({ ok: true })
    expect(await rows()).toEqual([{ muscle_name: 'Left shoulder', severity: 'moderate' }])
  })

  it('three spellings of one area at once leave one row and one history row', async () => {
    const results = await Promise.all([
      run(patch('Left shoulder')), run(patch('Left  shoulder')), run(patch(' left   SHOULDER ')),
    ])
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect(await rows()).toHaveLength(1)
    expect(await history()).toHaveLength(1)
  })

  it('the preview finds the same stored injury the apply would, and reports no drift for an update', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'Left shoulder','mild','2026-11-01')`, [U])
    const p = patch('Left  shoulder', [{ id: 's', field: 'severity', from: null, to: 'severe' }])
    const out = await preview.previewPatch(db, U, p as never, TODAY, TZ)
    expect(out.target?.id).toBeTruthy()
    expect(out.drift).toEqual([])
    const repeat = await preview.previewPatch(db, U, patch('Left  shoulder', [{ id: 's', field: 'severity', from: null, to: 'mild' }]) as never, TODAY, TZ)
    expect(repeat.drift).toContainEqual(expect.objectContaining({ field: 'muscleName', actual: 'Left  shoulder' }))
    expect(await run(patch('Left  shoulder', sev('mild')))).toMatchObject({ ok: false, reason: 'stale' })
  })
})
