// #4314, against a real Postgres with Oura mocked at `fetch`: a token refresh in flight during a
// disconnect stores nothing and does not bring the connection back.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { OURA_REVOKE_URL, OURA_TOKEN_URL, type OuraOAuthConfig } from '@/lib/oura/cloud/config'
import { decryptOuraToken, encryptOuraToken } from '@/lib/oura/cloud/token-cipher'
import { disconnectOuraAccount, forceOuraTokenRefresh, getOuraAccessToken, getOuraConnection } from '@/lib/oura/cloud/tokens'

vi.mock('@/lib/oura/cloud/backfill', () => ({ startOuraConnectBackfill: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000431401'
const CONFIG: OuraOAuthConfig = { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'http://localhost:3000/api/oura/callback' }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe.skipIf(!canRun)('#4314 — a refresh never brings a disconnected ring back', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const savedKey = process.env.OURA_TOKEN_KEY
  const revoked: string[] = []
  let tokenCalls = 0
  /** Oura's token endpoint answers only when the test lets it, so the refresh can be held in flight. */
  let answer: (res: Response) => void
  let asked: Promise<void>

  const raw = (q: string, p: unknown[] = []) => pool.query(q, p)
  const rows = async () => (await raw('SELECT count(*)::int AS n FROM oura_tokens WHERE user_id = $1', [USER])).rows[0].n
  const stored = (access: string, refresh: string, expiresAt: Date) => ({
    accessToken: encryptOuraToken(access, USER, 'access_token'),
    refreshToken: encryptOuraToken(refresh, USER, 'refresh_token'),
    expiresAt, scope: 'daily', ouraUserId: 'oura-4314',
  })
  const storedAccess = async () =>
    decryptOuraToken((await repo.getOuraCloudTokens(USER))!.accessToken, USER, 'access_token')
  const grant = () => json({ access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 86400 })

  beforeAll(async () => {
    process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
  })
  beforeEach(async () => {
    await raw('DELETE FROM users WHERE id = $1', [USER])
    await raw(`INSERT INTO users (id, email, timezone) VALUES ($1, 'oura-4314@example.com', 'Australia/Brisbane')`, [USER])
    await repo.saveOuraCloudTokens(USER, stored('access-old', 'refresh-old', new Date(Date.now() - 1000)))
    revoked.length = 0
    tokenCalls = 0
    let markAsked!: () => void
    asked = new Promise<void>(resolve => { markAsked = resolve })
    const response = new Promise<Response>(resolve => { answer = resolve })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith(OURA_TOKEN_URL)) { tokenCalls++; markAsked(); return response }
      if (url.startsWith(OURA_REVOKE_URL)) { revoked.push(new URL(url).searchParams.get('access_token')!); return json({}) }
      throw new Error('unexpected request')
    }))
  })
  afterEach(() => vi.unstubAllGlobals())
  afterAll(async () => {
    process.env.OURA_TOKEN_KEY = savedKey
    if (canRun) await raw('DELETE FROM users WHERE id = $1', [USER])
  })

  it('disconnect first: the answer that arrives after it is not stored, is revoked, and reads as not connected', async () => {
    const first = getOuraAccessToken(repo, CONFIG, USER)
    await asked
    const second = getOuraAccessToken(repo, CONFIG, USER) // shares the refresh in flight
    await disconnectOuraAccount(repo, USER)
    answer(grant())

    expect(await Promise.all([first, second])).toEqual([null, null])
    expect(tokenCalls).toBe(1)
    expect(await rows()).toBe(0)
    expect(revoked).toContain('access-new')
    expect((await getOuraConnection(repo, USER)).connected).toBe(false)
  })

  it('refresh first: the disconnect removes what it stored', async () => {
    const refresh = getOuraAccessToken(repo, CONFIG, USER)
    await asked
    answer(grant())
    expect(await refresh).toBe('access-new')

    await disconnectOuraAccount(repo, USER)

    expect(await rows()).toBe(0)
    expect(revoked).toContain('access-new')
  })

  it('Oura refusing the refresh of a disconnected ring is "not connected", not a renewal to ask for', async () => {
    const refresh = getOuraAccessToken(repo, CONFIG, USER)
    await asked
    await disconnectOuraAccount(repo, USER)
    answer(json({ error: 'invalid_grant' }, 400))

    expect(await refresh).toBeNull()
    expect(await rows()).toBe(0)
  })

  it('connected again meanwhile: the newer connection is kept, used and not revoked', async () => {
    const first = getOuraAccessToken(repo, CONFIG, USER)
    await asked
    const second = getOuraAccessToken(repo, CONFIG, USER)
    await disconnectOuraAccount(repo, USER)
    await repo.saveOuraCloudTokens(USER, stored('access-again', 'refresh-again', new Date(Date.now() + 86_400_000)))
    answer(grant())

    expect(await Promise.all([first, second])).toEqual(['access-again', 'access-again'])
    expect(await storedAccess()).toBe('access-again')
    expect(revoked).toEqual(['access-old'])
  })

  it('a forced refresh that a disconnect overtakes reports not connected', async () => {
    const run = forceOuraTokenRefresh(repo, CONFIG, USER, false)
    await asked
    await disconnectOuraAccount(repo, USER)
    answer(grant())

    expect(await run).toMatchObject({ outcome: 'not_connected' })
    expect(await rows()).toBe(0)
  })
})
