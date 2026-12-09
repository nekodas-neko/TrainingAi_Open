import type { UIMessage } from 'ai'
import { applyDelta, COACH_TURN_MAX_MESSAGES, type CoachDelta } from '@trainingai/shared/coach/delta'
import type { getDb } from '@/lib/data/postgres/client'
import { loadThreadState, ThreadBusyError } from '@/lib/coach/threads'

type Db = ReturnType<typeof getDb>

export type TurnMessages =
  | { ok: true; messages: UIMessage[] }
  /** The saved thread is not the copy the phone built its delta on, or is not this user's. */
  | { ok: false; reason: 'mismatch' | 'too_long' }

/**
 * #4408: the conversation a turn is about, whole, from a delta (`CoachDeltaSchema`) laid over the saved
 * thread. The result is what the phone holds, which is what it has always sent in full, so everything
 * after this point (the dangling-widget close, the "same turn" boundary the chart check reads, the
 * 60-message cap) sees the same messages as before.
 *
 * Refuses rather than guesses: a thread that is not this user's, one that is gone, a different message
 * count and a different revision all answer `mismatch`, and the phone sends the full history.
 */
export async function resolveTurnMessages(db: Db, userId: string, delta: CoachDelta): Promise<TurnMessages> {
  let saved
  try {
    saved = await loadThreadState(db, userId, delta.threadId)
  } catch (error) {
    // Saves landing back to back: the phone's copy is moving, so this is a mismatch (it sends it all).
    if (error instanceof ThreadBusyError) return { ok: false, reason: 'mismatch' }
    throw error
  }
  if (!saved || saved.revision !== delta.base.revision || saved.messages.length !== delta.base.count) {
    return { ok: false, reason: 'mismatch' }
  }
  const messages = applyDelta(saved.messages, delta)
  if (messages.length > COACH_TURN_MAX_MESSAGES) return { ok: false, reason: 'too_long' }
  // Saved rows carry no id (the phone's ids are not stored); the model input never reads one.
  return { ok: true, messages: messages.map((m, i) => ({ id: `saved-${i}`, role: m.role, parts: m.parts }) as UIMessage) }
}
