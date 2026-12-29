// The history read (#2859) with Oura mocked at `fetch` and a fake repository: ranges, a dry run,
// and how it stops. The Postgres half (idempotency, provenance) is
// `lib/data/postgres/__tests__/oura-cloud-ingest-2859.test.ts`.
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OuraCloudTokenRow } from '@/lib/data/postgres/slices/oura-cloud-tokens'
import { OURA_API_BASE, type OuraOAuthConfig } from '../config'
import { encryptOuraToken } from '../token-cipher'
import { backfillOuraCloud, MAX_RATE_LIMIT_WAITS, startOuraConnectBackfill, validBackfillRange, SWEEP_CLOCK_MARGIN_MS, type OuraBackfillDeps } from '../backfill'
import { parseRetryAfter } from '../data'
import { isRingBatteryBackedOff, resetRingBatteryBackoff } from '../ring-battery-backoff'
import { reconcileOuraCloud } from '../reconcile'
import { resetOuraCloudReportThrottle } from '../report'

const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
let dataRepo: unknown = null
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => dataRepo }))
import { FIXTURES, heartRateRows, jsonResponse } from './fixtures'

const USER = '11111111-1111-4111-8111-111111111111'
const CONFIG: OuraOAuthConfig = { clientId: 'cid', clientSecret: 'cs', redirectUri: 'http://localhost:3000/api/oura/callback' }
const fetchMock = vi.fn<typeof fetch>()

/** Everything we ask for, as Oura spells it in the token answer. */
const FULL_SCOPE = 'extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session extapi:spo2 extapi:heart_health extapi:ring_configuration extapi:stress extapi:tag'

function fakeRepo(connected = true, scope: string | null = FULL_SCOPE) {
  const calls: string[] = []
  const absent: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date }[] = []
  const absentSessions: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date }[] = []
  const row: OuraCloudTokenRow | null = connected ? {
    userId: USER,
    accessToken: encryptOuraToken('acc', USER, 'access_token'),
    refreshToken: encryptOuraToken('ref', USER, 'refresh_token'),
    expiresAt: new Date(Date.now() + 86_400_000), scope, ouraUserId: 'o', updatedAt: new Date(), reauthRequiredAt: null, lastWebhookAt: null, lastDataAt: null,
  } : null
  const repo: OuraBackfillDeps['repo'] = {
    getOuraCloudTokens: async () => row,
    saveOuraCloudTokens: async () => {}, saveRefreshedOuraCloudTokens: async () => true,
    markOuraCloudReauthRequired: async () => { calls.push('marked'); return true },
    touchOuraCloudWebhook: async () => { calls.push('stamp:webhook') },
    touchOuraCloudData: async () => { calls.push('stamp:data') },
    deleteOuraCloudTokens: async () => null,
    getUserIdByOuraUserId: async () => (connected ? USER : null),
    upsertOuraDaily: async (_u, rows) => { calls.push(`daily:${rows.length}`) },
    upsertBodyMetrics: async (_u, rows) => { calls.push(`body:${rows.length}`) },
    upsertOuraCloudSleep: async (_u, rows) => { calls.push(`sleep:${rows.length}`); return { written: rows.length, skippedOverlap: 0 } },
    tombstoneOuraCloudSleep: async (_u, ids) => ids.length,
    fillOvernightHrv: async () => true,
    syncOuraMainSleepBodyMetrics: async () => ({ written: 0, cleared: 0 }),
    upsertOuraWorkouts: async (_u, rows) => { calls.push(`workouts:${rows.length}`); return rows.length },
    tombstoneOuraWorkouts: async (_u, ids) => ids.length,
    tombstoneOuraWorkoutsAbsent: async (_u, range) => { absent.push(range); return 1 },
    upsertOuraCloudHeartrate: async (_u, rows) => { calls.push(`hr:${rows.length}`); return { offered: rows.length, changed: rows.length, changedFrom: rows[0]?.timestamp ?? null, changedTo: rows[rows.length - 1]?.timestamp ?? null } },
    upsertOuraCloudSleepPeriods: async (_u, rows) => { calls.push(`periods:${rows.length}`); return rows.length },
    upsertOuraCloudDaily: async (_u, rows) => { calls.push(`cloudDaily:${rows.length}`); return rows.length },
    upsertOuraSessions: async (_u, rows) => { calls.push(`sessions:${rows.length}`); return rows.length },
    tombstoneOuraSessions: async (_u, ids) => ids.length,
    tombstoneOuraSessionsAbsent: async (_u, range) => { absentSessions.push(range); return 1 },
    upsertSourceDayTags: async (_u, _s, rows) => rows.length,
    upsertSourceRestPeriods: async (_u, _s, rows) => rows.length,
    tombstoneSourceDayTags: async (_u, _s, ids) => ids.length,
    tombstoneSourceRestPeriods: async (_u, _s, ids) => ids.length,
    tombstoneSourceDayTagsAbsent: async () => 0,
    tombstoneSourceRestPeriodsAbsent: async () => 0,
  }
  return { repo, calls, absent, absentSessions }
}

/** Answers every collection with its one fixture, and heart rate with two points. */
function oura(over: (path: string) => Response | null = () => null) {
  fetchMock.mockImplementation(async input => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/v2/usercollection/', '')
    const custom = over(path)
    if (custom) return custom
    if (path === 'heartrate') return jsonResponse({ data: heartRateRows, next_token: null })
    const type = path === 'vO2_max' ? 'vo2_max' : path
    const doc = (FIXTURES as Record<string, unknown>)[type]
    return jsonResponse({ data: doc ? [doc] : [], next_token: null })
  })
}

