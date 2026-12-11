import type { UIMessage } from 'ai'

/**
 * #4408: a recorded 20-turn Coach conversation, as the phone holds it after the 20th reply.
 * Made-up content only (the repo is public): invented lifts, numbers and ids, no real person.
 *
 * Every turn is a user message and an assistant message that read a tool result of a realistic size.
 * Turn 3 is a choice list the person answered; turn 6 is a change card that was applied; turn 9 is a
 * chart; turn 12 is a card the person dismissed; turn 15 ends on a card still open at the time of the
 * turn that follows (it is answered by the typed message, the case `resolveDanglingWidgetCalls`
 * closes). The shapes follow what `useChat` stores: `{ id, role, parts }`.
 */

const hex = (n: number) => n.toString(16).padStart(12, '0')
const id = (kind: number, n: number) => `0000000${kind}-0000-4000-8000-${hex(n)}`

const LIFTS = ['Trap Bar Pull', 'Incline Press', 'Split Squat', 'Cable Row', 'Lateral Raise', 'Hip Thrust']

/** A tool result about the size the real reads come back at (several KB of rows). */
function readResult(turn: number) {
  return {
    exercise: LIFTS[turn % LIFTS.length],
    unit: 'kg',
    sessions: Array.from({ length: 24 }, (_, i) => ({
      date: `2026-0${1 + (i % 9)}-${String(1 + ((i * 3 + turn) % 27)).padStart(2, '0')}`,
      topSetKg: 40 + ((i * 7 + turn) % 35),
      reps: 5 + ((i + turn) % 6),
      notes: `Made-up note ${turn}-${i}: bar speed steady, no pain reported in the set.`,
      sets: Array.from({ length: 4 }, (_, s) => ({ set: s + 1, weightKg: 35 + ((s * 5 + i) % 30), reps: 6 + (s % 4), rir: s % 3 })),
    })),
  }
}

const text = (t: string) => ({ type: 'text' as const, text: t })

export function recordedConversation(turns = 20): UIMessage[] {
  const out: UIMessage[] = []
  for (let turn = 1; turn <= turns; turn++) {
    out.push({ id: id(1, turn), role: 'user', parts: [text(`Question ${turn}: how is my ${LIFTS[turn % LIFTS.length]} going lately?`)] })
    const call = id(2, turn)
    const parts: UIMessage['parts'] = [
      text(`Looking at your ${LIFTS[turn % LIFTS.length]} first.`),
      {
        type: 'tool-getWorkoutsByExercise',
        toolCallId: call,
        state: 'output-available',
        input: { exercise: LIFTS[turn % LIFTS.length], days: 90 },
        output: readResult(turn),
      } as never,
    ]
    if (turn === 3) {
      parts.push({
        type: 'tool-renderChoiceList',
        toolCallId: id(3, turn),
        state: 'output-available',
        input: { kind: 'choice_list', prompt: 'Which session?', source: 'sessions' },
        output: { status: 'chose', id: id(4, 1), label: 'Pull A' },
      } as never)
    }
    if (turn === 6) {
      parts.push({
        type: 'tool-proposeChange',
        toolCallId: id(3, turn),
        state: 'output-available',
        input: { kind: 'change_preview', title: 'Swap Cable Row for Chest-Supported Row', patch: { domain: 'exercise', change: 'swap' } },
        output: { status: 'applied', summary: 'Pull A now has Chest-Supported Row.' },
      } as never)
    }
    if (turn === 9) {
      parts.push({
        type: 'tool-renderChart',
        toolCallId: id(3, turn),
        state: 'output-available',
        input: { kind: 'chart', type: 'line', title: 'Top set (kg)', labels: ['A', 'B', 'C'], data: [40, 42, 45] },
        output: { status: 'shown' },
      } as never)
    }
    if (turn === 12) {
      parts.push({
        type: 'tool-proposeChange',
        toolCallId: id(3, turn),
        state: 'output-available',
        input: { kind: 'change_preview', title: 'Lighten Friday', patch: { domain: 'early_deload' } },
        output: { status: 'cancelled' },
      } as never)
    }
    if (turn === 15) {
      parts.push({
        type: 'tool-renderChoiceList',
        toolCallId: id(3, turn),
        state: 'input-available',
        input: { kind: 'choice_list', prompt: 'Which exercise?', source: 'exercises' },
      } as never)
    }
    parts.push(text(`Answer ${turn}: your top sets are steady across the last block.`))
    out.push({ id: id(5, turn), role: 'assistant', parts })
  }
  return out
}

/** Made-up question for the turn that follows the recorded conversation. */
export const NEXT_QUESTION: UIMessage = {
  id: id(1, 99),
  role: 'user',
  parts: [text('Question 21: and my overall volume this block?')],
}
