import { describe, it, expect } from 'vitest'
import { recordedConversation, NEXT_QUESTION } from './fixtures/recorded-conversation'

// #4408 step 1: what one Coach turn and one history save cost today, on a recorded 20-turn
// conversation of made-up messages. The phone sends every message to /api/coach on a turn, and every
// message again to /api/coach/threads after the reply. These numbers are in the PR description.
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

describe('the recorded conversation (#4408)', () => {
  const conversation = recordedConversation(20)

  it('is 20 turns with tool results, a change card, a chart and a dismissed card', () => {
    expect(conversation).toHaveLength(40)
    const states = conversation.flatMap(m => m.parts).map(p => `${p.type}:${(p as { state?: string }).state ?? ''}`)
    expect(states).toContain('tool-getWorkoutsByExercise:output-available')
    expect(states).toContain('tool-proposeChange:output-available')
    expect(states).toContain('tool-renderChart:output-available')
    expect(states).toContain('tool-renderChoiceList:input-available')
  })

  it('measures a turn and a save at full history, which grows with the conversation', () => {
    const size = (turns: number) => {
      const messages = [...recordedConversation(turns), NEXT_QUESTION]
      return {
        turnBody: bytes({ messages }),
        saveBody: bytes({ threadId: null, messages: messages.map(({ role, parts }) => ({ role, parts })) }),
      }
    }
    const at1 = size(1), at10 = size(10), at20 = size(20)
    console.info(`[4408 today] turn body: 1 turn ${at1.turnBody} B, 10 turns ${at10.turnBody} B, 20 turns ${at20.turnBody} B`)
    console.info(`[4408 today] save body: 1 turn ${at1.saveBody} B, 10 turns ${at10.saveBody} B, 20 turns ${at20.saveBody} B`)
    // Linear in the turn count: twenty turns cost roughly twenty times one.
    expect(at20.turnBody).toBeGreaterThan(at10.turnBody * 1.8)
    expect(at20.turnBody).toBeGreaterThan(100_000)
  })
})
