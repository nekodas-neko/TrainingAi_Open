// #5012. A weigh-in measured more than a week ago, or ahead of the server's clock, was filed as
// today's with an ordinary answer. It now keeps its own day, or is refused and not stored.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toAestDay } from '@trainingai/shared/date-utils'
import { DEVICE_PAST_TOLERANCE_MS } from '@trainingai/shared/validation/ingest-clock'

const TZ = 'Australia/Brisbane'
const upsertBodyMetrics = vi.fn(async (_userId: string, _metrics: { date: string }[], _source: string) => {})
const insertScaleRawSample = vi.fn(async (_userId: string, _sample: { measuredAt: Date }) => {})

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u1', timezone: TZ } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/data', () => ({
  getRepositoryAsync: vi.fn(async () => ({
    getUserById: vi.fn(async () => ({ timezone: TZ, heightCm: 180, dateOfBirth: '1990-01-01', sex: 'male' })),
    getMostRecentConfirmedWeightKg: vi.fn(async () => null),
    getConfirmedScaleTrendForDate: vi.fn(async () => null),
    listConfirmedScaleSamplesForDate: vi.fn(async () => []),
    insertScaleRawSample,
    upsertBodyMetrics,
  })),
}))

import { POST } from '@/app/api/scale-ble/samples/route'

const DAY_MS = 24 * 60 * 60_000
const post = (at: number) => POST(new Request('http://x/api/scale-ble/samples', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ weightKg: 71.4, impedanceOhmsA: 500, impedanceOhmsB: 510, rawHex: 'ab12', measuredAt: new Date(at).toISOString() }),
}))

describe('POST /api/scale-ble/samples — a late weigh-in (#5012)', () => {
  beforeEach(() => { upsertBodyMetrics.mockClear(); insertScaleRawSample.mockClear() })

  it.each([8, 60, 170])('keeps a weigh-in %i days old on its own day', async days => {
    const at = Date.now() - days * DAY_MS
    expect((await post(at)).status).toBe(200)
    expect(insertScaleRawSample.mock.calls[0][1].measuredAt.getTime()).toBe(at)
    expect(upsertBodyMetrics.mock.calls[0][1][0].date).toBe(toAestDay(new Date(at), TZ))
  })

  it.each([
    ['measured_at_old', () => Date.now() - DEVICE_PAST_TOLERANCE_MS - DAY_MS],
    ['measured_at_ahead', () => Date.now() + 2 * DAY_MS],
  ])('answers %s and stores nothing', async (error, at) => {
    const res = await post(at())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error })
    expect(insertScaleRawSample).not.toHaveBeenCalled()
    expect(upsertBodyMetrics).not.toHaveBeenCalled()
  })
})
