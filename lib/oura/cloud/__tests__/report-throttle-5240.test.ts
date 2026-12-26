// #5240: the throttle was keyed on the kind alone, so one account's fault held back another's for an
// hour (or a day) and the second account left no row at all.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { OURA_REPORT_INTERVAL_MS, reportOuraCloudIssue, resetOuraCloudReportThrottle } from '@/lib/oura/cloud/report'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const FIRST = '11111111-1111-4111-8111-111111111111'
const SECOND = '22222222-2222-4222-8222-222222222222'
const send = (userId: string | undefined, at: number) => reportOuraCloudIssue('reconcile:failed', 'made up', { userId }, at)

describe('the Oura report throttle', () => {
  beforeEach(() => resetOuraCloudReportThrottle())

  it('holds each account separately, and a report with no account on its own', () => {
    expect([send(FIRST, 0), send(SECOND, 1), send(undefined, 2)]).toEqual([true, true, true])
    expect([send(FIRST, 3), send(SECOND, 4), send(undefined, 5)]).toEqual([false, false, false])
    expect(send(FIRST, OURA_REPORT_INTERVAL_MS)).toBe(true)
  })
})
