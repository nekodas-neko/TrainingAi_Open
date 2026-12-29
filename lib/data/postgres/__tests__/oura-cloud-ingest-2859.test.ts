// #2859 — Oura Cloud documents land in Postgres as `oura_cloud`, one field at a time, idempotently, and
// never over a better source.
//
// Runs against a real Postgres (DATABASE_URL) and skips without one. Oura is mocked at `fetch` from
// spec-shaped documents (`lib/oura/cloud/__tests__/fixtures.ts`); nothing reaches Oura.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OURA_API_BASE, type OuraOAuthConfig } from '@/lib/oura/cloud/config'
import { encryptOuraToken } from '@/lib/oura/cloud/token-cipher'
import { DAY, FIXTURES, heartRateRows, jsonResponse, OURA_USER, sleepPeriod } from '@/lib/oura/cloud/__tests__/fixtures'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000002859'
const CONFIG: OuraOAuthConfig = { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'http://localhost:3000/api/oura/callback' }
const DOC = `${OURA_API_BASE}/v2/usercollection/`

/** Oura, answering one document by id, a date range of a type, and the heart-rate series. */
function fakeOura(): typeof fetch {
  const byPath: Record<string, unknown> = {
    daily_readiness: FIXTURES.daily_readiness, daily_sleep: FIXTURES.daily_sleep, daily_activity: FIXTURES.daily_activity,
    daily_spo2: FIXTURES.daily_spo2, daily_stress: FIXTURES.daily_stress, daily_resilience: FIXTURES.daily_resilience,
    daily_cardiovascular_age: FIXTURES.daily_cardiovascular_age, vO2_max: FIXTURES.vo2_max, sleep: FIXTURES.sleep, workout: FIXTURES.workout,
    session: FIXTURES.session, sleep_time: FIXTURES.sleep_time,
    enhanced_tag: FIXTURES.enhanced_tag, tag: FIXTURES.tag, rest_mode_period: FIXTURES.rest_mode_period,
  }
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    if (!url.href.startsWith(DOC)) return new Response('', { status: 500 })
    const [path, id] = url.pathname.replace('/v2/usercollection/', '').split('/')
    if (path === 'heartrate') return jsonResponse({ data: heartRateRows, next_token: null })
    const doc = byPath[path]
    if (!doc) return new Response('', { status: 404 })
    if (id) return (doc as { id: string }).id === decodeURIComponent(id) ? jsonResponse(doc) : new Response('', { status: 404 })
    return jsonResponse({ data: [doc], next_token: null })
  }) as typeof fetch
}

