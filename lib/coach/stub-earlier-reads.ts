import type { UIMessage } from 'ai'
import { isWidgetToolName } from '@/lib/coach/widgets'

/**
 * #4449: what the model is sent of a read made in an earlier turn.
 *
 * Every model call of every turn re-sends the whole thread, and a read tool's result is part of the
 * saved reply that made it (production mean 9.5 KB per message, largest 52 KB). A result from before the
 * last user message is not what the person is asking about now, and it sits after the cached prefix, so
 * it is paid for again on each step. It is replaced here by one line naming the tool
 * (not what it was asked: the call is kept in the thread); "and the week before?" reads the tool again.
 *
 * Only what is sent to the model changes. The route builds the model's messages from a copy, so the saved
 * thread and the phone's copy keep every result. A widget's result (what the person picked) is kept whole,
 * as is anything from the current turn (after the last user message), which the chart check reads.
 * The stub carries no numbers: the chart check collects every number in a result, and a stub must not
 * look like a source.
 */
export const OMITTED_NOTE = 'result omitted from an earlier turn. Call the tool again if you need it.'

/**
 * The read tools the Coach can call (`buildChatTools` plus the four reads in `buildWidgetTools`). Only these are
 * stubbed: a tool name the app does not know is left whole, so the stub never rewrites what it cannot vouch for.
 * A test keeps this list equal to the tools the route builds.
 */
export const KNOWN_READ_TOOLS: readonly string[] = [
  'getWorkoutsByExercise', 'getTrendSeries', 'getRecoveryData', 'getPersonalRecords', 'getNutritionDay',
  'getEnergyBalance', 'getMealPlan', 'getDayCheckins', 'getReadinessExplanation', 'getRecoveryVsPerformance',
  'getDayOfWeekTrends', 'getPlateauReport', 'getProgressVsPast', 'getTrainingLoadRisk', 'getWorkoutHrTrends',
  'getHrRecoveryProfile', 'getMilestones',
  'getProgramStructure', 'getGoalsAndInjuries', 'findSwapCandidates', 'getExerciseContext',
]
const KNOWN_READS = new Set(KNOWN_READ_TOOLS)

/** Is this the stub this module writes? */
export function isOmittedRead(output: unknown): boolean {
  return typeof output === 'object' && output !== null && (output as { omitted?: unknown }).omitted === true
}

// The tool name and the note only. The input is already in the kept tool-call part, and echoing it cut a long
// one at a fixed length, which could split an emoji and send a lone half to the model (#4916).
function stubFor(tool: string) {
  return { omitted: true, note: `${tool}: ${OMITTED_NOTE}` }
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
      if (!KNOWN_READS.has(tool) || isWidgetToolName(tool) || isOmittedRead(p.output)) return part
      changed = true
      return { ...p, output: stubFor(tool) } as typeof part
    })
    return changed ? ({ ...message, parts } as UIMessage) : message
  })
}
