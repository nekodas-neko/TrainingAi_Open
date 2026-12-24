/**
 * #5149: which program a phase or early-deload card was drawn for. Such a card changes the program named on
 * it and no other. The server puts the id on the proposal as the model makes it (`lib/coach/tools.ts`); a
 * card saved by an older version has none, and applies only to a program older than the card.
 */
import { and, eq, sql } from 'drizzle-orm'
import * as s from '@/lib/data/postgres/schema'
import type { CoachPatch } from '../patch'
import type { Db } from './types'

const signature = (changes: { field: string; from?: unknown; to?: unknown }[]) =>
  JSON.stringify(changes.map(c => [c.field, c.from ?? null, c.to ?? null]))

/** When this card, saved without a program id, was first stored in a conversation. The earliest of equal cards. */
async function cardDrawnAt(db: Db, userId: string, patch: CoachPatch): Promise<Date | null> {
  const { rows } = await db.execute(sql`
    SELECT m.created_at, part->'input'->'patch'->'changes' AS changes
      FROM coach_messages m
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.parts) = 'array' THEN m.parts ELSE '[]'::jsonb END) AS part
     WHERE m.user_id = ${userId}
       AND part->'input'->'patch'->>'domain' = ${patch.domain}
       AND part->'input'->'patch'->>'targetId' IS NULL
     ORDER BY m.created_at
  `)
  const wanted = signature(patch.changes)
  const card = (rows as { created_at: string | Date; changes: unknown }[])
    .find(r => Array.isArray(r.changes) && signature(r.changes) === wanted)
  return card ? new Date(card.created_at) : null
}

/** True when `patch` was not drawn for `activeProgramId`, or cannot be shown to have been. */
export async function drawnForAnotherProgram(db: Db, userId: string, patch: CoachPatch, activeProgramId: string): Promise<boolean> {
  if (patch.targetId) return patch.targetId !== activeProgramId
  const drawnAt = await cardDrawnAt(db, userId, patch)
  if (!drawnAt) return true
  const [program] = await db.select({ createdAt: s.programs.createdAt }).from(s.programs)
    .where(and(eq(s.programs.id, activeProgramId), eq(s.programs.userId, userId))).limit(1)
  return !program || program.createdAt >= drawnAt
}
