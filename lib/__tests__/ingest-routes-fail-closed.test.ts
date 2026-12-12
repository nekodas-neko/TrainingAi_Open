/**
 * `client-error` is the pipe that fills `error_events`, which CLAUDE.md calls "the only view of
 * faults that never reach a human". A route that quietly stops recording is the one failure nobody
 * would notice, since its symptom is an absence.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Typed parameter, not zero-arg: `vi.fn(async () => …)` gives `mock.calls[0]` the tuple type `[]`,
// so reading `[0]` off it is a type error. Same shape as the login rate-limit mock fixed in #912.
// The row's shape is declared rather than left `unknown`, so the assertions below check against it
// instead of casting — a cast would happily agree with a field the route stopped writing.
const insertErrorEvent = vi.fn(async (_row: { message: string; stack: string | null; url: string | null; userAgent: string | null; source: string }) => undefined)
const getUserById = vi.fn(async () => ({ id: 'u-1', timezone: 'Australia/Brisbane' }))

vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ insertErrorEvent, getUserById }),
  getRepositoryAsync: async () => ({ insertErrorEvent, getUserById }),
}))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-1' } }) }))

import { POST as clientError } from '@/app/api/client-error/route'
import { _resetRateLimitL1 } from '@/lib/rate-limit'

const post = (handler: (req: never) => Promise<Response>, url: string, body: unknown, headers: Record<string, string> = {}) =>
  handler(new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers },
    body: JSON.stringify(body),
  }) as never)

beforeEach(() => {
  insertErrorEvent.mockClear()
})

describe('client-error records what it is given, and refuses what it cannot', () => {
  it('writes the event, truncating each field to its column bound', async () => {
    const res = await post(clientError, 'http://localhost/api/client-error', {
      message: 'm'.repeat(3000), stack: 's'.repeat(9000), url: 'u'.repeat(600),
    })
    expect(res.status).toBe(200)
    expect(insertErrorEvent).toHaveBeenCalledTimes(1)
    const row = insertErrorEvent.mock.calls[0][0]
    expect(row.source).toBe('client')
    expect(row.message).toHaveLength(2000)
    expect(row.stack).toHaveLength(8000)
    expect(row.url).toHaveLength(500)
  })

  it('refuses a body with no message rather than filing a blank fault', async () => {
    // A blank row in `error_events` is worse than none: the table is read by grouping on message,
    // so an empty one is a bucket that says nothing and hides how often it happened.
    for (const body of [{}, { message: '' }, { message: 42 }]) {
      insertErrorEvent.mockClear()
      const res = await post(clientError, 'http://localhost/api/client-error', body)
      expect(res.status).toBe(400)
      expect(insertErrorEvent).not.toHaveBeenCalled()
    }
  })

  it('keeps a null stack and url rather than coercing them to strings', async () => {
    const res = await post(clientError, 'http://localhost/api/client-error', { message: 'boom' })
    expect(res.status).toBe(200)
    const row = insertErrorEvent.mock.calls[0][0]
    expect(row.stack).toBeNull()
    expect(row.url).toBeNull()
  })
})

describe('client-error takes the native app\'s batches (#2913)', () => {
  const event = {
    message: 'Error: Invalid workout count.',
    screen: 'Workouts',
    apiPath: '/api/workout-data',
    appVersion: '0.4.2',
    buildCode: '57',
    platform: 'android',
  }

  it('writes one row per event, with where it happened in the url and user-agent columns', async () => {
    insertErrorEvent.mockClear()
    const res = await post(clientError, 'http://localhost/api/client-error', {
      events: [event, { ...event, apiPath: undefined, screen: 'Home' }],
    })
    expect(res.status).toBe(200)
    expect(insertErrorEvent).toHaveBeenCalledTimes(2)
    const [first, second] = insertErrorEvent.mock.calls.map((call) => call[0])
    expect(first).toMatchObject({
      source: 'client',
      message: 'Error: Invalid workout count.',
      stack: null,
      url: 'native://Workouts?api=/api/workout-data',
      userAgent: 'TrainingAi Preview/0.4.2 (57; android)',
    })
    expect(second.url).toBe('native://Home')
  })

  it('refuses a batch it cannot fully trust, and writes none of it', async () => {
    for (const body of [
      { events: [] },
      { events: Array.from({ length: 6 }, () => event) },
      { events: [event, { ...event, platform: 'web' }] },
      { events: [{ ...event, screen: 'Workouts?token=abc' }] },
      { events: [{ ...event, apiPath: '/api/workout-data?date=2026-10-19' }] },
      { events: [{ ...event, message: 'm'.repeat(501) }] },
    ]) {
      // client-error limits per user, not per IP, so the cases are kept from throttling each other.
      _resetRateLimitL1()
      insertErrorEvent.mockClear()
      const res = await post(clientError, 'http://localhost/api/client-error', body)
      expect(res.status).toBe(400)
      expect(insertErrorEvent).not.toHaveBeenCalled()
    }
  })
})
