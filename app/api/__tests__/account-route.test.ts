// #2120 — `DELETE /api/account`, the gate in front of `repo.deleteAccount`. The repository is mocked
// here; what the deletion removes is `lib/data/postgres/__tests__/account-deletion.test.ts`.
//
// Each refusal case is built so that only the guard it names can refuse it: the cross-account case
// carries the correct phrase, so a missing `.strict()` would let it through rather than fail it for
// the phrase instead.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { encryptOuraToken } from '@/lib/oura/cloud/token-cipher'

// A fresh id per case: the limiter is real and keyed by user, so a shared id would carry one case's
// attempts into the next.
let sessionUser = ''
const authMock = vi.fn(async () => (sessionUser ? { user: { id: sessionUser } } : null) as unknown)
vi.mock('@/auth', () => ({ auth: () => authMock() }))

const deleteAccount = vi.fn()
// The Oura token store `disconnectOuraAccount` reads (#2892); no row unless a case stores one.
const getOuraCloudTokens = vi.fn()
const deleteOuraCloudTokens = vi.fn()
const repo = { deleteAccount, getOuraCloudTokens, deleteOuraCloudTokens }
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))

const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const OTHER = '00000000-0000-4000-8000-00000000beef'
const DELETED = {
  deleted: true,
  anonymised: { aiCallLog: 2, errorEvents: 1, authoredExercises: 1 },
  purged: { dbQueryLog: 0, rateLimits: 1, invitedEmails: 1, emailPreimage: 0 },
}

