// #3898 step 2: the person's tags, enhanced tags and rest mode periods, fetched by the Oura Cloud
// connector into the generic `source_day_tags` and `source_rest_periods` tables.
//
// Runs against a real Postgres (DATABASE_URL) and skips without one. Oura is mocked at `fetch`;
// every tag, name and note is made up.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OURA_API_BASE, type OuraOAuthConfig } from '@/lib/oura/cloud/config'
import { encryptOuraToken } from '@/lib/oura/cloud/token-cipher'
import { resetOuraCloudReportThrottle } from '@/lib/oura/cloud/report'
import { DAY, FIXTURES, jsonResponse } from '@/lib/oura/cloud/__tests__/fixtures'

const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000003898'
const OURA_USER = 'oura-user-3898'
const CONFIG: OuraOAuthConfig = { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'http://localhost:3000/api/oura/callback' }
const PATH = `${OURA_API_BASE}/v2/usercollection/`
const SCOPE = 'extapi:personal extapi:daily extapi:tag'
const { enhanced_tag: enhanced, tag: note, rest_mode_period: rest } = FIXTURES

/** What Oura holds for the three collections; a number is the status it answers instead. */
let held: Record<'enhanced_tag' | 'tag' | 'rest_mode_period', ({ id: string } & Record<string, unknown>)[] | number>
let requested: string[]

const fakeOura = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input))
  if (!url.href.startsWith(PATH)) return new Response('', { status: 500 })
  const [path, id] = url.pathname.replace('/v2/usercollection/', '').split('/')
  requested.push(id ? `${path}/${id}` : path)
  if (path === 'personal_info') return jsonResponse({ id: OURA_USER })
  const docs = (held as Record<string, { id: string }[] | number>)[path] ?? []
  if (typeof docs === 'number') return new Response('', { status: docs })
  if (id) {
    const doc = docs.find(d => d.id === decodeURIComponent(id))
    return doc ? jsonResponse(doc) : new Response('', { status: 404 })
  }
  return jsonResponse({ data: docs, next_token: null })
}) as typeof fetch

