import { describe, it, expect } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'
import { holdClockAtMiddayOf } from './helpers/hold-clock'

describe('holdClockAtMiddayOf', () => {
  describe('around a UTC New Year, in a zone ten hours ahead', () => {
    holdClockAtMiddayOf('2027-01-01', 'Australia/Brisbane')
    it('is local midday of that day, whatever the real date is', () => {
      expect(new Date().toISOString()).toBe('2027-01-01T02:00:00.000Z')
      expect(todayInTz('Australia/Brisbane')).toBe('2027-01-01')
    })
    it('holds the date but lets timers run', async () => {
      const before = Date.now()
      await new Promise(r => setTimeout(r, 20))
      expect(Date.now() - before).toBeLessThan(1000) // the date moves on from its midday start, not to the real clock
      expect(new Date().toISOString().slice(0, 10)).toBe('2027-01-01')
    })
  })

  describe('in a zone behind UTC', () => {
    holdClockAtMiddayOf('2026-12-31', 'America/Los_Angeles')
    it('is local midday there', () => {
      expect(new Date().toISOString()).toBe('2026-12-31T20:00:00.000Z')
      expect(todayInTz('America/Los_Angeles')).toBe('2026-12-31')
    })
  })

  it('puts the real clock back after the describe that held it', () => {
    expect(new Date().getUTCFullYear()).toBeGreaterThanOrEqual(2026)
    expect(Math.abs(Date.now() - new Date().getTime())).toBeLessThan(50)
    expect(new Date().toISOString()).not.toBe('2026-12-31T20:00:00.000Z')
  })
})