async function del(body: unknown, cookies = '') {
  const { DELETE } = await import('@/app/api/account/route')
  return DELETE(new NextRequest('http://x/api/account', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', ...(cookies ? { cookie: cookies } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

const revokeNone = () => deleteOuraCloudTokens.mock.calls.length === 0

vi.spyOn(console, 'error').mockImplementation(() => {})

describe('DELETE /api/account (#2120)', () => {
  beforeEach(() => {
    sessionUser = crypto.randomUUID()
    deleteAccount.mockReset().mockResolvedValue(DELETED)
    getOuraCloudTokens.mockReset().mockResolvedValue(null)
    deleteOuraCloudTokens.mockReset().mockResolvedValue(true)
    reportServerError.mockReset()
  })

  it('refuses a request with no session and deletes nothing', async () => {
    sessionUser = ''
    const res = await del({ confirm: 'DELETE' })
    expect(res.status).toBe(401)
    expect(deleteAccount).not.toHaveBeenCalled()
  })

  it('deletes the SESSION\'s account, and only that one', async () => {
    const res = await del({ confirm: 'DELETE' })
    expect(res.status).toBe(200)
    expect(deleteAccount).toHaveBeenCalledTimes(1)
    expect(deleteAccount).toHaveBeenCalledWith(sessionUser)
    expect(await res.json()).toMatchObject({ ok: true, deleted: true, anonymised: DELETED.anonymised })
  })

  it('refuses a body that names another account, even with the right phrase', async () => {
    for (const body of [{ confirm: 'DELETE', userId: OTHER }, { confirm: 'DELETE', id: OTHER }]) {
      const res = await del(body)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/only your own account/)
    }
    expect(deleteAccount).not.toHaveBeenCalled()
  })

  it('refuses without the typed phrase, and says what to type', async () => {
    for (const body of [{}, { confirm: 'delete' }, { confirm: 'DELETE ' }, { confirm: true }]) {
      const res = await del(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect((await res.json()).error).toBe('Type DELETE to confirm.')
      sessionUser = crypto.randomUUID()
    }
    expect(deleteAccount).not.toHaveBeenCalled()
  })

  it('refuses a malformed and an oversized body before parsing it', async () => {
    expect((await del('{not json')).status).toBe(400)
    sessionUser = crypto.randomUUID()
    expect((await del({ confirm: 'DELETE', pad: 'x'.repeat(2048) })).status).toBe(413)
    expect(deleteAccount).not.toHaveBeenCalled()
  })

  it('rate-limits a fourth attempt inside the hour without reaching the repository', async () => {
    for (let i = 0; i < 3; i++) expect((await del({ confirm: 'nope' })).status).toBe(400)
    const res = await del({ confirm: 'DELETE' })
    expect(res.status).toBe(429)
    expect(deleteAccount).not.toHaveBeenCalled()
  })

  it('ends the session on success: every session cookie the request carried is expired', async () => {
    const res = await del({ confirm: 'DELETE' }, 'authjs.session-token.0=a; authjs.session-token.1=b; theme=dark')
    const set = res.headers.getSetCookie()
    for (const name of ['authjs.session-token', 'authjs.session-token.0', 'authjs.session-token.1']) {
      const line = set.find(c => c.startsWith(`${name}=`))
      expect(line, name).toBeDefined()
      expect(line).toMatch(/Max-Age=0/i)
    }
    expect(set.some(c => c.startsWith('theme='))).toBe(false)
  })

  it('reports a failed deletion, keeps the session, and says nothing was removed', async () => {
    deleteAccount.mockRejectedValueOnce(new Error('food_logs_food_item_id_fkey'))
    const res = await del({ confirm: 'DELETE' }, 'authjs.session-token=a')
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/nothing was removed/)
    expect(res.headers.getSetCookie()).toEqual([])
    expect(reportServerError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ userId: sessionUser }))
  })

  it('answers a busy deletion as 409 busy, keeps the session, revokes nothing, and reports no fault (#4162)', async () => {
    const { BusyError } = await import('@trainingai/shared/errors')
    deleteAccount.mockRejectedValueOnce(new BusyError('Nothing was deleted; try again in a moment.'))
    const res = await del({ confirm: 'DELETE' }, 'authjs.session-token=a')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Nothing was deleted; try again in a moment.', busy: true })
    expect(res.headers.getSetCookie()).toEqual([])
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('a busy answer gives its attempt back: five in a row, then the deletion still goes through (review of #4192)', async () => {
    const { BusyError } = await import('@trainingai/shared/errors')
    for (let i = 0; i < 5; i++) {
      deleteAccount.mockRejectedValueOnce(new BusyError('Nothing was deleted; try again in a moment.'))
      expect((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status).toBe(409)
    }
    expect((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status).toBe(200)
  })

  it('caps busy answers at ten an hour: eleven busy calls are ten 409s then a 429, and a real deletion works once the window ends (#4194)', async () => {
    const { BusyError } = await import('@trainingai/shared/errors')
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const statuses: number[] = []
      for (let i = 0; i < 11; i++) {
        deleteAccount.mockRejectedValueOnce(new BusyError('Nothing was deleted; try again in a moment.'))
        statuses.push((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status)
      }
      expect(statuses).toEqual([...Array(10).fill(409), 429])
      // The eleventh was refused before the database: only ten reached the deletion, and nothing was removed.
      expect(deleteAccount).toHaveBeenCalledTimes(10)
      expect(revokeNone()).toBe(true)
      // The lock is released (the eleventh queued failure was never consumed); a new window opens.
      deleteAccount.mockReset().mockResolvedValue(DELETED)
      vi.setSystemTime(Date.now() + 61 * 60 * 1000)
      expect((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  it('twenty busy calls in a row: at most 13 reach the deletion, the rest are refused untouched (review of #4195)', async () => {
    const { BusyError } = await import('@trainingai/shared/errors')
    deleteAccount.mockRejectedValue(new BusyError('Nothing was deleted; try again in a moment.'))
    const statuses: number[] = []
    for (let i = 0; i < 20; i++) statuses.push((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status)
    expect(deleteAccount.mock.calls.length).toBeLessThanOrEqual(13)
    expect(deleteAccount).toHaveBeenCalledTimes(10)
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(409))
    expect(statuses.slice(10)).toEqual(Array(10).fill(429))
    expect(revokeNone()).toBe(true)
  })

  it('a failure that is not busy still spends its attempt: the fourth in an hour is 429', async () => {
    deleteAccount.mockRejectedValue(new Error('boom'))
    for (let i = 0; i < 3; i++) expect((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status).toBe(500)
    expect((await del({ confirm: 'DELETE' }, 'authjs.session-token=a')).status).toBe(429)
  })

  it('answers 404, keeping the session, when no account matched', async () => {
    deleteAccount.mockResolvedValueOnce({ ...DELETED, deleted: false })
    const res = await del({ confirm: 'DELETE' }, 'authjs.session-token=a')
    expect(res.status).toBe(404)
    expect(res.headers.getSetCookie()).toEqual([])
  })

  describe('the Oura grant (#2892)', () => {
    const ACCESS = 'access-token-value-that-must-not-be-logged'
    const savedKey = process.env.OURA_TOKEN_KEY
    const fetchMock = vi.fn()

    beforeEach(() => {
      process.env.OURA_TOKEN_KEY = 'k'.repeat(48)
      fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 200 }))
      vi.stubGlobal('fetch', fetchMock)
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      if (savedKey === undefined) delete process.env.OURA_TOKEN_KEY
      else process.env.OURA_TOKEN_KEY = savedKey
    })

    function connected() {
      getOuraCloudTokens.mockResolvedValue({
        accessToken: encryptOuraToken(ACCESS, sessionUser, 'access_token'),
        refreshToken: encryptOuraToken('refresh-token-value', sessionUser, 'refresh_token'),
        expiresAt: new Date(Date.now() + 3_600_000),
        scope: 'daily',
      })
    }

    it('deletes the account, then revokes a connected user\'s grant once', async () => {
      connected()
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(200)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(String(fetchMock.mock.calls[0][0])).toContain('/oauth/revoke')
      // Revoked only after the deletion committed, so a failed deletion leaves Oura connected.
      expect(deleteAccount.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0])
      expect(deleteAccount).toHaveBeenCalledWith(sessionUser)
    })

    it('still deletes when Oura cannot be reached', async () => {
      connected()
      fetchMock.mockRejectedValue(new TypeError('fetch failed'))
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(200)
      expect(deleteAccount).toHaveBeenCalledTimes(1)
    })

    it('still deletes when Oura answers with an error', async () => {
      connected()
      fetchMock.mockResolvedValue(new Response('nope', { status: 500 }))
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(200)
      expect(deleteAccount).toHaveBeenCalledTimes(1)
    })

    it('still deletes when the token store throws, and logs no token', async () => {
      connected()
      getOuraCloudTokens.mockRejectedValue(new Error('connection terminated'))
      const logged = vi.mocked(console.error).mock.calls.length
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(200)
      expect(deleteAccount).toHaveBeenCalledTimes(1)
      expect(reportServerError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ userId: sessionUser }))
      const lines = vi.mocked(console.error).mock.calls.slice(logged).flat().map(String).join(' ')
      expect(lines).not.toContain(ACCESS)
    })

    it('a failed deletion leaves the Oura grant alone: no revoke, tokens not touched', async () => {
      connected()
      deleteAccount.mockRejectedValueOnce(new Error('deadlock detected'))
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(500)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(deleteOuraCloudTokens).not.toHaveBeenCalled()
    })

    it('makes no call to Oura for a user with no grant', async () => {
      const res = await del({ confirm: 'DELETE' })
      expect(res.status).toBe(200)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(deleteAccount).toHaveBeenCalledTimes(1)
    })
  })
})
