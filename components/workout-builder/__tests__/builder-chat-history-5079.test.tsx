// @vitest-environment jsdom
/**
 * #5079: the route takes at most 20 earlier messages. The web builder sent the whole chat, so every
 * message after about ten exchanges was refused. It sends the last 20, as the native builder does.
 */
import { it, expect, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { GeneratedProgram, BuilderInputs } from '@trainingai/shared/types/builder'
import { BUILDER_CHAT_HISTORY_MAX } from '@trainingai/shared/workout/builder-chat'

vi.mock('next/image', () => ({ default: () => null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/cache-groups', () => ({ invalidateProgramStructure: vi.fn() }))
vi.mock('@/lib/hooks/use-exercise-media', () => ({ useExerciseMedia: () => ({}) }))
vi.mock('@/lib/hooks/use-scroll-to-bottom', () => ({ useScrollToBottom: () => ({ current: null }) }))
vi.mock('@/components/exercises/add-exercise-sheet', () => ({ AddExerciseSheet: () => null }))
vi.mock('@/components/health/weekly-muscle-sets-card', () => ({ WeeklyMuscleSetsCard: () => null }))

import BuilderReview from '@/components/workout-builder/builder-review'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const program = { name: 'Made up', reasoning: 'Test.', sessions: [], phases: [] } as unknown as GeneratedProgram
const inputs = { progressionMode: 'manual', equipment: [], totalWeeks: 8, goal: 'strength' } as unknown as BuilderInputs

it('sends at most the last 20 messages, however long the chat is', async () => {
  const sent: { message: string; chatHistory: { content: string }[] }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== '/api/builder-chat') return new Response('[]')
    const body = JSON.parse(init!.body as string)
    sent.push(body)
    return new Response(JSON.stringify({ program, response: `answer to ${body.message}` }))
  }))
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(BuilderReview, { program, inputs, onBack: () => {}, onSaved: () => {}, onProgramChange: () => {} }))
  })
  const input = () => [...container.querySelectorAll('input')].find(i => i.type === 'text' || !i.getAttribute('type'))!
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  for (let n = 1; n <= 12; n++) {
    await act(async () => {
      setValue.call(input(), `message ${n}`)
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  }
  expect(sent).toHaveLength(12)
  const last = sent[11].chatHistory
  expect(Math.max(...sent.map(s => s.chatHistory.length))).toBe(BUILDER_CHAT_HISTORY_MAX)
  // The newest are the ones kept: it ends on the answer before this message.
  expect(last.at(-1)!.content).toBe('answer to message 11')
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
