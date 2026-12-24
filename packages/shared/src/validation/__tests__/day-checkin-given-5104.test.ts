// #5104: what a check-in body gives, and which stored columns it therefore leaves alone.
import { describe, it, expect } from 'vitest'
import {
  DAY_CHECKIN_COLUMNS, applyDayCheckin, dayCheckinColumnsNotGiven, dayCheckinHasAnswers, remainingDayCheckin,
} from '../day-checkin'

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

describe('a queued check-in on the phone', () => {
  it('lays only its keys over the day', () => {
    const day = { sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'sick' }
    expect(applyDayCheckin(day, { phase: 'morning', sleepQualityFeelTouched: false }))
      .toEqual({ ...day, phase: 'morning' })
    expect(applyDayCheckin(day, { phase: 'morning', illnessContext: null }))
      .toEqual({ ...day, phase: 'morning', illnessContext: null })
  })

  it('shows an unlisted scale from an older build as the server will store it', () => {
    expect(applyDayCheckin(null, { phase: 'evening', hydration: 3, mentalDrain: 4, eveningAnswered: ['mentalDrain'] }))
      .toEqual({ phase: 'evening', hydration: null, mentalDrain: 4 })
  })

  it('leaves an older save the answers the newer one did not give', () => {
    const older = { phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'sick' }
    expect(remainingDayCheckin(older, { phase: 'morning', illnessContext: null }))
      .toEqual({ phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true })
    expect(remainingDayCheckin(older, older)).toBeNull()
    expect(remainingDayCheckin(
      { phase: 'evening', hydration: 1, mentalDrain: 2, eveningAnswered: ['hydration', 'mentalDrain'] },
      { phase: 'evening', hydration: 5, eveningAnswered: ['hydration'] },
    )).toEqual({ phase: 'evening', mentalDrain: 2, eveningAnswered: ['mentalDrain'] })
  })

  it('keeps a remainder of clears only as a body the schema takes, writing nothing else', () => {
    const morning = remainingDayCheckin(
      { phase: 'morning', sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: null, journal: null },
      { phase: 'morning', sleepQualityFeel: 4, sleepQualityFeelTouched: true },
    )!
    expect(morning).toEqual({ phase: 'morning', illnessContext: null, journal: null, sleepQualityFeelTouched: false })
    expect(dayCheckinHasAnswers(morning)).toBe(true)
    const evening = remainingDayCheckin(
      { phase: 'evening', hydration: 1, soreMuscles: [], eveningAnswered: ['hydration'] },
      { phase: 'evening', hydration: 2, eveningAnswered: ['hydration'] },
    )!
    expect(evening).toEqual({ phase: 'evening', soreMuscles: [], eveningAnswered: [] })
    expect(dayCheckinHasAnswers(evening)).toBe(true)
  })
})
