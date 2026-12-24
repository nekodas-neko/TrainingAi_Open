// #4928: a day holding only blood oxygen from an aggregator gives readiness nothing to stand on, so
// the payload's `source` reads as it did before those readings were stored. Made-up values.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { monthFixture, fixtureRepo } from './fixtures/activity-day-fixtures'

let repo: Record<string, unknown>
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { buildReadinessPayload } from '@/lib/health/readiness-payload'

const TZ = 'Australia/Brisbane'
const TODAY = '2026-10-24'
const oxygenOnly = (spo2Source: string) => ({ id: 'o', userId: 'u1', date: TODAY, spo2Pct: 96, spo2Source, createdAt: new Date(`${TODAY}T00:00:00Z`) })

async function sourceFor(rows: object[]) {
  repo = {
    ...fixtureRepo(monthFixture(TODAY, TZ)),
    listBodyMetrics: async () => rows,
    listSleepSessions: async () => [],
    getOuraDailySummaries: async () => [],
  }
  return (await buildReadinessPayload('u1', TZ)).source
}

describe('readiness source over blood oxygen that is not scored', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T05:00:00Z`))
  })
  afterEach(() => vi.useRealTimers())

  it('is none when that is all there is', async () => {
    expect(await sourceFor([])).toBe('none')
    expect(await sourceFor([oxygenOnly('health_connect_native')])).toBe('none')
  })

  it('stays custom for a row with anything else, or a device\'s own blood oxygen', async () => {
    expect(await sourceFor([{ ...oxygenOnly('health_connect_native'), weightKg: 70 }])).toBe('custom')
    expect(await sourceFor([oxygenOnly('oura_cloud')])).toBe('custom')
  })
})