const OPTS = { from: '2026-10-01', to: '2026-10-12', heartRate: true, tz: 'Australia/Brisbane' }

describe('backfillOuraCloud (#2859)', () => {
  const savedKey = process.env.OURA_TOKEN_KEY
  beforeEach(() => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    process.env.OURA_TOKEN_KEY = savedKey
    vi.unstubAllGlobals()
  })

  // #3069: the ring's battery is read per 7 days beside the heart rate, only when asked for.
  it('reads ring_battery_level into the battery store only when ringBattery is set, and not on a dry run', async () => {
    const rows = [{ timestamp: '2026-10-05T01:00:00+00:00', timestamp_unix: 1, level: 70, charging: false, in_charger: false }]
    oura(path => (path === 'ring_battery_level' ? jsonResponse({ data: rows, next_token: null }) : null))
    const stored: number[] = []
    const { repo } = fakeRepo()
    const withBattery: OuraBackfillDeps['repo'] = { ...repo, getLatestOuraCloudBatteryAt: async () => null, insertOuraCloudBatteryReadings: async (_u, r) => { stored.push(r.length); return r.length } }
    const reads = () => fetchMock.mock.calls.filter(c => String(c[0]).includes('ring_battery_level')).length

    await backfillOuraCloud({ repo: withBattery, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(reads()).toBe(0)

    const out = await backfillOuraCloud({ repo: withBattery, config: CONFIG }, USER, { ...OPTS, dryRun: false, ringBattery: true })
    expect(reads()).toBe(2) // 12 days = two 7-day requests
    expect(stored).toEqual([1, 1])
    expect(out.ok && out.report.documents.ring_battery).toBe(2)

    stored.length = 0
    await backfillOuraCloud({ repo: withBattery, config: CONFIG }, USER, { ...OPTS, ringBattery: true, dryRun: true })
    expect(stored).toEqual([])
  })

  it('skips ring_battery_level without a request when the grant does not cover it', async () => {
    oura()
    const { repo } = fakeRepo(true, 'extapi:personal extapi:heartrate')
    const out = await backfillOuraCloud({ repo: { ...repo, getLatestOuraCloudBatteryAt: async () => null, insertOuraCloudBatteryReadings: async () => 0 }, config: CONFIG }, USER, { ...OPTS, dryRun: false, ringBattery: true })
    expect(fetchMock.mock.calls.some(c => String(c[0]).includes('ring_battery_level'))).toBe(false)
    expect(out.ok && out.report.notShared).toContain('ring_battery')
  })

  // #3884: a refused battery read backs the battery off, as the webhook's catch-up does, so the daily
  // reconcile stops asking every day for a scope the grant lacks.
  it('backs the ring battery read off when Oura refuses it (403)', async () => {
    resetRingBatteryBackoff()
    oura(path => (path === 'ring_battery_level' ? new Response('', { status: 403 }) : null))
    const { repo } = fakeRepo()
    const out = await backfillOuraCloud({ repo: { ...repo, getLatestOuraCloudBatteryAt: async () => null, insertOuraCloudBatteryReadings: async () => 0 }, config: CONFIG }, USER, { ...OPTS, dryRun: false, ringBattery: true })
    expect(out.ok && out.report.forbidden).toContain('ring_battery')
    expect(isRingBatteryBackedOff(USER, Date.now())).toBe(true)
    resetRingBatteryBackoff()
  })

  // #3578: the owner's grant from before ring_configuration was requested. It covers `daily` and the
  // rest, so the battery lands in notShared (until they connect again), not in a refused-despite-grant error.
  it('does not read ring_battery_level on an old grant that has daily but not ring_configuration', async () => {
    oura()
    const { repo } = fakeRepo(true, 'extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session extapi:spo2 extapi:heart_health')
    const out = await backfillOuraCloud({ repo: { ...repo, getLatestOuraCloudBatteryAt: async () => null, insertOuraCloudBatteryReadings: async () => 0 }, config: CONFIG }, USER, { ...OPTS, dryRun: false, ringBattery: true })
    expect(fetchMock.mock.calls.some(c => String(c[0]).includes('ring_battery_level'))).toBe(false)
    expect(out.ok && out.report.notShared).toContain('ring_battery')
    expect(out.ok && out.report.refusedDespiteGrant).toEqual([])
  })

  it('reads every type over the range and writes once', async () => {
    oura()
    const { repo, calls } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.report.documents).toMatchObject({ daily_readiness: 1, sleep: 1, workout: 1, session: 1, heartrate: 4 })
    expect(out.report.counts).toMatchObject({
      dailyRows: 1, bodyRows: 1, sleepWritten: 1, workouts: 1, heartRatePoints: 4, sleepPeriods: 1, cloudDays: 1, sessions: 1,
    })
    // The default stamps data received: once after the documents, and once per heart-rate window that wrote.
    // The contributors (`cloudDaily`) go before the sleep rows, so nothing is scored before them (#3905).
    expect(calls).toEqual(['daily:1', 'body:1', 'cloudDaily:1', 'periods:1', 'sleep:1', 'workouts:1', 'sessions:1', 'stamp:data', 'hr:2', 'stamp:data', 'hr:2', 'stamp:data'])
    const first = new URL(String(fetchMock.mock.calls[0][0]))
    expect(first.href.startsWith(`${OURA_API_BASE}/v2/usercollection/daily_readiness`)).toBe(true)
    expect(Object.fromEntries(first.searchParams)).toEqual({ start_date: '2026-10-01', end_date: '2026-10-12' })
    // Heart rate in 7-day windows, from local midnight to local midnight (Brisbane is UTC+10).
    const hr = fetchMock.mock.calls.map(c => new URL(String(c[0]))).filter(u => u.pathname.endsWith('/heartrate'))
    expect(hr.map(u => [u.searchParams.get('start_datetime'), u.searchParams.get('end_datetime')])).toEqual([
      ['2026-09-30T14:00:00.000Z', '2026-10-07T14:00:00.000Z'],
      ['2026-10-07T14:00:00.000Z', '2026-10-12T14:00:00.000Z'],
    ])
  })

  it('a dry run reads and reports, and writes nothing', async () => {
    oura()
    const { repo, calls } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: true })
    expect(out.ok && out.report.counts).toMatchObject({ dailyRows: 1, sleepWritten: 1, heartRatePoints: 4 })
    expect(calls).toEqual([])
  })

  it('follows next_token across pages', async () => {
    let page = 0
    oura(path => {
      if (path !== 'workout') return null
      page++
      return page === 1
        ? jsonResponse({ data: [FIXTURES.workout], next_token: 'p2' })
        : jsonResponse({ data: [{ ...FIXTURES.workout, id: 'wo-2' }], next_token: null })
    })
    const { repo } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: true, heartRate: false })
    expect(out.ok && out.report.documents.workout).toBe(2)
    const second = fetchMock.mock.calls.map(c => new URL(String(c[0]))).filter(u => u.pathname.endsWith('/workout'))[1]
    expect(second.searchParams.get('next_token')).toBe('p2')
  })

  it('skips a type Oura refuses (403) and carries on', async () => {
    oura(path => (path === 'daily_spo2' ? new Response('', { status: 403 }) : null))
    const { repo } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok && out.report.forbidden).toEqual(['daily_spo2'])
    expect(out.ok && out.report.documents.workout).toBe(1)
  })

  // #2974, #3026: the owner's 18 Oct grant, which carries neither spo2 nor heart_health. Oura's 401s
  // for those types are what it does for a scope not granted, so they read as not shared, never as
  // refused despite the grant, and nothing reads them.
  it('skips the types the grant does not cover, reads the rest and heart rate, and reports them as not shared', async () => {
    const ungranted = ['daily_spo2', 'daily_resilience', 'daily_cardiovascular_age', 'vO2_max']
    oura(path => (ungranted.includes(path) ? new Response('', { status: 401 }) : null))
    const { repo, calls } = fakeRepo(true, 'extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session')
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.report.notShared).toEqual(['daily_spo2', 'daily_resilience', 'daily_cardiovascular_age', 'vo2_max', 'enhanced_tag', 'tag'])
    expect(out.report.refusedDespiteGrant).toEqual([])
    expect(out.report.stoppedEarly).toBeNull()
    expect(out.report.documents).toMatchObject({ daily_readiness: 1, daily_stress: 1, sleep: 1, workout: 1, heartrate: 4 })
    for (const type of ['daily_spo2', 'daily_resilience', 'daily_cardiovascular_age', 'vo2_max'] as const) {
      expect(out.report.documents[type]).toBeUndefined()
    }
    expect(fetchMock.mock.calls.some(c => ungranted.some(p => String(c[0]).includes(`/${p}`)))).toBe(false)
    expect(fetchMock.mock.calls.some(c => String(c[0]).endsWith('/personal_info'))).toBe(false)
    expect(calls).toContain('hr:2')
  })

  it('reads SpO2 under a grant stored with the old spo2Daily name', async () => {
    oura()
    const { repo } = fakeRepo(true, 'extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session extapi:spo2Daily')
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: true })
    expect(out.ok && out.report.documents.daily_spo2).toBe(1)
    expect(out.ok && out.report.notShared).toEqual(['daily_resilience', 'daily_cardiovascular_age', 'vo2_max', 'enhanced_tag', 'tag'])
  })

  it('skips the heart-rate pass when heartrate is not shared', async () => {
    oura()
    const { repo, calls } = fakeRepo(true, 'extapi:daily extapi:workout extapi:spo2 extapi:heart_health extapi:stress')
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    // `session` too: this grant leaves it out (#2982 reads sessions).
    expect(out.ok && out.report.notShared).toEqual(['session', 'enhanced_tag', 'tag', 'heartrate'])
    expect(fetchMock.mock.calls.some(c => String(c[0]).includes('/heartrate'))).toBe(false)
    expect(calls.some(c => c.startsWith('hr:'))).toBe(false)
  })

  it('still stops on a 401 for a type the grant covers when the token itself is refused', async () => {
    oura(path => {
      if (path === '/oauth/token') return jsonResponse({ error: 'invalid_grant' }, 400)
      return path === 'sleep' || path === 'personal_info' ? new Response('', { status: 401 }) : null
    })
    const { repo, calls } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok && out.report.stoppedEarly).toMatch(/connect again/)
    // #3204: the refresh Oura refused is recorded, so the connection stops reading as connected.
    expect(calls).toContain('marked')
    expect(out.ok && out.report.notShared).toEqual([])
    expect(out.ok && out.report.refusedDespiteGrant).toEqual([])
    expect(out.ok && out.report.documents.workout).toBeUndefined()
    expect(calls.some(c => c.startsWith('hr:'))).toBe(false)
  })

  // #3204: the old access token alone was dead. The run holds it, so it stops, and records nothing.
  it('stops without recording anything when a refresh brings a token that works', async () => {
    let refreshed = false
    oura(path => {
      if (path === '/oauth/token') { refreshed = true; return jsonResponse({ access_token: 'acc-2', refresh_token: 'ref-2', expires_in: 86400 }) }
      if (path === 'personal_info') return refreshed ? jsonResponse({ id: 'o', age: 40 }) : new Response('', { status: 401 })
      return path === 'sleep' ? new Response('', { status: 401 }) : null
    })
    const { repo, calls } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok && out.report.stoppedEarly).toMatch(/a fresh one is stored/)
    expect(calls).not.toContain('marked')
  })

  // #2975 review: the spec names no scope for stress, so `daily` is a guess. If Oura gates it
  // differently, a live token must not stop the run before sleep, workouts and heart rate.
  it('carries on past a 401 on a granted type when personal_info shows the token is alive', async () => {
    oura(path => {
      if (path === 'daily_stress') return new Response('', { status: 401 })
      if (path === 'personal_info') return jsonResponse({ id: 'o', age: 40 })
      return null
    })
    const { repo, calls } = fakeRepo(true, FULL_SCOPE)
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.report.stoppedEarly).toBeNull()
    expect(out.report.refusedDespiteGrant).toEqual(['daily_stress'])
    expect(out.report.documents).toMatchObject({
      daily_resilience: 1, daily_cardiovascular_age: 1, vo2_max: 1, sleep: 1, workout: 1, heartrate: 4,
    })
    expect(calls).toContain('hr:2')
    // One probe for the run, not one per refused request.
    expect(fetchMock.mock.calls.filter(c => String(c[0]).endsWith('/personal_info'))).toHaveLength(1)
  })

  it('stops with the probe\'s reason when personal_info cannot be read', async () => {
    oura(path => {
      if (path === 'daily_stress') return new Response('', { status: 401 })
      if (path === 'personal_info') return new Response('', { status: 503 })
      return null
    })
    const out = await backfillOuraCloud({ repo: fakeRepo().repo, config: CONFIG }, USER, { ...OPTS, dryRun: true })
    expect(out.ok && out.report.stoppedEarly).toMatch(/personal_info answered 503/)
    expect(out.ok && out.report.documents.sleep).toBeUndefined()
  })

  it('tries every type when the grant has no scope string (a legacy row)', async () => {
    oura()
    const { repo } = fakeRepo(true, null)
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: true })
    expect(out.ok && out.report.notShared).toEqual([])
    expect(out.ok && out.report.documents).toMatchObject({ daily_spo2: 1, workout: 1, heartrate: 4 })
  })

  it('stops on a 429, writes what it read, and says why', async () => {
    oura(path => (path === 'sleep' ? new Response('', { status: 429 }) : null))
    const { repo, calls } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false })
    expect(out.ok && out.report.stoppedEarly).toMatch(/429/)
    expect(out.ok && out.report.documents.workout).toBeUndefined()
    expect(calls).toContain('daily:1')
    expect(calls.some(c => c.startsWith('hr:'))).toBe(false)
  })

  // #2895 review, nit 9: a short Retry-After is waited out and the same page read again.
  it('waits out a short Retry-After and carries on', async () => {
    let limited = true
    oura(path => {
      if (path === 'sleep' && limited) { limited = false; return new Response('', { status: 429, headers: { 'Retry-After': '2' } }) }
      return null
    })
    const waited: number[] = []
    const { repo } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG, wait: async ms => { waited.push(ms) } }, USER, { ...OPTS, dryRun: false })
    expect(waited).toEqual([2000])
    expect(out.ok && out.report.stoppedEarly).toBeNull()
    expect(out.ok && out.report.documents.sleep).toBe(1)
  })

  it('stops on a long Retry-After, and after a few waits, saying how long Oura asked for', async () => {
    oura(path => (path === 'sleep' ? new Response('', { status: 429, headers: { 'Retry-After': '600' } }) : null))
    const waited: number[] = []
    let out = await backfillOuraCloud({ repo: fakeRepo().repo, config: CONFIG, wait: async ms => { waited.push(ms) } }, USER, { ...OPTS, dryRun: true })
    expect(waited).toEqual([])
    expect(out.ok && out.report.stoppedEarly).toMatch(/429 \(retry after 600 s\)/)

    oura(path => (path === 'sleep' ? new Response('', { status: 429, headers: { 'Retry-After': '1' } }) : null))
    out = await backfillOuraCloud({ repo: fakeRepo().repo, config: CONFIG, wait: async ms => { waited.push(ms) } }, USER, { ...OPTS, dryRun: true })
    expect(waited).toHaveLength(MAX_RATE_LIMIT_WAITS)
    expect(out.ok && out.report.stoppedEarly).toMatch(/429/)
  })

  it('reads Retry-After as seconds or an HTTP date', () => {
    const now = Date.parse('2026-10-14T02:00:00Z')
    expect(parseRetryAfter('30', now)).toBe(30_000)
    expect(parseRetryAfter('Wed, 14 Oct 2026 02:00:45 GMT', now)).toBe(45_000)
    expect(parseRetryAfter('soon', now)).toBeNull()
    expect(parseRetryAfter(null, now)).toBeNull()
  })

  it('refuses without a connection, and a range that is backwards or too long', async () => {
    expect(await backfillOuraCloud({ repo: fakeRepo(false).repo, config: CONFIG }, USER, { ...OPTS, dryRun: true })).toEqual({ ok: false, error: 'not_connected' })
    expect(await backfillOuraCloud({ repo: fakeRepo().repo, config: CONFIG }, USER, { ...OPTS, from: '2026-10-12', to: '2026-10-01', dryRun: true })).toEqual({ ok: false, error: 'invalid_range' })
    expect(validBackfillRange('2025-01-01', '2026-10-12')).toBe(false)
    expect(validBackfillRange('2026-10-12', '2026-10-12')).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// #2895 review, item 5: a connect whose history read did not finish is recorded, not just logged.
describe('startOuraConnectBackfill reporting', () => {
  // The connect backfill passes the repository as the night re-scorer (#3079); an empty store.
  const rescore = {
    withOuraSleepWriteLock: <T,>(_u: string, run: () => Promise<T>) => run(),
    listDeletedOuraCloudSleepDates: async () => [],
    listSleepSessions: async () => [], getOuraDailyDerived: async () => [],
    upsertOuraDailyDerived: async () => {}, clearNightDerivedScores: async () => false, releaseBodyBatteryAnchor: async () => false,
    // #2634: the connect backfill also refreshes the still-period resting HR from the same store.
    getOuraCloudActivitySeries: async () => [], getOuraHeartrateBySource: async () => [],
  }
  // The background run imports these on first use. Cold, under load, that alone took longer than
  // `vi.waitFor`'s default second, so the first test here saw its report arrive late. Warm them once so the
  // waits below time the run, not the module load.
  beforeAll(async () => {
    await import('@/lib/workout/post-completion-hr')
    await import('@/lib/health/today-readiness-scorer')
  }, 120_000)
  // A poll with a deadline: it returns the moment the run has reported, and only a run that never does waits it out.
  const DEADLINE = { timeout: 4_000, interval: 10 }
  const saved: Record<string, string | undefined> = {}
  const ENV = { OURA_CLIENT_ID: 'cid', OURA_CLIENT_SECRET: 'cs', OURA_REDIRECT_URI: 'http://localhost:3000/api/oura/callback', OURA_TOKEN_KEY: 'k'.repeat(48) }
  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v }
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    reportServerError.mockReset()
    resetOuraCloudReportThrottle()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('records a run that stopped early, with the reason and no token', async () => {
    oura(path => (path === 'sleep' ? new Response('', { status: 503 }) : null))
    dataRepo = { ...rescore, ...fakeRepo().repo, getUserById: async () => ({ id: USER, timezone: null }) }
    startOuraConnectBackfill(USER)
    await vi.waitFor(() => expect(reportServerError).toHaveBeenCalled(), DEADLINE)
    const [err, ctx] = reportServerError.mock.calls[0] as [Error, { userId: string }]
    expect(err.message).toMatch(/connect-backfill:stopped-early: Oura's sleep answered 503/)
    expect(err.message).not.toContain('acc')
    expect(ctx.userId).toBe(USER)
  })

  // #2982: a refused type and an empty heart-rate pass were visible only in a report nobody reads.
  it('records a type Oura refused, and a heart-rate pass that read nothing', async () => {
    oura(path => {
      if (path === 'daily_spo2') return new Response('', { status: 403 })
      if (path === 'heartrate') return jsonResponse({ data: [], next_token: null })
      return null
    })
    dataRepo = { ...rescore, ...fakeRepo().repo, getUserById: async () => ({ id: USER, timezone: 'Australia/Brisbane' }) }
    startOuraConnectBackfill(USER)
    await vi.waitFor(() => expect(reportServerError).toHaveBeenCalledTimes(2), DEADLINE)
    const messages = reportServerError.mock.calls.map(c => (c[0] as Error).message)
    expect(messages[0]).toMatch(/connect-backfill:forbidden: Oura refused daily_spo2 \(403\)/)
    expect(messages[1]).toMatch(/connect-backfill:heartrate-empty: Oura answered no heart rate for /)
  })

  // #3078: the connect backfill re-attributes the workouts its heart rate changed, like the catch-up.
  it('records nothing extra for a full, clean connect backfill, and re-attributes workouts over its heart rate', async () => {
    oura()
    const { repo, calls } = fakeRepo()
    const overlaps: unknown[][] = []
    dataRepo = {
      ...rescore, ...repo, getUserById: async () => ({ id: USER, timezone: 'Australia/Brisbane' }),
      listCompletedSessionsOverlapping: async (...a: unknown[]) => { overlaps.push(a); return [] },
    }
    startOuraConnectBackfill(USER)
    await vi.waitFor(() => expect(calls.filter(c => c.startsWith('hr:')).length).toBeGreaterThan(0), DEADLINE)
    await new Promise(r => setTimeout(r, 20))
    expect(reportServerError).not.toHaveBeenCalled()
    expect(overlaps.length).toBeGreaterThan(0)
    expect(overlaps[0][0]).toBe(USER)
  })

  it('records a connect whose backfill could not run', async () => {
    dataRepo = { ...rescore, ...fakeRepo(false).repo, getUserById: async () => ({ id: USER, timezone: 'Australia/Brisbane' }) }
    startOuraConnectBackfill(USER)
    await vi.waitFor(() => expect(reportServerError).toHaveBeenCalled(), DEADLINE)
    expect((reportServerError.mock.calls[0][0] as Error).message).toMatch(/connect-backfill:not_connected/)
  })
})

// #3087: a workout deleted in the Oura app whose delete event was missed. The daily reconcile asks
// the read to tombstone a stored workout gone from Oura's list for a day it read whole.
describe('backfillOuraCloud tombstoneAbsent: workouts (#3087)', () => {
  const savedKey = process.env.OURA_TOKEN_KEY
  beforeEach(() => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    process.env.OURA_TOKEN_KEY = savedKey
    vi.unstubAllGlobals()
  })
  const RANGE = { from: '2026-10-08', to: '2026-10-10', heartRate: false, tz: 'Australia/Brisbane' }

  it('hands each workout chunk it read, with the ids Oura returned, to the tombstone', async () => {
    oura()
    const { repo, absent } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    // The read's last day is left out: the spec does not say `end_date` is inclusive.
    expect(absent).toEqual([{ from: '2026-10-08', to: '2026-10-09', keepIds: ['wo-1'], readStartedAt: expect.any(Date) }])
    expect(out.ok && out.report.workoutsTombstoned).toBe(1)
  })

  // #4313: a row a webhook wrote after the list was read is not on the list. The sweep is told when the
  // read began, so it can leave such rows alone.
  it('stamps each sweep with a time taken before the first list read', async () => {
    const reads: number[] = []
    oura(path => { if (path === 'workout') reads.push(Date.now()); return null })
    const { repo, absent, absentSessions } = fakeRepo()
    const before = Date.now()
    await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(reads.length).toBeGreaterThan(0)
    for (const r of [...absent, ...absentSessions]) {
      // Set a clock-skew margin before the read began, never after it.
      expect(r.readStartedAt!.getTime()).toBeGreaterThanOrEqual(before - SWEEP_CLOCK_MARGIN_MS)
      expect(r.readStartedAt!.getTime()).toBeLessThanOrEqual(reads[0] - SWEEP_CLOCK_MARGIN_MS)
    }
  })

  it('an empty day list keeps nothing, so every stored workout on those days goes', async () => {
    oura(path => (path === 'workout' ? jsonResponse({ data: [], next_token: null }) : null))
    const { repo, absent } = fakeRepo()
    await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(absent).toEqual([{ from: '2026-10-08', to: '2026-10-09', keepIds: [], readStartedAt: expect.any(Date) }])
  })

  // #3429: the chunks used to meet end to end, and each swept [from, to-1], so the last day of every
  // 30-day chunk was swept by nothing. Overlapped by a day, only the range's own last day is left.
  it('sweeps every day of a range over 30 days but the last, with no gap at a chunk boundary', async () => {
    oura()
    const { repo, absent } = fakeRepo()
    const range = { ...RANGE, from: '2026-07-14', to: '2026-10-11' } // 90 days, as a connect reads
    await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...range, dryRun: false, tombstoneAbsent: true })
    const swept = new Set<string>()
    for (const r of absent) for (let d = r.from; d <= r.to; d = shiftDateStr(d, 1)) swept.add(d)
    const missed: string[] = []
    for (let d = range.from; d < range.to; d = shiftDateStr(d, 1)) if (!swept.has(d)) missed.push(d)
    expect(missed).toEqual([])
    expect(swept.has(range.to)).toBe(false)
  })

  // #3445: the tombstone keeps what Oura returned for the chunk, not what was new to the report. A
  // workout on the day two chunks share comes back twice and is counted once, but each chunk's sweep
  // still has to keep it, or the second chunk would tombstone a stored workout Oura still lists.
  it('keeps a workout on a shared day in every chunk that returned it', async () => {
    oura()
    const { repo, absent } = fakeRepo()
    await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, from: '2026-07-14', to: '2026-10-11', dryRun: false, tombstoneAbsent: true })
    expect(absent.length).toBeGreaterThan(1)
    expect(absent.map(r => r.keepIds)).toEqual(absent.map(() => ['wo-1']))
  })

  it('counts a document on the day two chunks share once', async () => {
    oura()
    const { repo } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, from: '2026-07-14', to: '2026-10-11', dryRun: false, tombstoneAbsent: true })
    // Each chunk returns the same fixture workout; read three times, it is one workout.
    expect(out.ok && out.report.documents.workout).toBe(1)
  })

  it('a one-day read tombstones nothing: its only day is the one it may not have read', async () => {
    oura()
    const { repo, absent } = fakeRepo()
    await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, from: '2026-10-10', dryRun: false, tombstoneAbsent: true })
    expect(absent).toEqual([])
  })

  it('tombstones nothing unless asked', async () => {
    oura()
    const plain = fakeRepo()
    await backfillOuraCloud({ repo: plain.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false })
    expect(plain.absent).toEqual([])
    const plainDry = fakeRepo()
    await backfillOuraCloud({ repo: plainDry.repo, config: CONFIG }, USER, { ...RANGE, dryRun: true })
    expect(plainDry.absent).toEqual([])
  })

  // #3389: the agent job's dry run reports what the write would tombstone, and the sweep is asked to count only.
  it('on a dry run asks for a count only, and reports it as the would-be tombstones', async () => {
    oura()
    const dry = fakeRepo()
    const out = await backfillOuraCloud({ repo: dry.repo, config: CONFIG }, USER, { ...RANGE, dryRun: true, tombstoneAbsent: true })
    expect(dry.absent).toEqual([{ from: '2026-10-08', to: '2026-10-09', keepIds: ['wo-1'], readStartedAt: expect.any(Date), dryRun: true }])
    expect(out.ok && out.report.workoutsTombstoned).toBe(1)
  })

  // A list that was not read whole says nothing about what Oura still has.
  it('skips a chunk with a document that failed the spec, and a workout read Oura refused', async () => {
    oura(path => (path === 'workout' ? jsonResponse({ data: [{ id: 'wo-bad' }], next_token: null }) : null))
    const dropped = fakeRepo()
    await backfillOuraCloud({ repo: dropped.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(dropped.absent).toEqual([])

    fetchMock.mockReset()
    oura(path => (path === 'workout' ? new Response('', { status: 403 }) : null))
    const refused = fakeRepo()
    await backfillOuraCloud({ repo: refused.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(refused.absent).toEqual([])

    const notShared = fakeRepo(true, 'extapi:personal extapi:daily extapi:heartrate extapi:session')
    fetchMock.mockReset()
    oura()
    await backfillOuraCloud({ repo: notShared.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(notShared.absent).toEqual([])
  })
})

// #3153: a session deleted in the Oura app whose delete event was missed. The same sweep as
// workouts: no second copy of the mechanism, so these check only what is the session's own.
describe('backfillOuraCloud tombstoneAbsent: sessions (#3153)', () => {
  const savedKey = process.env.OURA_TOKEN_KEY
  beforeEach(() => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    process.env.OURA_TOKEN_KEY = savedKey
    vi.unstubAllGlobals()
  })
  const RANGE = { from: '2026-10-08', to: '2026-10-10', heartRate: false, tz: 'Australia/Brisbane' }

  it('hands each session chunk it read, with the ids Oura returned, to the session tombstone only', async () => {
    oura()
    const { repo, absent, absentSessions } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(absentSessions).toEqual([{ from: '2026-10-08', to: '2026-10-09', keepIds: [FIXTURES.session.id], readStartedAt: expect.any(Date) }])
    // Each type's ids go to its own table: a session id never keeps a workout, nor the reverse.
    expect(absent).toEqual([{ from: '2026-10-08', to: '2026-10-09', keepIds: ['wo-1'], readStartedAt: expect.any(Date) }])
    expect(out.ok && out.report.sessionsTombstoned).toBe(1)
    expect(out.ok && out.report.workoutsTombstoned).toBe(1)
  })

  it('tombstones no session unless asked, or from a chunk not read whole', async () => {
    oura()
    const plain = fakeRepo()
    await backfillOuraCloud({ repo: plain.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false })
    expect(plain.absentSessions).toEqual([])
    const dry = fakeRepo()
    const out = await backfillOuraCloud({ repo: dry.repo, config: CONFIG }, USER, { ...RANGE, dryRun: true })
    expect(dry.absentSessions).toEqual([])
    expect(out.ok && out.report.sessionsTombstoned).toBe(0)

    fetchMock.mockReset()
    oura(path => (path === 'session' ? jsonResponse({ data: [{ id: 'se-bad' }], next_token: null }) : null))
    const dropped = fakeRepo()
    await backfillOuraCloud({ repo: dropped.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
    expect(dropped.absentSessions).toEqual([])
  })
})

// #3153 review: a collection 404 cuts the list short, so it is not a read of the whole day. Swept as
// whole, an empty or partial list would tombstone every stored row Oura still has.
describe('backfillOuraCloud tombstoneAbsent: a 404 is not a whole read (#3153)', () => {
  const savedKey = process.env.OURA_TOKEN_KEY
  beforeEach(() => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    process.env.OURA_TOKEN_KEY = savedKey
    vi.unstubAllGlobals()
  })
  const RANGE = { from: '2026-10-08', to: '2026-10-10', heartRate: false, tz: 'Australia/Brisbane' }
  const notFound = () => new Response('', { status: 404 })

  for (const type of ['workout', 'session'] as const) {
    const swept = (f: ReturnType<typeof fakeRepo>) => (type === 'workout' ? f.absent : f.absentSessions)

    it(`a ${type} read that 404s on its first page tombstones nothing`, async () => {
      oura(path => (path === type ? notFound() : null))
      const f = fakeRepo()
      const out = await backfillOuraCloud({ repo: f.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
      expect(swept(f)).toEqual([])
      expect(out.ok && (type === 'workout' ? out.report.workoutsTombstoned : out.report.sessionsTombstoned)).toBe(0)
    })

    it(`a ${type} read that 404s on its second page tombstones nothing`, async () => {
      let page = 0
      oura(path => {
        if (path !== type) return null
        page++
        return page === 1 ? jsonResponse({ data: [FIXTURES[type]], next_token: 'p2' }) : notFound()
      })
      const f = fakeRepo()
      const out = await backfillOuraCloud({ repo: f.repo, config: CONFIG }, USER, { ...RANGE, dryRun: false, tombstoneAbsent: true })
      expect(page).toBe(2)
      expect(swept(f)).toEqual([])
      // What the first page held is still written.
      expect(out.ok && out.report.documents[type]).toBe(1)
    })

    // #3389: the agent job's dry run takes the same guard, so a cut list never shows a count.
    it(`a ${type} read that 404s tombstones nothing on a dry run either, and counts none`, async () => {
      oura(path => (path === type ? notFound() : null))
      const f = fakeRepo()
      const out = await backfillOuraCloud({ repo: f.repo, config: CONFIG }, USER, { ...RANGE, dryRun: true, tombstoneAbsent: true })
      expect(swept(f)).toEqual([])
      expect(out.ok && (type === 'workout' ? out.report.workoutsTombstoned : out.report.sessionsTombstoned)).toBe(0)
    })
  }
})

describe('a re-read does not count as new data (#2861)', () => {
  const savedKey = process.env.OURA_TOKEN_KEY
  beforeEach(() => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    oura()
  })
  afterEach(() => {
    process.env.OURA_TOKEN_KEY = savedKey
    vi.unstubAllGlobals()
  })

  it('stampData: false writes the documents and heart rate but never stamps last_data_at', async () => {
    const { repo, calls } = fakeRepo()
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { ...OPTS, dryRun: false, stampData: false })
    expect(out.ok).toBe(true)
    expect(calls).toContain('sleep:1')
    expect(calls).toContain('hr:2')
    expect(calls).not.toContain('stamp:data')
  })

  it('the daily reconcile re-reads documents and heart rate without stamping data received', async () => {
    const { repo, calls } = fakeRepo()
    const full = {
      ...repo,
      listOuraCloudConnectedUserIds: async () => [USER],
      getUserById: async () => ({ id: USER, timezone: 'Australia/Brisbane' }),
      // The night re-score the reconcile attaches: nothing stored, so nothing to re-score.
      withOuraSleepWriteLock: async (_u: string, run: () => Promise<unknown>) => run(),
      listSleepSessions: async () => [],
      listDeletedOuraCloudSleepDates: async () => [],
      getOuraDailyDerived: async () => null,
      upsertOuraDailyDerived: async () => {},
      clearNightDerivedScores: async () => {},
      releaseBodyBatteryAnchor: async () => {},
    } as unknown as Parameters<typeof reconcileOuraCloud>[0]['repo']
    const out = await reconcileOuraCloud({ repo: full, config: CONFIG, now: () => new Date('2026-10-19T02:00:00.000Z') })
    expect(out.map(o => o.result)).toEqual(['ok'])
    expect(calls).toContain('sleep:1')
    expect(calls).not.toContain('stamp:data')
  })

  // #3875: before, only the webhook catch-up and the connect backfill read the battery, so a day with
  // no sleep, activity or workout event recorded no level. The reconcile now reads it too.
  it('the daily reconcile records a battery level on a quiet day with no documents', async () => {
    const battery = [{ timestamp: '2026-10-18T23:00:00+00:00', timestamp_unix: 1, level: 70, charging: false, in_charger: false }]
    oura(path => {
      if (path === 'ring_battery_level') return jsonResponse({ data: battery, next_token: null })
      if (path === 'heartrate' || path === 'personal_info') return null
      return jsonResponse({ data: [], next_token: null })
    })
    const stored: number[] = []
    const quiet = (scope: string) => {
      const { repo, calls } = fakeRepo(true, scope)
      return {
        calls,
        repo: {
          ...repo,
          getLatestOuraCloudBatteryAt: async () => null,
          insertOuraCloudBatteryReadings: async (_u: string, r: unknown[]) => { stored.push(r.length); return r.length },
          listOuraCloudConnectedUserIds: async () => [USER],
          getUserById: async () => ({ id: USER, timezone: 'Australia/Brisbane' }),
          withOuraSleepWriteLock: async (_u: string, run: () => Promise<unknown>) => run(),
          listSleepSessions: async () => [],
          listDeletedOuraCloudSleepDates: async () => [],
          getOuraDailyDerived: async () => null,
          upsertOuraDailyDerived: async () => {},
          clearNightDerivedScores: async () => {},
          releaseBodyBatteryAnchor: async () => {},
        } as unknown as Parameters<typeof reconcileOuraCloud>[0]['repo'],
      }
    }
    const { repo, calls } = quiet(FULL_SCOPE)
    const out = await reconcileOuraCloud({ repo, config: CONFIG, now: () => new Date('2026-10-19T02:00:00.000Z') })
    expect(out.map(o => o.result)).toEqual(['ok'])
    expect(calls.filter(c => /^(sleep|workouts|daily|cloudDaily):[1-9]/.test(c))).toEqual([])
    expect(stored).toEqual([1])

    // A grant from before ring_configuration skips the read without a request, and the pass is still ok.
    stored.length = 0
    fetchMock.mockClear()
    const old = quiet(FULL_SCOPE.replace(' extapi:ring_configuration', ''))
    const again = await reconcileOuraCloud({ repo: old.repo, config: CONFIG, now: () => new Date('2026-10-19T02:00:00.000Z') })
    expect(again.map(o => o.result)).toEqual(['ok'])
    expect(fetchMock.mock.calls.some(c => String(c[0]).includes('ring_battery_level'))).toBe(false)
    expect(stored).toEqual([])
  })
})