describe.skipIf(!canRun)('Oura Cloud ingest into Postgres (#2859)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const savedKey = process.env.OURA_TOKEN_KEY

  beforeAll(async () => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', 'Australia/Brisbane', true)
       ON CONFLICT (id) DO NOTHING`, [USER, 'issue-2859@example.com'])
  })

  afterAll(async () => {
    process.env.OURA_TOKEN_KEY = savedKey
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER]) // cascades every table below
  })

  beforeEach(async () => {
    for (const t of ['oura_daily', 'body_metrics', 'sleep_sessions', 'oura_workouts', 'oura_heartrate', 'oura_tokens',
      'oura_cloud_sleep_periods', 'oura_cloud_daily', 'oura_sessions', 'oura_raw_samples',
      'source_day_tags', 'source_rest_periods']) {
      await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
    }
    await repo.saveOuraCloudTokens(USER, {
      accessToken: encryptOuraToken('acc', USER, 'access_token'),
      refreshToken: encryptOuraToken('ref', USER, 'refresh_token'),
      expiresAt: new Date(Date.now() + 86_400_000), scope: 'extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session extapi:spo2 extapi:heart_health extapi:stress extapi:tag', ouraUserId: OURA_USER,
    })
    vi.stubGlobal('fetch', fakeOura())
  })
  afterEach(() => vi.unstubAllGlobals())

  const one = async (sql: string) => (await pool.query(sql, [USER])).rows[0]
  const rawArchiveCount = async () =>
    Number((await pool.query(`SELECT (SELECT count(*) FROM oura_raw_samples WHERE user_id = $1) + (SELECT count(*) FROM oura_raw_packed WHERE user_id = $1) AS n`, [USER])).rows[0].n)

  /** Every fixture as a webhook event. Returns who a heart-rate catch-up was started for; the
   *  catch-up itself is not started, so no background write races these tests' counts. */
  async function webhookAll(): Promise<string[]> {
    const { handleOuraWebhookEvent } = await import('@/lib/oura/cloud/webhook')
    const heartRateFor: string[] = []
    for (const [type, doc] of Object.entries(FIXTURES)) {
      const out = await handleOuraWebhookEvent({ repo, config: CONFIG, heartRate: u => heartRateFor.push(u) }, { event_type: 'update', data_type: type, object_id: doc.id, user_id: OURA_USER })
      expect(out.result, type).toBe('written')
    }
    return heartRateFor
  }

  it('routes the event to the user and lands every field with oura_cloud provenance', async () => {
    const before = await rawArchiveCount()
    await webhookAll()

    const daily = await one(`SELECT * FROM oura_daily WHERE user_id = $1`)
    const dailyCols = [
      'readiness_score', 'temperature_deviation', 'temperature_trend_deviation',
      'sleep_score', 'activity_score', 'active_calories', 'total_calories', 'equivalent_walking_distance',
      'high_activity_time_sec', 'medium_activity_time_sec', 'low_activity_time_sec', 'sedentary_time_sec', 'non_wear_time_sec',
      'resting_time_sec', 'avg_met_minutes', 'high_activity_met_minutes', 'medium_activity_met_minutes',
      'low_activity_met_minutes', 'stress_high', 'recovery_high', 'vo2_max', 'vascular_age', 'pulse_wave_velocity',
      'resilience_level', 'resilience_contributors', 'breathing_disturbance_index',
      // #3077: Oura's sleep_time.
      'recommended_bedtime_start', 'recommended_bedtime_end', 'sleep_time_status', 'sleep_time_recommendation',
    ]
    for (const c of dailyCols) {
      expect(daily[c], c).not.toBeNull()
      expect(daily.source_map[c], c).toBe('oura_cloud')
    }
    // Held back until #2860 (#2895 review): these would replace our own on the Sleep and Activity screens.
    for (const c of ['readiness_contributors', 'sleep_contributors', 'activity_contributors', 'day_summary']) {
      expect(daily[c], c).toBeNull()
    }
    expect(daily.date.toISOString?.() ?? daily.date).toContain('2026-10-')
    expect(daily.stress_high).toBe(5400)

    const body = await one(`SELECT steps, active_calories, spo2_pct, hrv_ms, resting_heart_rate, source_map FROM body_metrics WHERE user_id = $1`)
    expect(body).toMatchObject({ steps: 9123, active_calories: 512, spo2_pct: 96.4, hrv_ms: 54.5, resting_heart_rate: 47 })
    for (const c of ['steps', 'active_calories', 'spo2_pct', 'hrv_ms', 'resting_heart_rate']) expect(body.source_map[c], c).toBe('oura_cloud')

    const sleep = await one(`SELECT * FROM sleep_sessions WHERE user_id = $1`)
    for (const c of ['duration_hours', 'deep_sleep_hours', 'rem_sleep_hours', 'light_sleep_hours', 'awake_hours', 'efficiency',
      'onset_latency_sec', 'average_hrv_ms', 'avg_heart_rate', 'lowest_heart_rate', 'restless_periods', 'respiratory_rate',
      'sleep_phase_5_min', 'time_in_bed_hours']) {
      expect(sleep[c], c).not.toBeNull()
      expect(sleep.source_map[c], c).toBe('oura_cloud')
    }
    expect(sleep.oura_id).toBe('sl-1')
    expect(sleep.deleted_at).toBeNull()

    const workout = await one(`SELECT * FROM oura_workouts WHERE user_id = $1`)
    expect(workout).toMatchObject({ id: 'wo-1', activity: 'running', calories: 420.5, distance_m: 6012.3, intensity: 'moderate', source: 'autodetected', reviewed: false, label: 'Morning run' })

    expect(await rawArchiveCount()).toBe(before)
  })

  // #2982: every field this batch reads lands non-null in its column, from spec-shaped documents.
  it('lands every new field non-null in the tables no screen reads', async () => {
    await webhookAll()
    const period = await one(`SELECT * FROM oura_cloud_sleep_periods WHERE user_id = $1`)
    for (const [c, v] of Object.entries(period)) expect(v, c).not.toBeNull()
    expect(period).toMatchObject({
      oura_id: 'sl-1', sleep_type: 'long_sleep', sleep_phase_30_sec: '4422113', movement_30_sec: '1121341',
      sleep_algorithm_version: 'v2', low_battery_alert: false, sleep_analysis_reason: 'foreground_sleep_analysis', period: 0, ring_id: 'ring-enc-1',
    })
    expect(period.heart_rate).toEqual(sleepPeriod.heart_rate)
    expect(period.hrv).toEqual(sleepPeriod.hrv)
    expect(period.bedtime_start.toISOString()).toBe('2026-10-09T12:30:00.000Z')
    // It joins to the night on Oura's id.
    expect((await one(`SELECT count(*) AS n FROM sleep_sessions s JOIN oura_cloud_sleep_periods p ON p.user_id = s.user_id AND p.oura_id = s.oura_id WHERE s.user_id = $1`)).n).toBe('1')

    const day = await one(`SELECT * FROM oura_cloud_daily WHERE user_id = $1`)
    for (const [c, v] of Object.entries(day)) expect(v, c).not.toBeNull()
    expect(day).toMatchObject({
      class_5_min: '0123345', inactivity_alerts: 1, sedentary_met_minutes: 10, target_calories: 500, target_meters: 10000, meters_to_target: 1200,
      readiness_contributors: FIXTURES.daily_readiness.contributors, sleep_contributors: FIXTURES.daily_sleep.contributors,
      activity_contributors: FIXTURES.daily_activity.contributors, day_summary: 'normal',
    })
    expect(day.met).toEqual(FIXTURES.daily_activity.met)

    const session = await one(`SELECT * FROM oura_sessions WHERE user_id = $1`)
    // `deleted_at` is ours, not Oura's: a live session has none (#3153).
    for (const [c, v] of Object.entries(session)) if (c !== 'deleted_at') expect(v, c).not.toBeNull()
    expect(session.deleted_at).toBeNull()
    expect(session).toMatchObject({ oura_id: 'se-1', session_type: 'breathing', mood: 'good', motion_count: FIXTURES.session.motion_count })

    // Oura's contributors and stress label never reach the columns the screens read.
    const daily = await one(`SELECT readiness_contributors, sleep_contributors, activity_contributors, day_summary FROM oura_daily WHERE user_id = $1`)
    expect(daily).toEqual({ readiness_contributors: null, sleep_contributors: null, activity_contributors: null, day_summary: null })
  })

  it('sets only the fields each document carries on oura_cloud_daily, so separate events do not erase each other', async () => {
    await webhookAll()
    await repo.upsertOuraCloudDaily(USER, [{ date: DAY, daySummary: 'stressful' }])
    const day = await one(`SELECT day_summary, class_5_min, readiness_contributors FROM oura_cloud_daily WHERE user_id = $1`)
    expect(day).toEqual({ day_summary: 'stressful', class_5_min: '0123345', readiness_contributors: FIXTURES.daily_readiness.contributors })
  })

  it('is idempotent: the same events twice leave the same rows', async () => {
    await webhookAll()
    const snap = async () => ({
      daily: (await pool.query(`SELECT * FROM oura_daily WHERE user_id = $1`, [USER])).rows.map(r => ({ ...r, synced_at: null })),
      body: (await pool.query(`SELECT * FROM body_metrics WHERE user_id = $1`, [USER])).rows.map(r => ({ ...r, updated_at: null })),
      sleep: (await pool.query(`SELECT * FROM sleep_sessions WHERE user_id = $1`, [USER])).rows.map(r => ({ ...r, updated_at: null })),
      workouts: (await pool.query(`SELECT * FROM oura_workouts WHERE user_id = $1`, [USER])).rows,
      periods: (await pool.query(`SELECT * FROM oura_cloud_sleep_periods WHERE user_id = $1`, [USER])).rows.map(r => ({ ...r, updated_at: null })),
      cloudDaily: (await pool.query(`SELECT * FROM oura_cloud_daily WHERE user_id = $1`, [USER])).rows.map(r => ({ ...r, updated_at: null })),
      sessions: (await pool.query(`SELECT * FROM oura_sessions WHERE user_id = $1`, [USER])).rows.map(r => ({ ...r, updated_at: null })),
    })
    const first = await snap()
    await webhookAll()
    expect(await snap()).toEqual(first)
  })

  it('never overwrites the ring\'s BLE values or a manual entry; fills only what is empty', async () => {
    await repo.upsertOuraDaily(USER, [{ date: DAY, nonWearTimeSec: 600 }], 'oura_ble')
    await repo.upsertBodyMetrics(USER, [{ date: DAY, hrvMs: 70, restingHeartRate: 50 }], 'oura_ble')
    await repo.upsertBodyMetrics(USER, [{ date: DAY, steps: 12000 }], 'manual')
    await webhookAll()
    const daily = await one(`SELECT non_wear_time_sec, readiness_score, source_map FROM oura_daily WHERE user_id = $1`)
    expect(daily.non_wear_time_sec).toBe(600)
    expect(daily.source_map.non_wear_time_sec).toBe('oura_ble')
    expect(daily.readiness_score).toBe(82)
    const body = await one(`SELECT hrv_ms, resting_heart_rate, steps, spo2_pct, source_map FROM body_metrics WHERE user_id = $1`)
    expect(body).toMatchObject({ hrv_ms: 70, resting_heart_rate: 50, steps: 12000, spo2_pct: 96.4 })
    expect(body.source_map).toMatchObject({ hrv_ms: 'oura_ble', steps: 'manual', spo2_pct: 'oura_cloud' })
  })

  it('does not duplicate a night another source already holds', async () => {
    // The ring's rollup recorded the same night, starting four minutes later.
    await repo.upsertOuraSleep(USER, [{
      ouraId: 'ble:1', date: DAY, sleepStart: new Date('2026-10-09T12:34:00Z'), sleepEnd: new Date('2026-10-09T20:28:00Z'), durationHours: 7.1,
    }], 'oura_ble')
    const out = await repo.upsertOuraCloudSleep(USER, (await import('@/lib/oura/cloud/documents')).mapOuraDocuments(
      [{ type: 'sleep', doc: (await import('@/lib/oura/cloud/documents')).SleepDoc.parse(sleepPeriod) }]).sleep)
    expect(out).toEqual({ written: 0, skippedOverlap: 1, yielded: 0 })
    const rows = (await pool.query(`SELECT oura_id, duration_hours FROM sleep_sessions WHERE user_id = $1 AND deleted_at IS NULL`, [USER])).rows
    expect(rows).toEqual([{ oura_id: 'ble:1', duration_hours: 7.1 }])
  })

  // #2998. The ring's last frame sets the switch day (`getOuraCloudSwitchDay`): one frame received at
  // local midday on `day`. The frame is test-only; the assertions only count the archive.
  const lastRingFrameOn = (day: string) => pool.query(
    `INSERT INTO oura_raw_samples (user_id, ring_timestamp_ds, tag, event_name, body_hex, epoch, recorded_at)
     VALUES ($1, 1, 1, 'test', '00', 0, ($2::date + time '12:00') AT TIME ZONE 'Australia/Brisbane')`, [USER, day])
  // The ring's partial night on the switch day: it stopped sending at 00:15, mid-night.
  const partialRingNight = { ouraId: 'ble:partial', date: DAY, sleepStart: new Date('2026-10-09T12:34:00Z'), sleepEnd: new Date('2026-10-09T14:15:00Z'), durationHours: 1.6 }
  const cloudSleep = async () => {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    return mapOuraDocuments([{ type: 'sleep', doc: SleepDoc.parse(sleepPeriod) }]).sleep
  }
  const nights = async () => (await pool.query(
    `SELECT oura_id, deleted_at IS NOT NULL AS gone FROM sleep_sessions WHERE user_id = $1 ORDER BY oura_id`, [USER])).rows

  it('lets Oura\'s night replace a partial ring night on the switch day, and the ring cannot take it back (#2998)', async () => {
    await lastRingFrameOn(DAY)
    const before = await rawArchiveCount()
    await repo.upsertOuraSleep(USER, [partialRingNight], 'oura_ble')

    expect(await repo.upsertOuraCloudSleep(USER, await cloudSleep())).toMatchObject({ written: 1, skippedOverlap: 0 })
    // The ring's night is tombstoned, not deleted, so a device that holds it learns it is gone.
    expect(await nights()).toEqual([{ oura_id: 'ble:partial', gone: true }, { oura_id: 'sl-1', gone: false }])

    // A Redecode re-rolls the same frames: the ring's night stays down beside Oura's.
    const client = await import('@/lib/data/postgres/client')
    const { createPostgresRollupIO } = await import('@/lib/data/postgres/rollup-io')
    const io = createPostgresRollupIO({
      db: client.getDb(), userId: USER,
      getOuraClockAnchor: async () => null, getOuraClockAnchors: async () => [], upsertBodyMetrics: async () => {},
      getBodyFatCalibration: async () => null, refitDaytimeHrvModel: async () => {}, listSleepSessions: async () => [],
    })
    await io.upsertSleepSessions([partialRingNight])
    await io.tombstoneBleSleepSessionsExcept([DAY], [partialRingNight.sleepStart])
    expect(await nights()).toEqual([{ oura_id: 'ble:partial', gone: true }, { oura_id: 'sl-1', gone: false }])

    // Oura re-sending the night changes nothing.
    expect(await repo.upsertOuraCloudSleep(USER, await cloudSleep())).toMatchObject({ written: 1, skippedOverlap: 0 })
    expect(await nights()).toEqual([{ oura_id: 'ble:partial', gone: true }, { oura_id: 'sl-1', gone: false }])
    expect(await rawArchiveCount()).toBe(before)
  })

  it('keeps the ring\'s night before the switch day (#2998)', async () => {
    await lastRingFrameOn('2026-10-11')
    await repo.upsertOuraSleep(USER, [partialRingNight], 'oura_ble')
    expect(await repo.upsertOuraCloudSleep(USER, await cloudSleep())).toEqual({ written: 0, skippedOverlap: 1, yielded: 0 })
    expect(await nights()).toEqual([{ oura_id: 'ble:partial', gone: false }])
  })

  // #3080: a device night always wins over a typed one (#2338), so a manual night no longer blocks
  // Oura's. Oura's period is written and the manual night is left live: readers show the device night
  // over it (`preferDeviceNights`), and it shows again if Oura's night goes (#3106 review).
  it("writes Oura's night over a manual one and leaves the manual night alone (#3080)", async () => {
    await pool.query(
      `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours, manual_entry)
       VALUES ($1, $2, '2026-10-09T12:00:00Z', '2026-10-09T20:00:00Z', 8, true)`, [USER, DAY])
    expect(await repo.upsertOuraCloudSleep(USER, await cloudSleep())).toEqual({ written: 1, skippedOverlap: 0, yielded: 0 })
    const rows = (await pool.query(`SELECT manual_entry, oura_id, deleted_at IS NOT NULL AS gone FROM sleep_sessions WHERE user_id = $1 ORDER BY manual_entry`, [USER])).rows
    expect(rows).toEqual([{ manual_entry: false, oura_id: 'sl-1', gone: false }, { manual_entry: true, oura_id: null, gone: false }])
    expect((await repo.listSleepSessions(USER, DAY, DAY)).map(r => r.ouraId)).toEqual(['sl-1'])
  })

  it('follows a period Oura moved to a new start, and tombstones one Oura deleted', async () => {
    const { mapOuraDocuments, SleepDoc } = await import('@/lib/oura/cloud/documents')
    const write = (doc: unknown) => repo.upsertOuraCloudSleep(USER, mapOuraDocuments([{ type: 'sleep', doc: SleepDoc.parse(doc) }]).sleep)
    await write(sleepPeriod)
    const [{ id }] = (await pool.query(`SELECT id FROM sleep_sessions WHERE user_id = $1`, [USER])).rows
    // Oura re-analyses the night: a later start, a later end, and (past midnight) the next day.
    await write({ ...sleepPeriod, day: '2026-10-11', bedtime_start: '2026-10-09T22:40:00+10:00', bedtime_end: '2026-10-10T07:15:00+10:00', total_sleep_duration: 25500 })
    const moved = (await pool.query(`SELECT id, date::text AS date, sleep_start, sleep_end, duration_hours FROM sleep_sessions WHERE user_id = $1`, [USER])).rows
    expect(moved).toHaveLength(1)
    expect(moved[0].id).toBe(id)
    expect(moved[0].sleep_start.toISOString()).toBe('2026-10-09T12:40:00.000Z')
    expect(moved[0].sleep_end.toISOString()).toBe('2026-10-09T21:15:00.000Z')
    expect(moved[0].date).toBe('2026-10-11')
    expect(moved[0].duration_hours).toBeCloseTo(25500 / 3600, 5)

    // Re-sent with only its end moved (same start): the end and day still follow.
    await write({ ...sleepPeriod, day: '2026-10-10', bedtime_start: '2026-10-09T22:40:00+10:00', bedtime_end: '2026-10-10T06:50:00+10:00' })
    const same = await one(`SELECT id, date::text AS date, sleep_end FROM sleep_sessions WHERE user_id = $1`)
    expect(same.id).toBe(id)
    expect(same.sleep_end.toISOString()).toBe('2026-10-09T20:50:00.000Z')
    expect(same.date).toBe('2026-10-10')

    await repo.upsertOuraCloudSleepPeriods(USER, mapOuraDocuments([{ type: 'sleep', doc: SleepDoc.parse(sleepPeriod) }]).sleepPeriods)
    const { handleOuraWebhookEvent } = await import('@/lib/oura/cloud/webhook')
    expect(await handleOuraWebhookEvent({ repo, config: CONFIG, heartRate: () => {} }, { event_type: 'delete', data_type: 'sleep', object_id: 'sl-1', user_id: OURA_USER }))
      .toEqual({ result: 'deleted', rows: 1 })
    const gone = await one(`SELECT deleted_at FROM sleep_sessions WHERE user_id = $1`)
    expect(gone.deleted_at).not.toBeNull()
    // The period's detail stays, marked deleted (#2982).
    expect(await one(`SELECT sleep_type, heart_rate IS NOT NULL AS kept FROM oura_cloud_sleep_periods WHERE user_id = $1`)).toEqual({ sleep_type: 'deleted', kept: true })
  })

  it('keeps a workout\'s reviewed flag when Oura re-sends it', async () => {
    await webhookAll()
    // The review card that set it is gone (#3875); the flag still marks a dismissal the budget honours.
    expect((await pool.query(`UPDATE oura_workouts SET reviewed = true WHERE user_id = $1 AND id = 'wo-1'`, [USER])).rowCount).toBe(1)
    await webhookAll()
    expect((await one(`SELECT reviewed FROM oura_workouts WHERE user_id = $1`)).reviewed).toBe(true)
  })

  // #2895 review, item 3: Oura has no heart-rate webhook; sleep, activity and workout events start a
  // catch-up from the newest Cloud point, which lands through the same cover-aware upsert.
  it('catches heart rate up after the events that mean the ring synced', async () => {
    expect(await webhookAll()).toEqual([USER, USER, USER])
    const { catchUpOuraCloudHeartRate } = await import('@/lib/oura/cloud/webhook')
    const now = Date.parse('2026-10-12T00:00:00Z')
    expect(await catchUpOuraCloudHeartRate({ repo, config: CONFIG }, USER, now)).toBe(2)
    const rows = (await pool.query(`SELECT bpm, source, context FROM oura_heartrate WHERE user_id = $1 ORDER BY timestamp`, [USER])).rows
    // #2982: provenance stays `oura_cloud`; Oura's own label is kept beside it.
    expect(rows).toEqual([{ bpm: 61, source: 'oura_cloud', context: 'awake' }, { bpm: 64, source: 'oura_cloud', context: 'awake' }])
    expect((await repo.getLatestOuraCloudHeartrateAt(USER, new Date(now - 7 * 86_400_000)))?.toISOString()).toBe('2026-10-10T00:05:00.000Z')
    expect(await repo.getLatestOuraCloudHeartrateAt(USER, new Date('2026-10-11T00:00:00Z'))).toBeNull()
  })

  // #2982: a point stored before labels were kept gets its label when Oura's series is read again.
  it('fills the label on a Cloud point stored without one', async () => {
    await repo.upsertOuraCloudHeartrate(USER, [{ timestamp: new Date('2026-10-10T00:00:00Z'), bpm: 61 }], 'Australia/Brisbane')
    expect((await one(`SELECT context FROM oura_heartrate WHERE user_id = $1`)).context).toBeNull()
    await repo.upsertOuraCloudHeartrate(USER, [{ timestamp: new Date('2026-10-10T00:00:00Z'), bpm: 61, context: 'rest' }], 'Australia/Brisbane')
    expect(await one(`SELECT bpm, source, context FROM oura_heartrate WHERE user_id = $1`)).toEqual({ bpm: 61, source: 'oura_cloud', context: 'rest' })
  })

  it('writes Cloud heart rate only where no ring or strap row covers it', async () => {
    await repo.upsertOuraHeartrate(USER, [{ timestamp: new Date('2026-10-10T00:06:00Z'), bpm: 70, source: 'ble' }])
    const n = await repo.upsertOuraCloudHeartrate(USER, [
      { timestamp: new Date('2026-10-09T23:50:00Z'), bpm: 61 },
      { timestamp: new Date('2026-10-10T00:05:00Z'), bpm: 64 },
    ], 'Australia/Brisbane')
    expect(n.offered).toBe(1)
    expect(n.changed).toBe(1)
    const rows = (await pool.query(`SELECT timestamp, bpm, source FROM oura_heartrate WHERE user_id = $1 ORDER BY timestamp`, [USER])).rows
    expect(rows.map(r => [r.timestamp.toISOString(), r.bpm, r.source])).toEqual([
      ['2026-10-09T23:50:00.000Z', 61, 'oura_cloud'],
      ['2026-10-10T00:06:00.000Z', 70, 'ble'],
    ])
  })

  it('backfills a date range idempotently, and a dry run writes nothing', async () => {
    const { backfillOuraCloud } = await import('@/lib/oura/cloud/backfill')
    const opts = { from: '2026-10-01', to: '2026-10-12', heartRate: true, tz: 'Australia/Brisbane' }
    const dry = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...opts, dryRun: true })
    expect(dry.ok && dry.report.counts).toMatchObject({ dailyRows: 1, bodyRows: 1, sleepWritten: 1, workouts: 1 })
    expect(Number((await one(`SELECT count(*) AS n FROM oura_daily WHERE user_id = $1`)).n)).toBe(0)
    expect(Number((await one(`SELECT count(*) AS n FROM oura_heartrate WHERE user_id = $1`)).n)).toBe(0)

    const count = async () => Object.fromEntries(await Promise.all(['oura_daily', 'body_metrics', 'sleep_sessions', 'oura_workouts', 'oura_heartrate',
      'oura_cloud_sleep_periods', 'oura_cloud_daily', 'oura_sessions']
      .map(async t => [t, Number((await pool.query(`SELECT count(*) AS n FROM ${t} WHERE user_id = $1`, [USER])).rows[0].n)])))
    const first = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...opts, dryRun: false })
    expect(first.ok && first.report.stoppedEarly).toBeNull()
    const after1 = await count()
    expect(after1).toEqual({
      oura_daily: 1, body_metrics: 1, sleep_sessions: 1, oura_workouts: 1, oura_heartrate: 2,
      oura_cloud_sleep_periods: 1, oura_cloud_daily: 1, oura_sessions: 1,
    })
    await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...opts, dryRun: false })
    expect(await count()).toEqual(after1)
  })
})
