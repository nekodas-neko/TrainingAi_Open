// #5104: what a check-in body gives, and which stored columns it therefore leaves alone.
import { describe, it, expect } from 'vitest'
import { DAY_CHECKIN_COLUMNS, dayCheckinColumnsNotGiven, dayCheckinHasAnswers } from '../day-checkin'

describe('a check-in body that carries only what was given', () => {
  it('counts an untouched Save of either sheet as a check-in', () => {
    expect(dayCheckinHasAnswers({ phase: 'morning', sleepQualityFeelTouched: false })).toBe(true)
    expect(dayCheckinHasAnswers({ phase: 'evening', eveningAnswered: [] })).toBe(true)
    expect(dayCheckinHasAnswers({ phase: 'morning' })).toBe(false)
    expect(dayCheckinHasAnswers({ phase: 'evening' })).toBe(false)
  })

  it('leaves a column alone only when its key is absent: null is a clear', () => {
    expect(dayCheckinColumnsNotGiven({})).toHaveLength(DAY_CHECKIN_COLUMNS.length)
    const left = dayCheckinColumnsNotGiven({ illnessContext: null, sleepQualityFeel: 2, vsYesterday: 'same' })
    for (const column of ['illnessContext', 'sleepQualityFeel', 'sleepQualityFeelTouched', 'vsNormal', 'vsQuestion', 'vsNormalTouched']) {
      expect(left).not.toContain(column)
    }
    expect(left).toContain('journal')
    expect(left).toContain('soreMuscles')
  })
})
