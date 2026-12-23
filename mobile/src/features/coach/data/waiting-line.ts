import type { UIMessage } from 'ai';
import { readingLine } from '@trainingai/shared/coach/read-words';
import { showsSomething } from './emptyReply.ts';
import { isWidgetToolName } from './widgets.ts';

export const THINKING_TEXT = 'Thinking…';
/** A reading line is shown only once it has been due this long, so a read the answer overtakes never flashes. */
export const READING_DELAY_MS = 300;
/** And once shown it stays at least this long. */
export const READING_HOLD_MS = 1000;

/**
 * #4451. What the line under the conversation should say while a reply is on its way: what the Coach has
 * read since it last put something on screen, else "Thinking…". The reads stay named while the model
 * works over their results, which is where the wait is; the reads themselves take milliseconds.
 */
export function waitingLine(messages: UIMessage[]): string {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return THINKING_TEXT;
  const parts = last.parts as (Parameters<typeof showsSomething>[0] & { toolName?: string })[];
  let reads: string[] = [];
  for (const part of parts) {
    const tool =
      part.type === 'dynamic-tool' ? part.toolName : part.type.startsWith('tool-') ? part.type.slice(5) : undefined;
    if (tool && !isWidgetToolName(tool)) reads.push(tool);
    // A chart is on screen only once the server has checked it.
    else if (showsSomething(part) && part.type !== 'source-url' && (tool !== 'renderChart' || part.state === 'output-available'))
      reads = [];
  }
  return reads.length ? readingLine(reads) : THINKING_TEXT;
}

export type ShownLine = { text: string; since: number };

/**
 * The line to draw now, and how long to wait before asking again (null: nothing is pending).
 * `dueSince` is when the line first wanted to be `target`.
 */
export function steadyLine(
  shown: ShownLine,
  target: string,
  dueSince: number,
  now: number,
): { shown: ShownLine; waitMs: number | null } {
  if (target === shown.text) return { shown, waitMs: null };
  const changeAt = Math.max(
    target === THINKING_TEXT ? now : dueSince + READING_DELAY_MS,
    shown.text === THINKING_TEXT ? now : shown.since + READING_HOLD_MS,
  );
  return now >= changeAt ? { shown: { text: target, since: now }, waitMs: null } : { shown, waitMs: changeAt - now };
}
