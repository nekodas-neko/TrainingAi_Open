import { describe, it, expect } from 'vitest'
import { weekIndexSince } from '../week-index'

const TZ = 'Australia/Sydney'
// Created at local midday on Wed 1 Jul 2026 (02:00Z in AEST).
const created = new Date('2026-07-01T02:00:00Z')

describe('weekIndexSince', () => {
  it('returns 0 for the plan-creation day itself', () => {
    expect(weekIndexSince(created, '2026-07-01', TZ)).toBe(0)
  })
  it('returns 0 for any day within the first 7 days', () => {
    expect(weekIndexSince(created, '2026-07-07', TZ)).toBe(0)
  })
  it('returns 1 once 7 days have elapsed', () => {
    expect(weekIndexSince(created, '2026-07-08', TZ)).toBe(1)
  })
  it('returns 3 after 3 full weeks plus a few days', () => {
    expect(weekIndexSince(created, '2026-07-25', TZ)).toBe(3)
  })
  it('clamps to 0 if today is somehow before plan creation', () => {
    expect(weekIndexSince(created, '2026-06-20', TZ)).toBe(0)
  })
})
