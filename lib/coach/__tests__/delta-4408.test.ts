import { describe, it, expect } from 'vitest'
import { applyDelta, buildDelta, CoachDeltaSchema, messageFingerprint } from '@trainingai/shared/coach/delta'
import { recordedConversation, NEXT_QUESTION } from './fixtures/recorded-conversation'

const THREAD = '00000000-0000-4000-8000-000000440811'
const copy = (messages: Parameters<typeof messageFingerprint>[0][]) => ({
  threadId: THREAD, revision: '2026-01-01T00:00:00.000Z', fingerprints: messages.map(messageFingerprint),
})

describe('the Coach delta (#4408)', () => {
  const saved = recordedConversation(20)

  it('carries the new messages and nothing else when nothing saved has changed', () => {
    const delta = buildDelta([...saved, NEXT_QUESTION], copy(saved))
    expect(delta.changed).toEqual([])
    expect(delta.append).toEqual([{ role: 'user', parts: NEXT_QUESTION.parts }])
    expect(delta.base.count).toBe(40)
    expect(delta.length).toBe(41)
    expect(CoachDeltaSchema.safeParse(delta).success).toBe(true)
  })

  it('carries an earlier message that changed since the save, by position', () => {
    const edited = saved.map((m, i) => (i === 7 ? { ...m, parts: [{ type: 'text' as const, text: 'changed' }] } : m))
    const delta = buildDelta(edited, copy(saved))
    expect(delta.changed.map(c => c.index)).toEqual([7])
    expect(applyDelta(saved, delta)[7]).toEqual({ role: 'assistant', parts: [{ type: 'text', text: 'changed' }] })
  })

  it('lays back to the same conversation the phone holds, for a growth, a change and a cut', () => {
    const plain = (m: { role: string; parts: unknown[] }) => ({ role: m.role, parts: m.parts })
    const changed = saved.map((m, i) => (i === 2 ? { ...m, parts: [] } : m))
    for (const now of [[...saved, NEXT_QUESTION], changed, saved.slice(0, 31), [...changed.slice(0, 10), NEXT_QUESTION]]) {
      const delta = buildDelta(now, copy(saved))
      expect(applyDelta(saved.map(plain), delta)).toEqual(now.map(plain))
    }
  })

  it('refuses a delta whose parts do not add up', () => {
    const delta = buildDelta([...saved, NEXT_QUESTION], copy(saved))
    expect(CoachDeltaSchema.safeParse({ ...delta, length: 50 }).success).toBe(false)
    expect(CoachDeltaSchema.safeParse({ ...delta, changed: [{ index: 40, message: delta.append[0] }] }).success).toBe(false)
    expect(CoachDeltaSchema.safeParse({ ...delta, extra: true }).success).toBe(false)
    const dup = { index: 1, message: delta.append[0] }
    expect(CoachDeltaSchema.safeParse({ ...delta, changed: [dup, dup] }).success).toBe(false)
  })
})
