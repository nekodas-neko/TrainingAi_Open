/**
 * #5029. A proposal marked as a correction replaces the stored note, and the card shows what is stored;
 * anything else is still added. Runs only against a real Postgres (DATABASE_URL). Made-up names and notes.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { withResolvedChanges, CoachPatchSchema, type CoachPatch } from '@/lib/coach/patch'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
const TODAY = '2026-12-01'

describe.skipIf(!canRun)('correcting a logged injury note (#5029)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    await pool.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [U, `q5029-${U}@example.invalid`])
  })
  beforeEach(async () => {
    await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
  })
  afterAll(async () => {
    if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U])
  })

  const log = async (notes: string | null, severity = 'severe') => (await pool.query(
    `INSERT INTO injuries (user_id, muscle_name, severity, notes, started_date) VALUES ($1,'shoulders',$2,$3,'2026-11-20') RETURNING id`,
    [U, severity, notes])).rows[0].id as string
  const rows = async () => (await pool.query(
    `SELECT notes, severity, resolved_date FROM injuries WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [U])).rows
  const proposal = (to: string, from: string | null, correction?: boolean): CoachPatch => CoachPatchSchema.parse({
    domain: 'injury', targetId: null,
    changes: [
      { id: 'c1', field: 'muscleName', from: null, to: 'shoulders' },
      { id: 'c2', field: 'notes', from, to, ...(correction && { correction }) },
    ],
  })
  const preview = async (patch: CoachPatch) => {
    const { previewPatch } = await import('@/lib/coach/consequences')
    const result = await previewPatch(db, U, patch, TODAY)
    return { ...result, said: result.consequences.map(c => c.text) }
  }
  const apply = async (patch: CoachPatch) => {
    const { applyCoachPatch } = await import('@/lib/coach/apply')
    return applyCoachPatch(db, U, patch, patch.changes.map(c => c.id), TODAY)
  }

  it('shows the old and the new note, says it replaces, and stores what it shows', async () => {
    await log('Right, hurts overhead')
    const patch = proposal('Left, hurts overhead', 'Right, hurts overhead', true)
    const card = await preview(patch)
    expect(card.drift).toEqual([])
    expect(card.shown).toEqual([{ changeId: 'c2', from: 'Right, hurts overhead', to: 'Left, hurts overhead' }])
    expect(card.said).toContain('This replaces the note. Note will read: Left, hurts overhead')
    expect(await apply(patch)).toMatchObject({ ok: true, summary: 'Updated your logged shoulders injury (severe). Note: Left, hurts overhead' })
    expect(await rows()).toEqual([{ notes: 'Left, hurts overhead', severity: 'severe', resolved_date: null }])
    // What the phone asks after a lost answer: the stored note is the proposed one.
    expect((await preview(patch)).drift).toMatchObject([{ changeId: 'c2', actual: 'Left, hurts overhead' }])
  })

  it('still adds without the mark, and the change row agrees with the line under it', async () => {
    await log('Right')
    const patch = proposal('Left', 'Right')
    const card = await preview(patch)
    expect(card.shown).toEqual([{ changeId: 'c2', from: 'Right', to: 'Right. Also left.' }])
    expect(card.said).toContain('Note will read: Right. Also left.')
    const done = await apply(patch)
    if (!done.ok) throw new Error('not applied')
    expect((await rows())[0].notes).toBe('Right. Also left.')
    const { rows: [record] } = await pool.query(`SELECT patch FROM coach_changes WHERE id = $1`, [done.changeId])
    expect(record.patch.changes[1]).toMatchObject({ from: 'Right', to: 'Right. Also left.' })
  })

  it('is out of date when a correction does not name the note it replaces', async () => {
    await log('Right')
    for (const patch of [proposal('Left', null, true), proposal('Left', 'Centre', true)]) {
      expect((await preview(patch)).drift).toMatchObject([{ field: 'notes', actual: 'Right' }])
      expect(await apply(patch)).toMatchObject({ ok: false, reason: 'stale' })
    }
    expect((await rows())[0].notes).toBe('Right')
  })

  it('can be undone', async () => {
    await log('Right')
    const done = await apply(proposal('Left', 'Right', true))
    if (!done.ok) throw new Error('not applied')
    const { undoCoachChange } = await import('@/lib/coach/apply')
    expect(await undoCoachChange(db, U, done.changeId)).toMatchObject({ ok: true })
    expect((await rows())[0].notes).toBe('Right')
  })

  it('does not log a new injury when the one the card would update was recovered elsewhere', async () => {
    const id = await log('Right')
    const added = proposal('Left', null)
    const card = await preview(added)
    expect(card.said).toContain('This updates your logged shoulders injury. Severity stays severe')
    // What Apply sends: the card's own patch, naming the injury it showed.
    const sent = withResolvedChanges(added, card.resolved, card.target?.id)
    expect(sent.targetId).toBe(id)
    const named = proposal('Left', 'Right', true)
    await pool.query(`UPDATE injuries SET resolved_date = '2026-11-30' WHERE id = $1`, [id])
    for (const patch of [sent, named]) expect(await apply(patch)).toMatchObject({ ok: false, reason: 'stale' })
    expect(await rows()).toHaveLength(1)
    // The card shown again says what it will now record, and that one applies.
    expect((await preview(added)).said).toContain('Recorded as moderate — change it in Health → Injuries if that is not right')
    expect(await apply(added)).toMatchObject({ ok: true })
    expect(await rows()).toHaveLength(2)
  })

  // Every card the preview offers without drift or refusal applies; one it calls out of date does not.
  const sent = async (patch: CoachPatch) => {
    const card = await preview(patch)
    return { card, out: await apply(withResolvedChanges(patch, card.resolved, card.target?.id)) }
  }
  const severity = (from: string | null, targetId: string | null = null): CoachPatch => CoachPatchSchema.parse({
    domain: 'injury', targetId,
    changes: [
      { id: 'c1', field: 'muscleName', from: null, to: 'shoulders' },
      { id: 'c2', field: 'severity', from, to: 'severe' },
    ],
  })
  const recover = (id: string) => pool.query(`UPDATE injuries SET resolved_date = '2026-11-30' WHERE id = $1`, [id])

  it('logs a new injury for someone with none, whatever `from` the model gave', async () => {
    const { card, out } = await sent(severity('mild'))
    expect(card.drift).toEqual([])
    expect(out).toMatchObject({ ok: true })
    expect(await rows()).toMatchObject([{ severity: 'severe' }])
  })

  it('logs a fresh injury of an area recovered before, whatever `from` the model gave', async () => {
    // Long ago with the same severity, and last week with another one or another note.
    for (const [date, patch] of [['2025-03-01', severity('mild')], ['2026-11-30', severity('moderate')], ['2026-11-30', proposal('Left', 'Centre')]] as const) {
      await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
      const id = await log('Right', 'mild')
      await pool.query(`UPDATE injuries SET resolved_date = $2 WHERE id = $1`, [id, date])
      const { card, out } = await sent(patch)
      expect(card.drift).toEqual([])
      expect(out).toMatchObject({ ok: true })
      expect(await rows()).toHaveLength(2)
    }
  })

  it('logs one again after the first was removed', async () => {
    const id = await log(null, 'mild')
    await pool.query(`UPDATE injuries SET deleted_at = now() WHERE id = $1`, [id])
    const { card, out } = await sent(severity('mild'))
    expect(card.drift).toEqual([])
    expect(out).toMatchObject({ ok: true })
    expect(await rows()).toMatchObject([{ severity: 'severe' }])
  })

  it('says on the preview what apply would refuse', async () => {
    const id = await log('Right', 'mild')
    await recover(id)
    for (const patch of [severity('mild'), severity('mild', id), proposal('Left', 'Right', true)]) {
      const { card, out } = await sent(patch)
      expect(card.drift).toMatchObject([{ field: 'muscleName', actual: '—' }])
      expect(out).toMatchObject({ ok: false, reason: 'stale' })
    }
    expect(await rows()).toHaveLength(1)
  })

  it('logs a new one when the model names a recovered injury for a fresh one, and says so', async () => {
    const id = await log('Right')
    await recover(id)
    const { card, out } = await sent(severity(null, id))
    expect(card.drift).toEqual([])
    expect(card.said).toContain('This logs a new injury. The earlier one is no longer active')
    expect(out).toMatchObject({ ok: true })
    expect(await rows()).toHaveLength(2)
  })

  it('refuses a correction with nothing to see in it', async () => {
    await log('Right')
    for (const to of ['', ' \u200b\u00ad ']) {
      const patch = proposal(to, 'Right', true)
      expect((await preview(patch)).refusal).toBe('The corrected note is empty')
      expect(await apply(patch)).toMatchObject({ ok: false, reason: 'invalid' })
    }
    expect((await rows())[0].notes).toBe('Right')
  })
})