describe.skipIf(!canRun)('Oura Cloud tags and rest periods (#3898)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const savedKey = process.env.OURA_TOKEN_KEY

  beforeAll(async () => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', 'Australia/Brisbane', true)
       ON CONFLICT (id) DO NOTHING`, [USER, 'issue-3898-step2@example.com'])
  })

  afterAll(async () => {
    process.env.OURA_TOKEN_KEY = savedKey
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const connect = (scope = SCOPE) => repo.saveOuraCloudTokens(USER, {
    accessToken: encryptOuraToken('acc', USER, 'access_token'),
    refreshToken: encryptOuraToken('ref', USER, 'refresh_token'),
    expiresAt: new Date(Date.now() + 86_400_000), scope, ouraUserId: OURA_USER,
  })

  beforeEach(async () => {
    for (const t of ['source_day_tags', 'source_rest_periods', 'oura_tokens']) await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [USER])
    await connect()
    held = { enhanced_tag: [enhanced], tag: [note], rest_mode_period: [rest] }
    requested = []
    reportServerError.mockReset()
    resetOuraCloudReportThrottle()
    vi.stubGlobal('fetch', fakeOura)
  })
  afterEach(() => vi.unstubAllGlobals())

  const tags = async () => (await pool.query(
    `SELECT *, start_day::text AS start_day, end_day::text AS end_day FROM source_day_tags WHERE user_id = $1 ORDER BY source_record_id`, [USER])).rows
  const rests = async () => (await pool.query(
    `SELECT *, start_day::text AS start_day, end_day::text AS end_day FROM source_rest_periods WHERE user_id = $1 ORDER BY source_record_id`, [USER])).rows
  const live = async () => (await tags()).filter(r => r.deleted_at == null).map(r => r.source_record_id)

  const webhook = async (data_type: 'enhanced_tag' | 'tag' | 'rest_mode_period', object_id: string, event_type: 'create' | 'update' | 'delete' = 'update') => {
    const { handleOuraWebhookEvent } = await import('@/lib/oura/cloud/webhook')
    return handleOuraWebhookEvent({ repo, config: CONFIG, heartRate: () => {}, ringBattery: () => {} }, { event_type, data_type, object_id, user_id: OURA_USER })
  }
  const read = async (opts: { tombstoneAbsent?: boolean; dryRun?: boolean } = {}) => {
    const { backfillOuraCloud } = await import('@/lib/oura/cloud/backfill')
    const out = await backfillOuraCloud({ repo, config: CONFIG }, USER, { from: DAY, to: '2026-10-13', dryRun: false, heartRate: false, tz: 'Australia/Brisbane', ...opts })
    if (!out.ok) throw new Error(out.error)
    return out.report
  }

  it('lands every column non-null from the backfill, with local times read in the person\'s timezone', async () => {
    const report = await read()
    expect(report.counts).toMatchObject({ dayTags: 2, restPeriods: 1 })
    expect(report.failed).toEqual([])

    const [custom, old] = await tags()
    for (const c of ['source', 'source_record_id', 'start_day', 'end_day', 'start_at', 'end_at', 'tag_codes', 'custom_name', 'comment']) expect(custom[c], c).not.toBeNull()
    expect(custom).toMatchObject({
      source: 'oura_cloud', source_record_id: 'enhanced_tag:et-1', start_day: DAY, end_day: DAY,
      tag_codes: ['custom'], custom_name: 'made-up tag name', comment: 'made-up comment', deleted_at: null,
    })
    // 08:15 on the wall clock in Brisbane, not 08:15 UTC.
    expect(custom.start_at.toISOString()).toBe('2026-10-09T22:15:00.000Z')
    expect(custom.end_at.toISOString()).toBe('2026-10-09T23:00:00.000Z')
    expect(old).toMatchObject({
      source_record_id: 'tag:tg-1', start_day: DAY, end_day: null, end_at: null,
      tag_codes: ['made_up_code_a', 'made_up_code_b'], custom_name: null, comment: 'made-up note',
    })
    expect(old.start_at.toISOString()).toBe('2026-10-10T04:30:00.000Z')

    const [period] = await rests()
    for (const c of ['source', 'source_record_id', 'start_day', 'end_day', 'start_at', 'end_at', 'episodes']) expect(period[c], c).not.toBeNull()
    expect(period).toMatchObject({ source: 'oura_cloud', source_record_id: 'rm-1', start_day: DAY, end_day: '2026-10-11', deleted_at: null })
    expect(period.start_at.toISOString()).toBe('2026-10-09T23:00:00.000Z')
    expect(period.episodes).toEqual([{ at: `${DAY}T09:05:00+10:00`, tags: ['made_up_symptom'] }])
  })

  it('changes nothing when run again, updated_at included', async () => {
    await read()
    const before = [await tags(), await rests()]
    await read({ tombstoneAbsent: true })
    for (const type of ['enhanced_tag', 'tag', 'rest_mode_period'] as const) {
      await webhook(type, (held[type] as { id: string }[])[0].id)
    }
    expect([await tags(), await rests()]).toEqual(before)
  })

  it('gives a rest period still on its end later', async () => {
    held.rest_mode_period = [{ ...rest, end_day: null, end_time: null, episodes: [] } as never]
    await webhook('rest_mode_period', 'rm-1', 'create')
    expect((await rests())[0]).toMatchObject({ end_day: null, end_at: null })
    held.rest_mode_period = [rest]
    await webhook('rest_mode_period', 'rm-1')
    expect((await rests())[0]).toMatchObject({ end_day: '2026-10-11' })
    expect((await rests())[0].end_at).not.toBeNull()
  })

  describe('one entry listed in both collections', () => {
    const twin = { ...note, id: 'tg-twin', timestamp: `${enhanced.start_time}.250000` }

    it('stores the enhanced tag once, whichever arrives first', async () => {
      held.tag = [twin]
      await webhook('enhanced_tag', 'et-1', 'create')
      await webhook('tag', 'tg-twin', 'create')
      expect((await tags()).map(r => r.source_record_id)).toEqual(['enhanced_tag:et-1'])

      await pool.query(`DELETE FROM source_day_tags WHERE user_id = $1`, [USER])
      await webhook('tag', 'tg-twin', 'create')
      expect(await live()).toEqual(['tag:tg-twin'])
      await webhook('enhanced_tag', 'et-1', 'create')
      expect(await live()).toEqual(['enhanced_tag:et-1'])
      await webhook('tag', 'tg-twin')
      expect(await live()).toEqual(['enhanced_tag:et-1'])
    })

    it.each(['newer first', 'older first'])('matches by the instant when the two name different days (%s)', async order => {
      held.tag = [{ ...twin, day: '2026-10-11' }]
      const events = [['enhanced_tag', 'et-1'], ['tag', 'tg-twin']] as const
      for (const [type, id] of order === 'newer first' ? events : [...events].reverse()) await webhook(type, id, 'create')
      expect(await live()).toEqual(['enhanced_tag:et-1'])
      const before = await tags()
      for (const [type, id] of [...events, ...events]) await webhook(type, id)
      await read({ tombstoneAbsent: true })
      expect(await live()).toEqual(['enhanced_tag:et-1'])
      // A row the older collection left behind stays as it was.
      expect((await tags()).filter(r => r.source_record_id === 'enhanced_tag:et-1')).toEqual(before.filter(r => r.source_record_id === 'enhanced_tag:et-1'))
    })

    it('does not bring a deleted tag back through the older collection', async () => {
      held.tag = [twin]
      await read()
      await webhook('enhanced_tag', 'et-1', 'delete')
      held.enhanced_tag = []
      await read({ tombstoneAbsent: true })
      expect(await live()).toEqual([])
    })

    it('keeps two records that share an id but not an instant', async () => {
      held.tag = [{ ...note, id: enhanced.id }]
      await read()
      expect(await live()).toEqual(['enhanced_tag:et-1', 'tag:et-1'])
    })
  })

  it('tombstones on a delete event, keeps the row, and revives it when sent again', async () => {
    await read()
    for (const [type, id] of [['enhanced_tag', 'et-1'], ['tag', 'tg-1'], ['rest_mode_period', 'rm-1']] as const) {
      expect(await webhook(type, id, 'delete')).toEqual({ result: 'deleted', rows: 1 })
    }
    expect(await tags()).toHaveLength(2)
    expect(await live()).toEqual([])
    expect((await rests())[0].deleted_at).not.toBeNull()

    for (const [type, id] of [['enhanced_tag', 'et-1'], ['tag', 'tg-1'], ['rest_mode_period', 'rm-1']] as const) await webhook(type, id, 'create')
    expect(await live()).toEqual(['enhanced_tag:et-1', 'tag:tg-1'])
    expect((await rests())[0].deleted_at).toBeNull()
  })

  it('tombstones what a non-empty list no longer has, per collection, and only when asked', async () => {
    const other = { ...enhanced, id: 'et-2', start_time: `${DAY}T20:00:00`, end_time: null, end_day: null, custom_name: null, tag_type_code: null }
    held.enhanced_tag = [enhanced, other]
    held.rest_mode_period = [rest, { ...rest, id: 'rm-2' }]
    await read()
    // The clock margin on the read mark would spare rows written this instant.
    await pool.query(`UPDATE source_day_tags SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    await pool.query(`UPDATE source_rest_periods SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    held.enhanced_tag = [other]
    held.rest_mode_period = [rest]

    expect(await read()).toMatchObject({ dayTagsTombstoned: 0, restPeriodsTombstoned: 0 })
    expect(await read({ tombstoneAbsent: true, dryRun: true })).toMatchObject({ dayTagsTombstoned: 1, restPeriodsTombstoned: 1 })
    expect(await live()).toHaveLength(3)
    expect(await read({ tombstoneAbsent: true })).toMatchObject({ dayTagsTombstoned: 1, restPeriodsTombstoned: 1 })
    expect(await live()).toEqual(['enhanced_tag:et-2', 'tag:tg-1'])
    expect((await rests()).map(r => r.deleted_at == null)).toEqual([true, false])
    expect((await tags())[1]).toMatchObject({ tag_codes: [], custom_name: null })
  })

  it.each([
    ['an empty answer', () => { held = { enhanced_tag: [], tag: [], rest_mode_period: [] } }],
    ['a failed answer', () => { held = { enhanced_tag: 500, tag: 404, rest_mode_period: 500 } }],
    ['a document that does not parse', () => { held = { enhanced_tag: [{ id: 'x' }], tag: [{ id: 'y' }], rest_mode_period: [{ id: 'z' }] } }],
  ])('tombstones nothing on %s', async (_name, answer) => {
    await read()
    await pool.query(`UPDATE source_day_tags SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    await pool.query(`UPDATE source_rest_periods SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    answer()
    expect(await read({ tombstoneAbsent: true })).toMatchObject({ dayTagsTombstoned: 0, restPeriodsTombstoned: 0, stoppedEarly: null })
    expect(await live()).toHaveLength(2)
    expect((await rests())[0].deleted_at).toBeNull()
  })

  it('does not undo a delete that lands after a list was read, and a later webhook still revives', async () => {
    await read()
    // Each delete arrives once the lists are in hand and before they are written.
    const racing = Object.assign(Object.create(repo), {
      upsertSourceDayTags: async (...args: Parameters<typeof repo.upsertSourceDayTags>) => {
        await repo.tombstoneSourceDayTags(USER, 'oura_cloud', ['enhanced_tag:et-1', 'tag:tg-1'])
        return repo.upsertSourceDayTags(...args)
      },
      upsertSourceRestPeriods: async (...args: Parameters<typeof repo.upsertSourceRestPeriods>) => {
        await repo.tombstoneSourceRestPeriods(USER, 'oura_cloud', ['rm-1'])
        return repo.upsertSourceRestPeriods(...args)
      },
    }) as typeof repo
    const { backfillOuraCloud } = await import('@/lib/oura/cloud/backfill')
    await backfillOuraCloud({ repo: racing, config: CONFIG }, USER, { from: DAY, to: '2026-10-13', dryRun: false, heartRate: false, tz: 'Australia/Brisbane' })
    expect(await live()).toEqual([])
    expect((await rests())[0].deleted_at).not.toBeNull()

    for (const [type, id] of [['enhanced_tag', 'et-1'], ['tag', 'tg-1'], ['rest_mode_period', 'rm-1']] as const) await webhook(type, id, 'create')
    expect(await live()).toEqual(['enhanced_tag:et-1', 'tag:tg-1'])
    expect((await rests())[0].deleted_at).toBeNull()
  })

  it('revives from a list read after the delete', async () => {
    await read()
    await webhook('enhanced_tag', 'et-1', 'delete')
    await webhook('rest_mode_period', 'rm-1', 'delete')
    // Older than the margin on the read mark.
    await pool.query(`UPDATE source_day_tags SET deleted_at = now() - interval '1 hour' WHERE user_id = $1 AND deleted_at IS NOT NULL`, [USER])
    await pool.query(`UPDATE source_rest_periods SET deleted_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    await read()
    expect(await live()).toEqual(['enhanced_tag:et-1', 'tag:tg-1'])
    expect((await rests())[0].deleted_at).toBeNull()
  })

  it('leaves a rest period still going when the list lacks it, and tombstones an open tag', async () => {
    held.rest_mode_period = [{ ...rest, end_day: null, end_time: null, episodes: [] } as never]
    await read()
    await pool.query(`UPDATE source_day_tags SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    await pool.query(`UPDATE source_rest_periods SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    held.rest_mode_period = [{ ...rest, id: 'rm-2' }]
    held.tag = [{ ...note, id: 'tg-2', timestamp: `${DAY}T18:00:00` }]
    expect(await read({ tombstoneAbsent: true })).toMatchObject({ restPeriodsTombstoned: 0, dayTagsTombstoned: 1 })
    expect((await rests()).map(r => r.deleted_at)).toEqual([null, null])
  })

  it('leaves a rest period reaching past the days read', async () => {
    held.rest_mode_period = [{ ...rest, end_day: '2026-10-30' }]
    await read()
    await pool.query(`UPDATE source_rest_periods SET updated_at = now() - interval '1 hour' WHERE user_id = $1`, [USER])
    held.rest_mode_period = [{ ...rest, id: 'rm-2' }]
    expect(await read({ tombstoneAbsent: true })).toMatchObject({ restPeriodsTombstoned: 0 })
  })

  it('skips tags without the tag scope as not shared, without a request or a report', async () => {
    await connect('extapi:personal extapi:daily')
    const report = await read()
    expect(report.notShared).toEqual(expect.arrayContaining(['enhanced_tag', 'tag']))
    expect(requested).not.toContain('tag')
    expect(requested).not.toContain('enhanced_tag')
    expect(await rests()).toHaveLength(1)
    expect(await webhook('tag', 'tg-1')).toEqual({ result: 'ignored', reason: 'tag is not shared' })
  })

  it('carries on past a rest mode refusal the scope map did not expect', async () => {
    held.rest_mode_period = 401
    const report = await read()
    expect(report).toMatchObject({ refusedDespiteGrant: ['rest_mode_period'], stoppedEarly: null })
    expect(await live()).toHaveLength(2)
    expect(await webhook('rest_mode_period', 'rm-1')).toEqual({ result: 'forbidden' })
  })

  it('carries on past a collection that fails', async () => {
    held.enhanced_tag = 500
    const report = await read()
    expect(report).toMatchObject({ failed: ['enhanced_tag'], stoppedEarly: null })
    expect(await live()).toEqual(['tag:tg-1'])
    expect(await rests()).toHaveLength(1)
  })

  it('does not call the ring fresh for an entry typed into the app', async () => {
    await read()
    await webhook('tag', 'tg-1')
    expect((await repo.getOuraCloudTokens(USER))?.lastDataAt).toBeNull()
  })

  it('keeps the note out of a failed write\'s error, and still writes the rest periods', async () => {
    const failing = Object.assign(Object.create(repo), {
      upsertSourceDayTags: async () => { throw Object.assign(new Error('Failed query\nparams: made-up comment'), { cause: { code: '23505' } }) },
    }) as typeof repo
    const { backfillOuraCloud } = await import('@/lib/oura/cloud/backfill')
    const out = await backfillOuraCloud({ repo: failing, config: CONFIG }, USER, { from: DAY, to: DAY, dryRun: false, heartRate: false, tz: 'Australia/Brisbane' })
    expect(out.ok && out.report.failed).toEqual(['Oura day tags could not be stored (23505)'])
    expect(await rests()).toHaveLength(1)

    const { handleOuraWebhookEvent } = await import('@/lib/oura/cloud/webhook')
    const thrown = await handleOuraWebhookEvent({ repo: failing, config: CONFIG }, { event_type: 'update', data_type: 'tag', object_id: 'tg-1', user_id: OURA_USER })
      .then(() => null, (e: Error) => e)
    expect(thrown?.message).toBe('Oura day tags could not be stored (23505)')
    expect(thrown?.cause).toBeUndefined()
  })
})
