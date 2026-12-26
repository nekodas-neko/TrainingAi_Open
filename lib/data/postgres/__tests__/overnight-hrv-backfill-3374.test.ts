// #3374 — past nights are filled from the stored series by a command that writes nothing unless told to,
// and running it again changes nothing. Against a real Postgres (skips without DATABASE_URL); the
// command itself is run as a process. Made-up numbers.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { sleepPeriod } from '@/lib/oura/cloud/__tests__/fixtures'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000033742'
const run = promisify(execFile)

describe.skipIf(!canRun)('backfill of our overnight HRV (#3374)', () => {
  let pool: import('pg').Pool
  const rows = async () => (await pool.query(
    `SELECT overnight_hrv_ms::float AS ours, average_hrv_ms::float AS average FROM sleep_sessions WHERE user_id = $1`, [USER])).rows
  const command = (...args: string[]) => run('node', ['scripts/backfill-overnight-hrv.cjs', ...args], { env: process.env })

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')`,
      [USER, 'issue-3374-backfill@example.com'])
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const { writeOuraCloudData } = await import('@/lib/oura/cloud/ingest')
    const doc = {
    expect(dry.stdout).toContain('To undo: roll back to 1.557.0')
      ...sleepPeriod, id: 'backfill-1', average_hrv: 70,
      hrv: { interval: 300, items: [45, 47, 49, 51, 96], timestamp: '2026-10-09T22:30:00+10:00' },
    }
    await writeOuraCloudData(repo, USER, mapOuraDocuments([{ type: 'sleep', doc: SleepDoc.parse(doc) }]), repo)
    // As a night stored before the column existed.
    await pool.query(`UPDATE sleep_sessions SET overnight_hrv_ms = NULL WHERE user_id = $1`, [USER])
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('dry run counts and writes nothing; --apply fills only our column; a second run finds nothing', async () => {
    const { backfillOvernightHrv } = await import('@/lib/data/postgres/overnight-hrv-backfill')
    const dry = await command()
    expect(dry.stdout).toContain('DRY RUN, nothing written')
    expect(dry.stdout).not.toContain('49')
    expect(await rows()).toEqual([{ ours: null, average: 70 }])

    await command('--apply')
    expect(await rows()).toEqual([{ ours: 49, average: 70 }])

    // Other suites' users may hold nights of their own, so the second run is judged on this one's row.
    await backfillOvernightHrv({ apply: true })
    expect(await rows()).toEqual([{ ours: 49, average: 70 }])
  }, 60_000)

  it('refuses an argument it does not know, so a mistyped flag cannot write', async () => {
    await expect(command('--aply')).rejects.toMatchObject({ stderr: expect.stringContaining('unknown argument') })
  }, 60_000)
})
