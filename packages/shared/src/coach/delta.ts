import { z } from 'zod';

/**
 * #4408: a Coach turn (and a history save) sends what the server does not hold yet, not the whole
 * conversation. The one definition of that, read by the route, `saveThread` and the phone.
 *
 * The server is the record of a saved thread; the phone is the only holder of what is not saved yet.
 * So a delta is never "the new messages" alone: it names which saved copy it was cut against (the
 * message count and a revision), carries every earlier message that changed since (an answered card
 * is a changed message), and says how long the conversation is now (a retry cuts it short). A server
 * whose copy is not the one named refuses it, and the phone sends the full history instead.
 */

/** A conversation the Coach takes in one turn. Mirrors the cap `/api/coach` has always applied. */
export const COACH_TURN_MAX_MESSAGES = 60;
/** What a thread may hold on save. */
export const COACH_SAVE_MAX_MESSAGES = 120;

/** The same message shape the history save has always taken: no id, which only the phone uses. */
export const DeltaMessageSchema = z
  .object({ role: z.string().min(1).max(20), parts: z.array(z.unknown()).max(80) })
  .strict();
export type DeltaMessage = z.infer<typeof DeltaMessageSchema>;

export const ThreadBaseSchema = z
  .object({
    /** How many messages the phone believes the server holds for this thread. */
    count: z.int().min(0).max(COACH_SAVE_MAX_MESSAGES),
    /** The thread's revision the server last told the phone (`threads.updatedAt`, as an ISO string). */
    revision: z.string().min(1).max(40),
  })
  .strict();

export const CoachDeltaSchema = z
  .object({
    threadId: z.uuid(),
    base: ThreadBaseSchema,
    /** How many messages the conversation has now. Shorter than `base.count` after a retry. */
    length: z.int().min(1).max(COACH_SAVE_MAX_MESSAGES),
    /** Messages inside the saved part that differ from the saved copy, by position. */
    changed: z
      .array(z.object({ index: z.int().min(0).max(COACH_SAVE_MAX_MESSAGES - 1), message: DeltaMessageSchema }).strict())
      .max(COACH_SAVE_MAX_MESSAGES),
    /** Every message from position `base.count` on. */
    append: z.array(DeltaMessageSchema).max(COACH_SAVE_MAX_MESSAGES),
  })
  .strict()
  .superRefine((delta, ctx) => {
    const kept = Math.min(delta.base.count, delta.length);
    const expectedAppend = Math.max(0, delta.length - delta.base.count);
    if (delta.append.length !== expectedAppend) {
      ctx.addIssue({ code: 'custom', message: 'append does not match length', path: ['append'] });
    }
    const seen = new Set<number>();
    for (const [i, change] of delta.changed.entries()) {
      if (change.index >= kept || seen.has(change.index)) {
        ctx.addIssue({ code: 'custom', message: 'changed index is outside the saved part', path: ['changed', i, 'index'] });
      }
      seen.add(change.index);
    }
  });
export type CoachDelta = z.infer<typeof CoachDeltaSchema>;

/** The server's answer when its copy is not the one a delta was cut against. */
export const THREAD_MISMATCH = 'coach_thread_mismatch';

/** The server's answer when a save would take one conversation over its size ceiling (#4991). Shown as it is. */
export const THREAD_FULL = 'This conversation is too long to save. Start a new chat.';

/** What the phone holds of the server's copy: its revision and one fingerprint per saved message. */
export type ServerCopy = { threadId: string; revision: string; fingerprints: string[] };

type PlainMessage = { role: string; parts: unknown[] };

/** What identifies a message's content. Id and metadata are the phone's own and never stored. */
export function messageFingerprint(message: PlainMessage): string {
  return JSON.stringify({ role: message.role, parts: message.parts });
}

const plain = (message: PlainMessage): DeltaMessage => ({ role: message.role, parts: message.parts });

/** What the phone sends now, cut against the copy it knows the server holds. */
export function buildDelta(messages: readonly PlainMessage[], held: ServerCopy): CoachDelta {
  const kept = Math.min(held.fingerprints.length, messages.length);
  const changed: CoachDelta['changed'] = [];
  for (let index = 0; index < kept; index++) {
    if (messageFingerprint(messages[index]) !== held.fingerprints[index]) {
      changed.push({ index, message: plain(messages[index]) });
    }
  }
  return {
    threadId: held.threadId,
    base: { count: held.fingerprints.length, revision: held.revision },
    length: messages.length,
    changed,
    append: messages.slice(held.fingerprints.length).map(plain),
  };
}

/** The conversation a delta describes, laid over the saved messages it was cut against. */
export function applyDelta<T extends PlainMessage>(saved: readonly T[], delta: CoachDelta): Array<T | DeltaMessage> {
  const next: Array<T | DeltaMessage> = saved.slice(0, delta.length);
  for (const { index, message } of delta.changed) next[index] = message;
  return [...next, ...delta.append];
}
