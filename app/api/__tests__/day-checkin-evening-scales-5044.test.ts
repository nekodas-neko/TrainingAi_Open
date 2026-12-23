// #5044: the web route stores an evening scale the person did not tap as null.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => true) }))
const saveDayCheckin = vi.fn(async (_userId: string, _checkin: Record<string, unknown>) => ({ id: 'c1' }))
vi.mock('@/lib/data', () => ({ getRepository: vi.fn(async () => ({ saveDayCheckin })) }))

import { POST } from '@/app/api/day-checkin/route'

const scales = { physicalTiredness: 3, mentalDrain: 3, barelyMoved: 3, hydration: 4, lateHeavyMeal: 3 }
const post = (body: Record<string, unknown>) => POST(new Request('http://x/api/day-checkin', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ date: '2026-09-22', phase: 'evening', soreMuscles: [], journal: null, ...scales, ...body }),
}))
const stored = () => Object.fromEntries(Object.keys(scales).map(k => [k, saveDayCheckin.mock.calls[0][1][k]]))

describe('POST /api/day-checkin — evening scales', () => {
  beforeEach(() => { saveDayCheckin.mockClear() })

  it('stores only the listed scales', async () => {
    expect((await post({ eveningAnswered: ['hydration'] })).status).toBe(201)
    expect(stored()).toEqual({ physicalTiredness: null, mentalDrain: null, barelyMoved: null, hydration: 4, lateHeavyMeal: null })
  })
  it('accepts an untouched save and stores all five as null', async () => {
    expect((await post({ eveningAnswered: [] })).status).toBe(201)
    expect(Object.values(stored())).toEqual([null, null, null, null, null])
  })
  it('stores what an older build sends', async () => {
    await post({})
    expect(stored()).toEqual(scales)
  })
  it('ignores the list on a morning save', async () => {
    await post({ phase: 'morning', eveningAnswered: [] })
    expect(stored()).toEqual(scales)
  })
  it('refuses a key that is not one of the five', async () => {
    expect((await post({ eveningAnswered: ['wakeMood'] })).status).toBe(400)
    expect(saveDayCheckin).not.toHaveBeenCalled()
  })
})
