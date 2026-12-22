// #4451. Every read the Coach can make has plain words for the waiting line: a new tool with none fails here.
import { describe, it, expect, vi } from 'vitest'
import { COACH_READ_WORDS, readingLine } from '@trainingai/shared/coach/read-words'
import { buildChatTools } from '@/lib/ai-chat/tools'
import { buildWidgetTools } from '../tools'
import { isWidgetToolName } from '../widgets'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

describe('the words for what the Coach reads', () => {
  const reads = [
    ...Object.keys(buildChatTools({} as never, 'u1', 'Australia/Brisbane', '2026-12-09')),
    ...Object.keys(buildWidgetTools({} as never, 'u1')).filter(name => !isWidgetToolName(name)),
    'google_search',
  ]

  it('covers every read tool the route builds', () => {
    expect(reads.length).toBeGreaterThan(20)
    expect(reads.filter(name => !Object.hasOwn(COACH_READ_WORDS, name))).toEqual([])
  })

  it('has no words for a tool that is gone', () => {
    expect(Object.keys(COACH_READ_WORDS).filter(name => !reads.includes(name))).toEqual([])
  })

  it('joins several reads naturally, once each', () => {
    expect(readingLine(['getRecoveryData'])).toBe('Looking at your recovery…')
    expect(readingLine(['getRecoveryData', 'getWorkoutsByExercise'])).toBe('Looking at your recovery and your workouts…')
    expect(readingLine(['getRecoveryData', 'getRecoveryVsPerformance', 'getMealPlan', 'getMilestones']))
      .toBe('Looking at your recovery, your meal plan and your totals…')
    expect(readingLine(['getRecoveryData', 'getMealPlan', 'getMilestones', 'getNutritionDay']))
      .toBe('Looking at your recovery, your meal plan and more…')
  })

  it('has a safe line for a tool it does not know', () => {
    expect(readingLine(['getSomethingNew'])).toBe('Looking at your data…')
    expect(readingLine(['toString'])).toBe('Looking at your data…')
    expect(readingLine(['getSomethingNew', 'getMealPlan'])).toBe('Looking at your meal plan…')
  })
})
