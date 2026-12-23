/**
 * #4452. One active injury per area: a second proposal there updates the first, the card says so, the
 * stored note is kept, and the text after applying says what the card said. Runs only against a real
 * Postgres (DATABASE_URL). Made-up names and notes.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { INJURY_NOTE_MAX, mergeInjuryNote } from '@trainingai/shared/injury-area'
import type { CoachPatch } from '@/lib/coach/patch'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
const TODAY = '2026-12-01'

describe('mergeInjuryNote', () => {
  it('keeps the stored note and adds the detail', () => {
    expect(mergeInjuryNote('Right, hurts overhead', 'Left')).toBe('Right, hurts overhead. Also left.')
    expect(mergeInjuryNote('Sore.', 'I felt it again!')).toBe('Sore. Also I felt it again!')
    expect(mergeInjuryNote('Right', 'AC joint')).toBe('Right. Also AC joint.')
    expect(mergeInjuryNote(null, 'Left')).toBe('Left')
  })

  it('does not double an "Also" the new detail starts with, and a repeat adds nothing', () => {
    for (const detail of ['Also left', 'Also, left.', 'also: Left', 'ALSO also left']) {
      const once = mergeInjuryNote('Right', detail)
      expect(once, detail).toBe('Right. Also left.')
      expect(mergeInjuryNote(once, detail), detail).toBe(once)
    }
    expect(mergeInjuryNote('Right', 'Also')).toBe('Right')
    // A word that only begins with those letters is kept.
    expect(mergeInjuryNote('Right', 'Alsoran strain')).toBe('Right. Also alsoran strain.')
    // The first note is stored as it was given.
    expect(mergeInjuryNote(null, 'Also left')).toBe('Also left')
  })

  it('adds nothing for a detail the note already says', () => {
    for (const again of ['Right, hurts overhead', 'right, hurts overhead.', '', undefined])
      expect(mergeInjuryNote('Right, hurts overhead', again), String(again)).toBe('Right, hurts overhead')
    expect(mergeInjuryNote('Right, hurts overhead. Also left.', 'Left')).toBe('Right, hurts overhead. Also left.')
  })

  it('takes a note written out in full with more after it', () => {
    expect(mergeInjuryNote('Right', 'Right, and now the left')).toBe('Right, and now the left')
    expect(mergeInjuryNote('Also left', 'Also left and stiff')).toBe('Also left and stiff')
    expect(mergeInjuryNote('Right', 'Rightly sore')).toBe('Right. Also rightly sore.')
  })

  it('does not read a word inside a sentence as already said', () => {
    expect(mergeInjuryNote('Nothing on the left', 'Left')).toBe('Nothing on the left. Also left.')
  })
})

describe.skipIf(!canRun)('a second injury in one area (#4452)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    await pool.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [U, `q4452b-${U}@example.invalid`])
  })
  beforeEach(async () => {
    await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
  })
  afterAll(async () => {
    if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U])
  })

  const proposal = (note?: string, severity?: 'mild' | 'severe'): CoachPatch => ({
    domain: 'injury', targetId: null,
    changes: [
      { id: 'c1', field: 'muscleName', from: null, to: 'shoulders' },
      ...(note === undefined ? [] : [{ id: 'c2', field: 'notes' as const, from: null, to: note }]),
      ...(severity ? [{ id: 'c3', field: 'severity' as const, from: null, to: severity }] : []),
    ],
  })
  const log = (notes: string, severity = 'severe', resolved: string | null = null) => pool.query(
    `INSERT INTO injuries (user_id, muscle_name, severity, notes, started_date, resolved_date) VALUES ($1,'shoulders',$2,$3,'2026-11-20',$4)`,
    [U, severity, notes, resolved])
  const rows = async () => (await pool.query(
    `SELECT notes, severity, resolved_date FROM injuries WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [U])).rows
  const preview = async (patch: CoachPatch) => {
    const { previewPatch } = await import('@/lib/coach/consequences')
    const result = await previewPatch(db, U, patch, TODAY)
    return { ...result, said: result.consequences.map(c => c.text) }
  }
  const apply = async (patch: CoachPatch, ids = patch.changes.map(c => c.id)) => {
    const { applyCoachPatch } = await import('@/lib/coach/apply')
    return applyCoachPatch(db, U, patch, ids, TODAY)
  }
  const undo = async (changeId: string) => {
    const { undoCoachChange } = await import('@/lib/coach/apply')
    return undoCoachChange(db, U, changeId)
  }

  it('says it updates the logged one, keeps its note and severity, and says the same after applying', async () => {
    await log('Right, hurts overhead')
    const card = await preview(proposal('Left'))
    expect(card.said).toContain('This updates your logged shoulders injury. Severity stays severe')
    expect(card.said).toContain('Note will read: Right, hurts overhead. Also left.')
    expect(card.said.join(' ')).not.toContain('Recorded as')
    expect(card.drift).toEqual([])

    const done = await apply(proposal('Left'))
    expect(done).toMatchObject({ ok: true, summary: 'Updated your logged shoulders injury (severe). Note: Right, hurts overhead. Also left.' })
    expect(await rows()).toMatchObject([{ notes: 'Right, hurts overhead. Also left.', severity: 'severe' }])

    // Asked again after a lost answer, every row of the change reads as already held.
    const again = await preview(proposal('Left'))
    expect(again.drift.map(d => [d.field, d.actual])).toEqual([['muscleName', 'shoulders'], ['notes', 'Left']])

    expect(await undo((done as { changeId: string }).changeId)).toMatchObject({ ok: true })
    expect(await rows()).toMatchObject([{ notes: 'Right, hurts overhead', severity: 'severe' }])
  })

  it('writes nothing twice for the same side again', async () => {
    await log('Left')
    expect((await preview(proposal('Left'))).drift.length).toBeGreaterThan(0)
    expect(await apply(proposal('Left'))).toMatchObject({ ok: false, reason: 'stale' })
    // With a new severity it is an update: the note stays as it is, and Undo still works.
    const done = await apply(proposal('left', 'mild'))
    expect(done).toMatchObject({ ok: true, summary: 'Updated your logged shoulders injury (mild). Note: Left' })
    expect((await preview(proposal('Left', 'mild'))).said).toContain('Note will read: Left')
    expect(await undo((done as { changeId: string }).changeId)).toMatchObject({ ok: true })
    expect(await rows()).toMatchObject([{ notes: 'Left', severity: 'severe' }])
  })

  it('names the new severity when the proposal gives one', async () => {
    await log('Right')
    const card = await preview(proposal('Left', 'mild'))
    expect(card.said).toContain('This updates your logged shoulders injury: severity goes from severe to mild')
    expect(await apply(proposal('Left', 'mild'))).toMatchObject({ ok: true })
    expect(await rows()).toMatchObject([{ notes: 'Right. Also left.', severity: 'mild' }])
  })

  it('says when a longer note does not fit, and cuts nothing', async () => {
    const full = 'x'.repeat(INJURY_NOTE_MAX - 10)
    await log(full)
    const long = proposal('a detail longer than the room left', 'mild')
    const card = await preview(long)
    expect(card.refusal).toContain('does not fit')
    expect(card.said.join(' ')).toContain('This cannot be applied')
    expect(await apply(long)).toMatchObject({ ok: false, reason: 'invalid' })
    expect(await rows()).toMatchObject([{ notes: full, severity: 'severe' }])
    // With the note left off, the rest applies.
    expect(await apply(long, ['c1', 'c3'])).toMatchObject({ ok: true })
    expect(await rows()).toMatchObject([{ notes: full, severity: 'mild' }])
  })

  it('logs a new injury beside a recovered one', async () => {
    await log('Right', 'severe', '2026-11-25')
    const card = await preview(proposal('Left'))
    expect(card.said.join(' ')).not.toContain('This updates')
    expect(card.said.join(' ')).toContain('Recorded as moderate')
    expect(await apply(proposal('Left'))).toMatchObject({ ok: true, summary: 'Logged shoulders injury (moderate)' })
    expect(await rows()).toMatchObject([{ notes: 'Right' }, { notes: 'Left', resolved_date: null }])
  })

  it('keeps both details when two cards wait at once, and a second look says what will happen', async () => {
    const [right, left] = [proposal('Right', 'severe'), proposal('Left')]
    expect((await preview(left)).said.join(' ')).toContain('Recorded as moderate')
    expect(await apply(right)).toMatchObject({ ok: true })
    const second = await preview(left)
    expect(second.said).toContain('This updates your logged shoulders injury. Severity stays severe')
    expect(second.said).toContain('Note will read: Right. Also left.')
    expect(await apply(left)).toMatchObject({ ok: true, summary: 'Updated your logged shoulders injury (severe). Note: Right. Also left.' })
    expect(await rows()).toMatchObject([{ notes: 'Right. Also left.', severity: 'severe' }])
  })
})
