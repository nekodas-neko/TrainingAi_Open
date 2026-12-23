// #5044: the evening scales open filled in, so a value alone does not say anyone gave it.
import { describe, it, expect } from 'vitest'
import { answeredEveningScales, reopenEveningScales } from '@trainingai/shared/health/self-report'
import { DayCheckinExtrasSchema } from '@trainingai/shared/validation/day-checkin'

const sent = { physicalTiredness: 3, mentalDrain: 3, barelyMoved: 2, hydration: 4, lateHeavyMeal: 3 }
const none = { physicalTiredness: null, mentalDrain: null, barelyMoved: null, hydration: null, lateHeavyMeal: null }
const prefill = { physicalTiredness: 2, mentalDrain: 3, barelyMoved: 4, hydration: 5, lateHeavyMeal: 3 }

describe('answeredEveningScales', () => {
  it('keeps the listed scales and nulls the rest', () => {
    expect(answeredEveningScales('evening', sent, ['hydration'])).toEqual({ ...none, hydration: 4 })
  })
  it('nulls all five for an empty list', () => {
    expect(answeredEveningScales('evening', sent, [])).toEqual(none)
  })
  it('keeps what an older build sent, with no list', () => {
    expect(answeredEveningScales('evening', sent, undefined)).toEqual(sent)
  })
  it('ignores the list on a morning save', () => {
    expect(answeredEveningScales('morning', sent, [])).toEqual(sent)
  })
})

describe('reopenEveningScales', () => {
  it('takes each saved answer and pre-fills each null', () => {
    expect(reopenEveningScales({ ...none, mentalDrain: 5 }, prefill))
      .toEqual({ scales: { ...prefill, mentalDrain: 5 }, answered: ['mentalDrain'] })
  })
  it('reads an old row of five numbers as answered', () => {
    expect(reopenEveningScales(sent, prefill).answered).toHaveLength(5)
  })
  it('leaves a queued, unlisted scale unanswered and pre-filled', () => {
    expect(reopenEveningScales({ ...sent, eveningAnswered: ['barelyMoved'] }, prefill))
      .toEqual({ scales: { ...prefill, barelyMoved: 2 }, answered: ['barelyMoved'] })
  })
  it('pre-fills everything where nothing was saved', () => {
    expect(reopenEveningScales(null, prefill)).toEqual({ scales: prefill, answered: [] })
  })
})

describe('the eveningAnswered key', () => {
  const parse = (eveningAnswered: unknown) => DayCheckinExtrasSchema.safeParse({ eveningAnswered }).success
  it('takes the five scale keys, each once', () => {
    expect(parse(['hydration', 'mentalDrain'])).toBe(true)
    expect(parse(['hydration', 'hydration'])).toBe(false)
    expect(parse(['wakeMood'])).toBe(false)
    expect(parse(Array(6).fill('hydration'))).toBe(false)
  })
})
