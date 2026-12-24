import { z } from 'zod';
import type { UIMessage } from 'ai';
import type { ResourceSpec } from '../../workouts/data/WorkoutResources.ts';
import { aiFailureText } from '../../account/api/client.ts';
import { CoachContextSchema, type CoachContext } from '@trainingai/shared/coach/context';
import { CoachAboutSchema, CoachIntentSchema } from '@trainingai/shared/coach/chips';
import { COACH_TARGET_GONE_TEXT } from '@trainingai/shared/coach/patch';

export const scopes = ['general', 'nutrition'] as const;
export type CoachScope = (typeof scopes)[number];
/**
 * A conversation saved before the Done/Undone line opened its own step (#4593) has `text` straight after
 * a tool part. A model reply never has that, and resending it would put the text before the tool's
 * response; the step marker puts it back in the shape the model's own turns have.
 */
export function repairLocalLines<T extends { role: string; parts: { type: string }[] }>(message: T): T {
  if (message.role !== 'assistant') return message;
  const parts: { type: string }[] = [];
  let changed = false;
  for (const part of message.parts) {
    const before = parts.at(-1)?.type;
    if (part.type === 'text' && before && (before.startsWith('tool-') || before === 'dynamic-tool')) {
      parts.push({ type: 'step-start' });
      changed = true;
    }
    parts.push(part);
  }
  return changed ? { ...message, parts } : message;
}
export const messageSchema = z
  .object({
    id: z.string(),
    role: z.enum(['user', 'assistant']),
    parts: z.array(z.object({ type: z.string() }).passthrough()).max(80),
  })
  .transform((value) => repairLocalLines(value) as unknown as UIMessage);
export const conversationSchema = z.object({
  localId: z.uuid().optional(),
  stopped: z.boolean().default(false),
  input: z.string().max(12000),
  threadId: z.uuid().nullable(),
  messages: z.array(messageSchema).max(120),
  // #3896 steps 6-7: what the conversation was opened about, sent with every request. A saved
  // context that no longer reads is dropped rather than failing the whole conversation.
  context: CoachContextSchema.nullable().optional().catch(null),
  // #3896 review: the button that started the exchange under way, sent with each of its requests
  // until the user types or taps another button.
  intent: CoachIntentSchema.nullable().optional().catch(null),
  // #4405: whether the server holds every message here. Absent in frames an older build wrote; those
  // count as saved once they have a thread.
  synced: z.boolean().optional(),
  // #4408: the revision of the server's copy when `synced` was written, what a delta is cut against.
  revision: z.string().max(40).optional(),
  // #4407: when `input` was last changed. The unsent text also has its own key (`inputSchema`), written
  // on a typing pause without the messages; whichever of the two is newer wins on reading. Absent in
  // frames written before this: those count as oldest.
  inputAt: z.number().optional(),
});
/** The unsent text on its own, saved after a typing pause so the messages are not rewritten with it. */
export const inputSchema = z.object({ value: z.string().max(12000), at: z.number() });
export const archiveSchema = z
  .array(
    z.object({
      id: z.uuid(),
      updatedAt: z.string(),
      title: z.string(),
      frame: conversationSchema,
      // #4405: set when the entry was kept because something in it is not on the server.
      unsaved: z.boolean().optional(),
    }),
  )
  .max(20);
