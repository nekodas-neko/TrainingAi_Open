import type { UIMessage } from 'ai';
import { stripToolCitations } from './models.ts';
import { isWidgetToolName } from './widgets.ts';

export const COACH_EMPTY_TEXT = 'Coach did not answer. Retry to get a reply.';

type Part = { type: string; text?: string; toolCallId?: string; state?: string; url?: string };

/** Whether a reply part puts something on screen; mirrors what `CoachMessage` renders (#4405). */
export function showsSomething(part: Part) {
  if (part.type === 'text') return typeof part.text === 'string' && !!stripToolCitations(part.text).trim();
  if (part.type === 'source-url') return !!part.url;
  return (
    !!part.toolCallId &&
    part.type.startsWith('tool-') &&
    isWidgetToolName(part.type.slice(5)) &&
    ['input-available', 'output-available'].includes(part.state ?? '')
  );
}
/**
 * A finished reply with nothing visible: the last message is the Coach's, nothing is streaming, and
 * none of its parts shows. A card waiting for the person counts as something, so it never matches.
 */
export function replyIsEmpty(messages: UIMessage[], busy: boolean) {
  const last = messages.at(-1);
  return !busy && last?.role === 'assistant' && !(last.parts as Part[]).some(showsSomething);
}
