import type { UIMessage } from 'ai'
import { isWidgetToolName } from '@/lib/coach/widgets'

/**
 * #4449: what the model is sent of a read made in an earlier turn.
 *
 * Every model call of every turn re-sends the whole thread, and a read tool's result is part of the
 * saved reply that made it (production mean 9.5 KB per message, largest 52 KB). A result from before the
 * last user message is not what the person is asking about now, and it sits after the cached prefix, so
 * it is paid for again on each step. It is replaced here by one line naming the tool and what it was
 * asked; "and the week before?" reads the tool again.
 *
 * Only what is sent to the model changes. The route builds the model's messages from a copy, so the saved
 * thread and the phone's copy keep every result. A widget's result (what the person picked) is kept whole,
 * as is anything from the current turn (after the last user message), which the chart check reads.
 * The stub carries no numbers: the chart check collects every number in a result, and a stub must not
 * look like a source.
 */
export const OMITTED_NOTE = 'result omitted from an earlier turn. Call the tool again if you need it.'

const INPUT_MAX = 200

/** Is this the stub this module writes? */
export function isOmittedRead(output: unknown): boolean {
  return typeof output === 'object' && output !== null && (output as { omitted?: unknown }).omitted === true
}

function stubFor(tool: string, input: unknown) {
  let asked = ''
  try { asked = JSON.stringify(input ?? {}) ?? '' } catch { asked = '' }
  if (asked.length > INPUT_MAX) asked = `${asked.slice(0, INPUT_MAX)}…`
  return { omitted: true, note: `${tool}(${asked}): ${OMITTED_NOTE}` }
}

export function stubEarlierReads(messages: UIMessage[]): UIMessage[] {
  const lastUser = messages.map(m => m.role).lastIndexOf('user')
  if (lastUser <= 0) return messages
  return messages.map((message, index) => {
    if (index >= lastUser || message.role !== 'assistant' || !Array.isArray(message.parts)) return message
    let changed = false
    const parts = message.parts.map(part => {
      const p = part as { type?: string; state?: string; input?: unknown; output?: unknown }
      if (typeof p.type !== 'string' || !p.type.startsWith('tool-') || p.state !== 'output-available') return part
      const tool = p.type.slice('tool-'.length)
      if (isWidgetToolName(tool) || tool === 'google_search' || isOmittedRead(p.output)) return part
      changed = true
      return { ...p, output: stubFor(tool, p.input) } as typeof part
    })
    return changed ? ({ ...message, parts } as UIMessage) : message
  })
}
