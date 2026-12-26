// #3374 — our overnight HRV is stored on the night's own row, beside the source's average, and follows
// a revision, a retype and a delete as `body_metrics.hrv_ms` does.
//
// Against a real Postgres (skips without DATABASE_URL), written through `writeOuraCloudData`, the path
// the webhook and backfill use. Made-up numbers.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAY, sleepPeriod } from '@/lib/oura/cloud/__tests__/fixtures'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000003374'

describe.skipIf(!canRun)('our overnight HRV on the night row (#3374)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
      [USER, 'issue-3374-write@example.com'])
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })
  beforeEach(async () => {
    for (const t of ['sleep_sessions', 'oura_cloud_sleep_periods', 'body_metrics', 'oura_raw_samples', 'oura_tokens']) {
      await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
    }
    const { resetOuraCloudReportThrottle } = await import('@/lib/oura/cloud/report')
    resetOuraCloudReportThrottle()
  })

  async function writeSleep(...docs: Record<string, unknown>[]) {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const { writeOuraCloudData } = await import('@/lib/oura/cloud/ingest')
    return writeOuraCloudData(repo, USER, mapOuraDocuments(docs.map(d => ({ type: 'sleep' as const, doc: SleepDoc.parse(d) }))), repo)
  }
  const rows = async () => (await pool.query(
    `SELECT oura_id, overnight_hrv_ms::float AS ours, average_hrv_ms::float AS average, deleted_at IS NOT NULL AS deleted
       FROM sleep_sessions WHERE user_id = $1 ORDER BY sleep_start`, [USER])).rows
  const series = { interval: 300, items: [45, 47, 49, 51, 96], timestamp: '2026-10-09T22:30:00+10:00' }
  const night = { ...sleepPeriod, average_hrv: 70, hrv: series }
  const nap = {
    ...sleepPeriod, id: 'nap-1', type: 'late_nap', average_hrv: 80, hrv: series,
    bedtime_start: `${DAY}T14:00:00+10:00`, bedtime_end: `${DAY}T14:40:00+10:00`, total_sleep_duration: 1800,
  }

  it("stores the series median beside the source's average, which is untouched", async () => {
    await writeSleep(night)
    expect(await rows()).toEqual([expect.objectContaining({ ours: 49, average: 70 })])
  })

  it("writes the main period's row only", async () => {
    await writeSleep(night, nap)
    expect((await rows()).map(r => [r.oura_id, r.ours])).toEqual([[night.id, 49], ['nap-1', null]])
  })

  it('leaves it empty with no usable series, and a revision to none clears it', async () => {
    await writeSleep({ ...night, hrv: null })
    expect((await rows())[0]).toMatchObject({ ours: null, average: 70 })
    await writeSleep(night)
    expect((await rows())[0].ours).toBe(49)
    await writeSleep({ ...night, hrv: null })
    expect((await rows())[0].ours).toBeNull()
  })

  it('a retype away from a night clears it', async () => {
    await writeSleep(night)
    await writeSleep({ ...night, type: 'rest' })
    expect((await rows()).map(r => r.ours)).toEqual([null])
  })

  it('a delete clears it', async () => {
    await writeSleep(night)
    await repo.tombstoneOuraCloudSleep(USER, [night.id])
    await repo.syncOuraMainSleepBodyMetrics(USER, { days: [], ouraIds: [night.id] })
    expect(await rows()).toEqual([expect.objectContaining({ ours: null, deleted: true })])
  })

  it('a tombstoned night revived by another source does not bring the old figure back', async () => {
    await writeSleep(night)
    await pool.query(`UPDATE sleep_sessions SET deleted_at = NOW() WHERE user_id = $1`, [USER])
    await repo.upsertOuraSleep(USER, [{
      date: DAY, sleepStart: new Date(night.bedtime_start), sleepEnd: new Date(night.bedtime_end), durationHours: 7,
    }], 'health_connect')
    expect(await rows()).toEqual([expect.objectContaining({ ours: null, deleted: false })])
  })
})
