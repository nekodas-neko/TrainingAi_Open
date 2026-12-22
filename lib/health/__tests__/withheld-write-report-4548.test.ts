// #4548 — a write withheld for a lost read is reported once per person, day and kind of write, so a read
// that keeps failing all day leaves one `error_events` row, not one per open of the app.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { reportServerError } from '@/lib/observability'
import { reportWithheldOnce, reportStoredWithoutReadOnce, resetWithheldWriteReports } from '../withheld-write-report'

const sent = () => vi.mocked(reportServerError).mock.calls

describe('reportWithheldOnce', () => {
  beforeEach(() => { resetWithheldWriteReports(); vi.mocked(reportServerError).mockClear() })

  it('reports a person-day once however often it is hit', () => {
    for (let i = 0; i < 5; i++) reportWithheldOnce('p1', '2026-11-18', 'readiness-score', ['goals'])
    expect(sent()).toHaveLength(1)
  })

  it('reports again for another person, for another day, and for another kind of write', () => {
    reportWithheldOnce('p1', '2026-11-18', 'readiness-score', ['goals'])
    reportWithheldOnce('p2', '2026-11-18', 'readiness-score', ['goals'])
    reportWithheldOnce('p1', '2026-11-19', 'readiness-score', ['goals'])
    reportWithheldOnce('p1', '2026-11-18', 'sleep re-score', ['switch day'])
    expect(sent()).toHaveLength(4)
    // Each is told which person it concerns, and names its reads sorted.
    expect(sent().map(c => (c[1] as { userId: string }).userId)).toEqual(['p1', 'p2', 'p1', 'p1'])
    reportWithheldOnce('p9', '2026-11-18', 'readiness-score', ['switch day', 'goals'])
    expect(String((sent()[4][0] as Error).message)).toContain('(goals, switch day)')
  })
})

// #4581 — the other report: a write stored WITHOUT a read that fails the same way every time.
describe('reportStoredWithoutReadOnce', () => {
  beforeEach(() => { resetWithheldWriteReports(); vi.mocked(reportServerError).mockClear() })

  it('reports once per person, day and kind of write, and apart from a withheld write of the same kind', () => {
    for (let i = 0; i < 5; i++) reportStoredWithoutReadOnce('p1', '2026-11-18', 'set log', ['session phase'])
    expect(sent()).toHaveLength(1)
    reportStoredWithoutReadOnce('p2', '2026-11-18', 'set log', ['session phase'])
    reportStoredWithoutReadOnce('p1', '2026-11-19', 'set log', ['session phase'])
    reportStoredWithoutReadOnce('p1', '2026-11-18', 'workout finish', ['session phase'])
    reportWithheldOnce('p1', '2026-11-18', 'set log', ['session phase'])
    expect(sent()).toHaveLength(5)
    expect(String((sent()[0][0] as Error).message)).toBe('set log stored for 2026-11-18 without a read it is built on, which keeps failing (session phase)')
  })
})
