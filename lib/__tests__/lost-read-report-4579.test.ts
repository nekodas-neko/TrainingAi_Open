// #4579 — a read a route answered with its empty value leaves one `error_events` row per person, local day
// and read name, carrying the error's class and message and nothing else. A healthy request reports
// nothing; a failing report never breaks the request and never leaves an unhandled rejection.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { reportServerError } from '@/lib/observability'
import { lostReads } from '../degraded-reads'
import { describeLostRead, lostReadReportCount, LOST_READ_REPORT_CAP, reportLostReadOnce, resetLostReadReports } from '../lost-read-report'

const sent = () => vi.mocked(reportServerError).mock.calls
const boom = () => Promise.reject(new Error('connection terminated unexpectedly'))
const ctx = (userId: string, tz = 'Australia/Brisbane') => ({ userId, route: 'cardio-week', tz })

describe('a lost read is reported once (#4579)', () => {
  beforeEach(() => {
    resetLostReadReports(); vi.mocked(reportServerError).mockReset()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T02:00:00Z') }) // 12:00 local
  })
  afterEach(() => { vi.useRealTimers() })

  it('reports once per person, local day and name however often the read is lost', async () => {
    for (let i = 0; i < 5; i++) await lostReads(ctx('p1')).settle('zone minutes', boom(), [])
    expect(sent()).toHaveLength(1)
    const [err, where] = sent()[0] as [Error, { userId: string; url: string }]
    expect(err.message).toBe('read lost: zone minutes (Error: connection terminated unexpectedly)')
    expect(where).toEqual({ userId: 'p1', url: 'cardio-week:lost-read' })
  })

  it('reports again for another name, another person and another local day, not for the same day in another zone', async () => {
    await lostReads(ctx('p1')).settle('zone minutes', boom(), [])
    await lostReads(ctx('p1')).settle('goals', boom(), null)
    await lostReads(ctx('p2')).settle('zone minutes', boom(), [])
    expect(sent()).toHaveLength(3)
    vi.setSystemTime(new Date('2026-12-11T02:00:00Z'))
    await lostReads(ctx('p1')).settle('zone minutes', boom(), [])
    expect(sent()).toHaveLength(4)
    // 22:00 UTC on the 11th is already the 12th in Brisbane: a new local day, not a new UTC day.
    vi.setSystemTime(new Date('2026-12-11T14:30:00Z'))
    await lostReads(ctx('p1')).settle('zone minutes', boom(), [])
    expect(sent()).toHaveLength(5)
  })

  it('a healthy request reports nothing and a read that resolves empty is never reported', async () => {
    const reads = lostReads(ctx('p1'))
    await reads.settle('zone minutes', Promise.resolve([]), [1])
    await reads.settle('goals', () => Promise.resolve(null), { x: 1 } as unknown)
    expect(sent()).toHaveLength(0)
    expect(reads.mark()).toEqual({})
  })

  it('a route that gives no context behaves exactly as before: named, never reported', async () => {
    const reads = lostReads()
    expect(await reads.settle('goals', boom(), 'empty')).toBe('empty')
    reads.lost('sleep', new Error('x'))
    expect(sent()).toHaveLength(0)
    expect(reads.mark()).toEqual({ degraded: ['goals', 'sleep'] })
  })

  it('lost(name, err) reports with the error it was given, and lost(name) alone does not', () => {
    const reads = lostReads(ctx('p1'))
    reads.lost('sleep')
    expect(sent()).toHaveLength(0)
    reads.lost('sleep', new Error('connection terminated unexpectedly'))
    expect(sent()).toHaveLength(1)
  })

  it('a report that throws does not break the answer', async () => {
    vi.mocked(reportServerError).mockImplementation(() => { throw new Error('observability is down') })
    const reads = lostReads(ctx('p1'))
    await expect(reads.settle('zone minutes', boom(), [])).resolves.toEqual([])
    expect(reads.mark()).toEqual({ degraded: ['zone minutes'] })
  })

  it('stays bounded: past the cap the memory is cleared, never grown', () => {
    for (let i = 0; i < LOST_READ_REPORT_CAP + 50; i++) reportLostReadOnce(ctx(`p${i}`), 'goals', new Error('x'))
    expect(lostReadReportCount()).toBeLessThanOrEqual(LOST_READ_REPORT_CAP)
    expect(sent()).toHaveLength(LOST_READ_REPORT_CAP + 50)
  })

  it('names only the error class and message: a query error gives its cause, never the statement', () => {
    const query = Object.assign(new Error('Failed query: select "weight_kg" from "body_metrics" where "user_id" = $1\nparams: abc-user-id'), { cause: new Error('connection terminated unexpectedly') })
    expect(describeLostRead(query)).toBe('Error: connection terminated unexpectedly')
    expect(describeLostRead(new Error('Failed query: select 1'))).toBe('Error: Failed query')
    expect(describeLostRead('weight 81.2')).toBe('non-error value thrown')
    expect(describeLostRead(new TypeError('x is not a function'))).toBe('TypeError: x is not a function')
  })

  // The error log is read by agents and this repository is public: a value the database echoes back in
  // its message must never be stored. The scrubber (`safeErrorText`) is what stands between the two.
  it('a value the database echoes in its error never reaches the report', async () => {
    const secret = 'made-up-secret-4579'
    const pg = Object.assign(new Error(`invalid input syntax for type uuid: "${secret}"`), { code: '22P02' })
    expect(describeLostRead(pg)).not.toContain(secret)
    expect(describeLostRead(pg)).toContain('uuid')
    const wrapped = Object.assign(new Error(`Failed query: select 1 where id = $1\nparams: ${secret}`), { cause: pg })
    expect(describeLostRead(wrapped)).not.toContain(secret)
    await lostReads(ctx('p9')).settle('sleep', Promise.reject(wrapped), [])
    expect(sent()).toHaveLength(1)
    expect((sent()[0][0] as Error).message).not.toContain(secret)
    expect(JSON.stringify(sent()[0])).not.toContain('select 1')
  })

  it('the treadmill-steps read hands its error back, so the route that names the loss can report it', async () => {
    const { readIndoorSteps } = await import('../health/indoor-steps')
    const failure = new Error('connection terminated unexpectedly')
    const lost = await readIndoorSteps({ listActivityLogs: async () => { throw failure } } as never, 'p1', '2026-12-01', '2026-12-10')
    expect(lost).toEqual({ logs: [], ok: false, error: failure })
    const fine = await readIndoorSteps({ listActivityLogs: async () => [] } as never, 'p1', '2026-12-01', '2026-12-10')
    expect(fine).toEqual({ logs: [], ok: true })
    const reads = lostReads(ctx('p1'))
    reads.lost('treadmill steps', lost.error)
    expect(sent()).toHaveLength(1)
    expect((sent()[0][0] as Error).message).toBe('read lost: treadmill steps (Error: connection terminated unexpectedly)')
  })
})
