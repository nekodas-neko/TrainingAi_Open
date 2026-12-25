// The unit project gives a test 20 s. The helper has to give up first, or the test fails with the runner's
// message and the helper's loop goes on to run the migration after the test is over.
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Pool } from 'pg'
import { runMigrationSql } from './migration-test-lock'

afterEach(() => vi.useRealTimers())

describe('runMigrationSql while users is never free', () => {
  it('gives up well inside a test’s own time limit, without running the migration', async () => {
    vi.useFakeTimers()
    const ran: string[] = []
    const pool = {
      connect: async () => ({
        query: async (q: string) => {
          if (q.startsWith('LOCK TABLE')) throw Object.assign(new Error('busy'), { code: '55P03' })
          ran.push(q)
        },
        release: () => {},
      }),
    } as unknown as Pool
    let failed = ''
    void runMigrationSql(pool, 'MIGRATION').catch((e: Error) => { failed = e.message })
    await vi.advanceTimersByTimeAsync(13_000)
    expect(failed).toContain('the migration did not run')
    expect(ran).not.toContain('MIGRATION')
  })
})