export type LocalThread = z.infer<typeof archiveSchema>[number];
export const emptyConversation = { input: '', threadId: null, messages: [] as UIMessage[] };
export const historySchema = z.object({
  threads: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      updatedAt: z.string(),
      messageCount: z.number(),
    }),
  ),
  changes: z.array(
    z.object({
      id: z.uuid(),
      summary: z.string(),
      appliedAt: z.string(),
      undoneAt: z.string().nullable(),
      // #5156: set when the target was deleted, so there is no Undo to offer.
      undoGone: z.string().optional(),
    }),
  ),
});
export const historySpec: ResourceSpec<z.infer<typeof historySchema>> = {
  path: '/api/coach/threads',
  schema: historySchema,
  ttl: 300000,
};
export const previewSchema = z.object({
  consequences: z.array(z.object({ kind: z.enum(['warn', 'info', 'good']), text: z.string() })),
  // #3896 step 5: the change can't be made as asked; the card shows why and offers no Apply.
  refusal: z.string().optional(),
  // #5149: the refusal is that the target was deleted.
  gone: z.literal(true).optional(),
  // #3896: a relative rep request (`more_reps`) as the range the server worked out. Apply carries it
  // instead of the word, so what is stored is what the card showed.
  resolved: z.array(z.object({ changeId: z.string(), to: z.string() })).optional(),
  // #5029: what a change row reads where the stored values make it differ from the proposal's own.
  shown: z.array(z.object({ changeId: z.string(), from: z.string().nullable(), to: z.string() })).optional(),
  drift: z.array(
    z.object({
      changeId: z.string(),
      field: z.string(),
      expected: z.string(),
      actual: z.string(),
    }),
  ),
  target: z.object({ id: z.string().nullable(), label: z.string() }).nullable(),
});
/** The Coach's context line and buttons (#3896 steps 6-7), chosen by the server from `context`. */
export function aboutSpec(
  scope: CoachScope,
  context: CoachContext | null,
  patchDomains: readonly string[],
): ResourceSpec<z.infer<typeof CoachAboutSchema>> {
  const query: Record<string, string> = { scope, patchDomains: patchDomains.join(',') };
  for (const [key, value] of Object.entries(context ?? {})) {
    if (typeof value === 'string') query[key] = value;
  }
  return { path: '/api/coach/about', query, schema: CoachAboutSchema, ttl: 300000 };
}
export const applySchema = z.object({ changeId: z.uuid(), summary: z.string() });
export const coachPaths = [
  '/api/coach/threads',
  '/api/coach/about',
  '/api/coach/lift-preferences',
  '/api/next-session/prescription',
  '/api/coach/options',
  '/api/user/goals',
  '/api/user/profile',
  '/api/workout-data',
  '/api/workout-templates',
  '/api/program-week',
  '/api/phase-sets',
  '/api/injuries',
  '/api/ai-periodization',
  '/api/next-session',
  '/api/progression-styles',
  '/api/muscle-recovery',
  '/api/collection',
  '/api/user/preferences',
  '/api/day-timeline',
  '/api/readiness-score',
  '/api/nutrition/targets',
  '/api/nutrition-goals',
  '/api/readiness',
  '/api/body-battery',
  '/api/day-log',
  '/api/calendar',
  '/api/goal-recommendations',
];
export const COACH_STOPPED_TEXT = 'This reply was stopped. Retry to get the rest of the answer.';
export const COACH_INTERRUPTED_TEXT =
  'This reply was interrupted because you left Coach. Retry to get the answer. Your earlier messages and any change you applied stay.';
export const COACH_BUSY_TEXT =
  'Coach is busy saving another change. Nothing was changed. Try again in a moment.';
/**
 * An Apply that ended without a clean answer, settled by asking the server what it holds (#4404).
 * `unknown`: the check itself failed; `partial`: some accepted rows hold and some do not;
 * `not_applied`: the check found nothing written; `undetermined`: the server's preview cannot tell
 * for at least one accepted row, so the change may have been applied. The message is the sentence the card shows.
 */
export class CoachApplyOutcomeError extends Error {
  constructor(
    readonly outcome: 'unknown' | 'partial' | 'not_applied' | 'undetermined',
    message: string,
  ) {
    super(message);
  }
}
export function coachError(error: unknown, action = 'get a reply') {
  if (error instanceof CoachApplyOutcomeError) return error.message;
  // The phone's own check of what it was about to send; nothing left the phone, so it is no network fault.
  if (error instanceof z.ZodError) return 'Coach could not use this suggestion. Ask for a fresh one.';
  if ((error as { code?: string })?.code === 'pending_local_changes')
    return 'Finish uploading your saved changes before applying this suggestion.';
  const status = (error as { status?: number })?.status;
  // Busy: another save held the lock, nothing changed and the suggestion is still good (#4084).
  if (status === 409 && (error as { busy?: boolean }).busy === true) return COACH_BUSY_TEXT;
  if (status === 409) return 'This suggestion is out of date. Ask Coach for a fresh one.';
  if (status === 401 || status === 403)
    return 'Check your sign-in and account access to use Coach.';
  if (status === 429) return 'Coach is busy. Wait a moment, then retry.';
  if (status === 400) return 'Coach could not use this suggestion. Ask for a fresh one.';
  if (status === 404) return COACH_TARGET_GONE_TEXT;
  return aiFailureText(error, `Could not ${action}. Check your connection and retry.`);
}
/**
 * What to say when an Undo is refused. The Undo route's 400 carries its own sentence (for one, that
 * another active injury now holds the area, #4453), and that sentence is the thing to show: the
 * general 400 text is about a suggestion, which an Undo is not.
 */
export function undoError(error: unknown) {
  const said = error as { status?: number; validation?: boolean; serverMessage?: unknown };
  if (said?.status === 400 && said.validation === true && typeof said.serverMessage === 'string' && said.serverMessage.trim())
    return said.serverMessage;
  return coachError(error, 'undo this change');
}
export function when(iso: string, timezone: string) {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return 'Date unavailable';
  }
}
export function stripToolCitations(text: string) {
  return text.replace(/\s*\[\s*(?:default_api:[\w.]+\s*,?\s*)+\]\s*\.?/g, '').trimEnd();
}
