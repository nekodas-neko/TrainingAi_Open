// #5227 — a sleep period Oura moves to another day takes its HRV and resting heart rate with it.
//
// Against a real Postgres (skips without DATABASE_URL). Oura is not called: spec-shaped, made-up
// documents are written through `writeOuraCloudData`, the path the webhook and backfill use.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { sleepPeriod } from '@/lib/oura/cloud/__tests__/fixtures'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000005227'
const [PREV, DAY, NEXT] = ['2026-10-09', '2026-10-10', '2026-10-11']

/** A night waking on `day`. The fixture's series give HRV 54.5 and resting HR 47. */
const nightOn = (day: string, before: string, extra: Record<string, unknown> = {}) => ({
  ...sleepPeriod, day, bedtime_start: `${before}T22:30:00+10:00`, bedtime_end: `${day}T06:30:00+10:00`, ...extra,
})
const other = { id: 'sl-2', lowest_heart_rate: 55, average_hrv: 33, hrv: null }
const napOn = (day: string) => ({
  ...sleepPeriod, id: 'nap-1', day, type: 'sleep', bedtime_start: `${day}T13:00:00+10:00`,
  bedtime_end: `${day}T14:00:00+10:00`, time_in_bed: 3600, total_sleep_duration: 3000, lowest_heart_rate: 61,
})

describe.skipIf(!canRun)('a sleep period Oura moves to another day (#5227)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
      [USER, 'issue-5227@example.com'])
  })
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) })
  beforeEach(async () => {
    for (const t of ['sleep_sessions', 'oura_cloud_sleep_periods', 'body_metrics']) {
      await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
    }
  })

  async function writeSleep(...docs: Record<string, unknown>[]) {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const { writeOuraCloudData } = await import('@/lib/oura/cloud/ingest')
    return writeOuraCloudData(repo, USER, mapOuraDocuments(docs.map(d => ({ type: 'sleep' as const, doc: SleepDoc.parse(d) }))), repo)
  }
  /** Date → [HRV, resting HR] for the days that hold either. */
  const vitals = async () => Object.fromEntries((await pool.query(
    `SELECT date::text AS date, hrv_ms, resting_heart_rate FROM body_metrics
      WHERE user_id = $1 AND (hrv_ms IS NOT NULL OR resting_heart_rate IS NOT NULL) ORDER BY date`, [USER]))
    .rows.map(r => [r.date, [r.hrv_ms, r.resting_heart_rate]]))

  it.each([['forward', NEXT, DAY], ['back', PREV, '2026-10-08']])('moved %s', async (_n, day, before) => {
    await writeSleep(nightOn(DAY, PREV))
    expect(await vitals()).toEqual({ [DAY]: [54.5, 47] })
    await writeSleep(nightOn(day, before))
    expect(await vitals()).toEqual({ [day]: [54.5, 47] })
  })

  it('moved onto a day that already has a night, which keeps its own figures', async () => {
    await writeSleep(nightOn(DAY, PREV), nightOn(NEXT, DAY, other))
    // Now a second, shorter period of the next day, clear of that day's night.
    await writeSleep({ ...nightOn(NEXT, DAY), bedtime_start: `${NEXT}T13:00:00+10:00`, bedtime_end: `${NEXT}T15:00:00+10:00`, total_sleep_duration: 6000 })
    expect(await vitals()).toEqual({ [NEXT]: [33, 55] })
  })

  it('leaves the old day to the period still on it', async () => {
    await writeSleep(nightOn(DAY, PREV), {
      ...nightOn(DAY, PREV, other), bedtime_start: `${DAY}T13:00:00+10:00`, bedtime_end: `${DAY}T15:00:00+10:00`, total_sleep_duration: 6000,
    })
    await writeSleep(nightOn(NEXT, DAY))
    expect(await vitals()).toEqual({ [DAY]: [33, 55], [NEXT]: [54.5, 47] })
  })

  it('keeps a value on the old day that Oura does not own', async () => {
    await writeSleep(nightOn(DAY, PREV))
    await pool.query(`UPDATE body_metrics SET hrv_ms = 71, source_map = source_map || '{"hrv_ms":"manual"}'
                       WHERE user_id = $1 AND date = $2`, [USER, DAY])
    await writeSleep(nightOn(NEXT, DAY))
    expect(await vitals()).toEqual({ [DAY]: [71, null], [NEXT]: [54.5, 47] })
  })

  it('a nap moved to another day changes neither day\'s figures', async () => {
    await writeSleep(nightOn(DAY, PREV), napOn(DAY))
    await writeSleep(napOn(NEXT))
    expect(await vitals()).toEqual({ [DAY]: [54.5, 47] })
  })
})
