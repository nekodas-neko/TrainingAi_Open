import { describe, it, expect } from 'vitest'

// #5301: sessions per cycle moves nothing on an automatic program, so the Coach's periodisation change
// refuses it there, in code. Real rows, one transaction rolled back. Made-up names. Needs DATABASE_URL.
const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000053011'
const PROGRAM = '00000000-0000-4000-8000-000000053012'
const SET = '00000000-0000-4000-8000-000000053013'
const ROLLBACK = new Error('rollback')

type Ctx = {
  preview: (changes: never[]) => Promise<import('@/lib/coach/domains/types').PreviewResult>
  apply: (changes: never[]) => Promise<import('@/lib/coach/domains/types').HandlerApplyResult>
  row: () => Promise<Record<string, unknown>>
}

async function withProgram(mode: string, body: (ctx: Ctx) => Promise<void>) {
  const { getDb } = await import('@/lib/data/postgres/client')
  const { sql } = await import('drizzle-orm')
  const { programPhaseHandler: h } = await import('@/lib/coach/domains/program-phase')
  await getDb().transaction(async tx => {
    const db = tx as unknown as import('@/lib/coach/domains/types').Db
    await tx.execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${USER}, 'cycle-5301@example.com', 'x', 'Australia/Brisbane')`)
    await tx.execute(sql`INSERT INTO phase_sets (id, user_id, name) VALUES (${SET}, ${USER}, 'Block')`)
    await tx.execute(sql`INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle)
      VALUES (${PROGRAM}, ${USER}, 'Iron Block', true, ${mode}, ${SET}, 4)`)
    const patch = (changes: never[]) => ({ domain: 'program_phase', targetId: PROGRAM, changes }) as never
    await body({
      preview: changes => h.preview(db, USER, patch(changes)),
      apply: changes => h.apply(db, USER, patch(changes), changes),
      row: async () => (await tx.execute(sql`SELECT phase_mode, sessions_per_cycle FROM programs WHERE id = ${PROGRAM}`)).rows[0],
    })
    throw ROLLBACK
  }).catch(err => { if (err !== ROLLBACK) throw err })
}

const change = (field: string, from: unknown, to: unknown) => ({ id: field, field, from, to }) as never
const cycle = change('sessionsPerCycle', 4, 3)

describe.skipIf(!canRun)('sessions per cycle on an automatic program (#5301)', () => {
  it('is refused, says what moves the phase, and writes nothing', async () => {
    const { AUTOMATIC_CYCLE_REFUSAL } = await import('@/lib/coach/domains/program-phase')
    expect(AUTOMATIC_CYCLE_REFUSAL).toMatch(/own count of workouts/)
    await withProgram('automatic', async ({ preview, apply, row }) => {
      const shown = await preview([cycle])
      expect(shown.refusal).toBe(AUTOMATIC_CYCLE_REFUSAL)
      // The native card draws consequences only, so the sentence is one.
      expect(shown.consequences).toEqual([{ kind: 'warn', text: AUTOMATIC_CYCLE_REFUSAL }])
      expect(await apply([cycle])).toEqual({ ok: false, reason: 'invalid', detail: AUTOMATIC_CYCLE_REFUSAL })
      expect(await row()).toEqual({ phase_mode: 'automatic', sessions_per_cycle: 4 })
    })
  })

  it('is refused when the same change makes the program automatic', async () => {
    await withProgram('manual', async ({ preview, apply, row }) => {
      const changes = [change('phaseMode', 'manual', 'automatic'), cycle]
      const shown = await preview(changes)
      expect(shown.refusal).toContain('Switch off Sessions per cycle to apply the rest.')
      expect(shown.consequences).toEqual([{ kind: 'warn', text: shown.refusal }])
      expect(await apply(changes)).toMatchObject({ ok: false, reason: 'invalid' })
      expect(await row()).toEqual({ phase_mode: 'manual', sessions_per_cycle: 4 })
    })
  })

  it.each([
    ['a manual program', 'manual', [cycle]],
    ['a change that takes the program off automatic', 'automatic', [change('phaseMode', 'automatic', 'manual'), cycle]],
  ])('stays as it was for %s', async (_, mode, changes) => {
    await withProgram(mode, async ({ preview, apply, row }) => {
      expect((await preview(changes)).refusal).toBeUndefined()
      expect((await apply(changes)).ok).toBe(true)
      expect((await row()).sessions_per_cycle).toBe(3)
    })
  })
})
