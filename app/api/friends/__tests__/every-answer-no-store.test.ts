// #4680, #4684, #4689: every answer a friends route gives carries `Cache-Control: private, no-store`
// (a 404 about an event names whose friend you are), and a repository fault answers a JSON 500 rather
// than Next's bare one. Behavioural: each handler is called with a mocked session, rate limiter and
// repository, once per way it can answer, and the header is checked on every response.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { NotFoundError } from '@trainingai/shared/errors'

const UID = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const ID = '00000000-0000-4000-8000-0000000000c3'

let sessionUser: { id: string; timezone?: string } | null = null
let limited = false
let fault: unknown = null
let notFound = false
const reportServerError = vi.fn()

const answer = (ok: unknown) => async () => {
  if (fault) throw fault
  if (notFound) throw new NotFoundError('Thing')
  return ok
}
const repo = {
  listFriendships: answer([]),
  sendFriendRequest: answer({ id: ID }),
  acceptFriendRequest: answer({ id: ID }),
  declineFriendRequest: answer(undefined),
  removeFriend: answer(undefined),
  getFriendIds: answer([OTHER]),
  listFriendReactions: answer({ reactions: [], asOf: '2026-01-01T00:00:00.000Z' }),
  addFriendReaction: answer({ created: true, reaction: { id: ID } }),
  removeFriendReaction: answer(undefined),
  countUnseenFriendReactions: answer({ count: 0, asOf: '2026-01-01T00:00:00.000Z' }),
  listFriendChallenges: answer({ challenges: [], asOf: '2026-01-01T00:00:00.000Z' }),
  createFriendChallenge: answer({ id: ID }),
  getFriendChallengeScoreboard: answer({ rows: [] }),
  acceptFriendChallenge: answer(undefined),
  declineFriendChallenge: answer(undefined),
  leaveFriendChallenge: answer(undefined),
  cancelFriendChallenge: answer(undefined),
  listPersonalRecordsDated: answer([]),
  // `null` is the route's own 404 for a friendship that is not there.
  listFriendSavedMeals: async () => {
    if (fault) throw fault
    return notFound ? null : []
  },
}

vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => repo, getRepository: async () => repo }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => !limited }))
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
vi.mock('@/lib/data/postgres/slices/friend-feed', () => ({
  loadFriendFeed: async () => {
    if (fault) throw fault
    return { events: [], users: {} }
  },
}))
vi.mock('@/lib/data/postgres/client', () => {
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {}
    for (const m of ['from', 'where', 'orderBy', 'limit', 'groupBy', 'innerJoin', 'leftJoin']) c[m] = () => c
    c.then = (resolve: (v: unknown) => unknown) => Promise.resolve([]).then(resolve)
    return c
  }
  return { getDb: () => ({ select: chain, selectDistinct: chain }) }
})

const req = (body?: string, url = 'http://localhost/api/x') =>
  new Request(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } })
const json = (o: unknown) => req(JSON.stringify(o))
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

type Handler = (...a: never[]) => Promise<Response>
interface Case { name: string; status: number; run: () => Promise<Response>; user?: boolean; limit?: boolean; fault?: boolean; notFound?: boolean }

async function routes() {
  const friends = await import('../route')
  const feed = await import('../feed/route')
  const board = await import('../leaderboard/route')
  const byId = await import('../[id]/route')
  const lifts = await import('../[id]/lifts/route')
  const meals = await import('../[id]/saved-meals/route')
  const reactions = await import('../reactions/route')
  const reaction = await import('../reactions/[id]/route')
  const unseen = await import('../reactions/unseen/route')
  const challenges = await import('../challenges/route')
  const verbs = {
    accept: await import('../challenges/[id]/accept/route'),
    decline: await import('../challenges/[id]/decline/route'),
    leave: await import('../challenges/[id]/leave/route'),
    cancel: await import('../challenges/[id]/cancel/route'),
  }
  const call = <A extends unknown[]>(h: unknown, ...a: A) => () => (h as (...x: A) => Promise<Response>)(...a)
  const reactionBody = { eventKind: 'pr', eventId: ID, kind: 'fire' }
  const challengeBody = { metric: 'sessions', inviteeIds: [OTHER] }

  const cases: Case[] = [
    { name: 'GET /friends 200', status: 200, run: call(friends.GET) },
    { name: 'GET /friends 401', status: 401, user: false, run: call(friends.GET) },
    { name: 'GET /friends 500', status: 500, fault: true, run: call(friends.GET) },

    { name: 'POST /friends 202', status: 202, run: call(friends.POST, json({ emailOrCode: 'a@example.test' })) },
    { name: 'POST /friends 401', status: 401, user: false, run: call(friends.POST, json({})) },
    { name: 'POST /friends 429', status: 429, limit: true, run: call(friends.POST, json({ emailOrCode: 'abc' })) },
    { name: 'POST /friends 413', status: 413, run: call(friends.POST, req('x'.repeat(5000))) },
    { name: 'POST /friends 400 json', status: 400, run: call(friends.POST, req('{nope')) },
    { name: 'POST /friends 400 field', status: 400, run: call(friends.POST, json({})) },
    { name: 'POST /friends 202 (no such account, #4744)', status: 202, notFound: true, run: call(friends.POST, json({ emailOrCode: 'abc' })) },
    { name: 'POST /friends 500', status: 500, fault: true, run: call(friends.POST, json({ emailOrCode: 'abc' })) },

    { name: 'GET /friends/feed 200', status: 200, run: call(feed.GET) },
    { name: 'GET /friends/feed 401', status: 401, user: false, run: call(feed.GET) },
    { name: 'GET /friends/feed 429', status: 429, limit: true, run: call(feed.GET) },
    { name: 'GET /friends/feed 500', status: 500, fault: true, run: call(feed.GET) },

    { name: 'GET /friends/leaderboard 200', status: 200, run: call(board.GET, req()) },
    { name: 'GET /friends/leaderboard 401', status: 401, user: false, run: call(board.GET, req()) },
    { name: 'GET /friends/leaderboard 429', status: 429, limit: true, run: call(board.GET, req()) },
    { name: 'GET /friends/leaderboard 500', status: 500, fault: true, run: call(board.GET, req()) },

    { name: 'PATCH /friends/[id] 200', status: 200, run: call(byId.PATCH, json({ action: 'accept' }), ctx(ID)) },
    { name: 'PATCH /friends/[id] 204', status: 204, run: call(byId.PATCH, json({ action: 'decline' }), ctx(ID)) },
    { name: 'PATCH /friends/[id] 401', status: 401, user: false, run: call(byId.PATCH, json({}), ctx(ID)) },
    { name: 'PATCH /friends/[id] 429', status: 429, limit: true, run: call(byId.PATCH, json({}), ctx(ID)) },
    { name: 'PATCH /friends/[id] 400 id', status: 400, run: call(byId.PATCH, json({ action: 'accept' }), ctx('nope')) },
    { name: 'PATCH /friends/[id] 400 action', status: 400, run: call(byId.PATCH, json({ action: 'x' }), ctx(ID)) },
    { name: 'PATCH /friends/[id] 413', status: 413, run: call(byId.PATCH, req('x'.repeat(5000)), ctx(ID)) },
    { name: 'PATCH /friends/[id] 404', status: 404, notFound: true, run: call(byId.PATCH, json({ action: 'accept' }), ctx(ID)) },
    { name: 'PATCH /friends/[id] 500', status: 500, fault: true, run: call(byId.PATCH, json({ action: 'accept' }), ctx(ID)) },

    { name: 'DELETE /friends/[id] 204', status: 204, run: call(byId.DELETE, req(), ctx(ID)) },
    { name: 'DELETE /friends/[id] 401', status: 401, user: false, run: call(byId.DELETE, req(), ctx(ID)) },
    { name: 'DELETE /friends/[id] 429', status: 429, limit: true, run: call(byId.DELETE, req(), ctx(ID)) },
    { name: 'DELETE /friends/[id] 400', status: 400, run: call(byId.DELETE, req(), ctx('nope')) },
    { name: 'DELETE /friends/[id] 404', status: 404, notFound: true, run: call(byId.DELETE, req(), ctx(ID)) },
    { name: 'DELETE /friends/[id] 500', status: 500, fault: true, run: call(byId.DELETE, req(), ctx(ID)) },

    { name: 'GET lifts 200', status: 200, run: call(lifts.GET, req(), ctx(OTHER)) },
    { name: 'GET lifts 401', status: 401, user: false, run: call(lifts.GET, req(), ctx(OTHER)) },
    { name: 'GET lifts 429', status: 429, limit: true, run: call(lifts.GET, req(), ctx(OTHER)) },
    { name: 'GET lifts 400', status: 400, run: call(lifts.GET, req(), ctx('nope')) },
    { name: 'GET lifts 404', status: 404, run: call(lifts.GET, req(), ctx(ID)) },
    { name: 'GET lifts 500', status: 500, fault: true, run: call(lifts.GET, req(), ctx(OTHER)) },

    { name: 'GET saved-meals 200', status: 200, run: call(meals.GET, req(), ctx(ID)) },
    { name: 'GET saved-meals 401', status: 401, user: false, run: call(meals.GET, req(), ctx(ID)) },
    { name: 'GET saved-meals 429', status: 429, limit: true, run: call(meals.GET, req(), ctx(ID)) },
    { name: 'GET saved-meals 400', status: 400, run: call(meals.GET, req(), ctx('nope')) },
    { name: 'GET saved-meals 404', status: 404, notFound: true, run: call(meals.GET, req(), ctx(ID)) },
    { name: 'GET saved-meals 500', status: 500, fault: true, run: call(meals.GET, req(), ctx(ID)) },

    { name: 'GET reactions 200', status: 200, run: call(reactions.GET, req()) },
    { name: 'GET reactions 401', status: 401, user: false, run: call(reactions.GET, req()) },
    { name: 'GET reactions 429', status: 429, limit: true, run: call(reactions.GET, req()) },
    { name: 'GET reactions 400', status: 400, run: call(reactions.GET, req(undefined, 'http://localhost/api/x?since=nope')) },
    { name: 'GET reactions 500', status: 500, fault: true, run: call(reactions.GET, req()) },

    { name: 'POST reactions 201', status: 201, run: call(reactions.POST, json(reactionBody)) },
    { name: 'POST reactions 401', status: 401, user: false, run: call(reactions.POST, json(reactionBody)) },
    { name: 'POST reactions 429', status: 429, limit: true, run: call(reactions.POST, json(reactionBody)) },
    { name: 'POST reactions 413', status: 413, run: call(reactions.POST, req('x'.repeat(2000))) },
    { name: 'POST reactions 400 json', status: 400, run: call(reactions.POST, req('{nope')) },
    { name: 'POST reactions 400 body', status: 400, run: call(reactions.POST, json({})) },
    { name: 'POST reactions 404', status: 404, notFound: true, run: call(reactions.POST, json(reactionBody)) },
    { name: 'POST reactions 500', status: 500, fault: true, run: call(reactions.POST, json(reactionBody)) },

    { name: 'DELETE reaction 200', status: 200, run: call(reaction.DELETE, req(), ctx(ID)) },
    { name: 'DELETE reaction 401', status: 401, user: false, run: call(reaction.DELETE, req(), ctx(ID)) },
    { name: 'DELETE reaction 429', status: 429, limit: true, run: call(reaction.DELETE, req(), ctx(ID)) },
    { name: 'DELETE reaction 404 id', status: 404, run: call(reaction.DELETE, req(), ctx('nope')) },
    { name: 'DELETE reaction 404', status: 404, notFound: true, run: call(reaction.DELETE, req(), ctx(ID)) },
    { name: 'DELETE reaction 500', status: 500, fault: true, run: call(reaction.DELETE, req(), ctx(ID)) },

    { name: 'GET unseen 200', status: 200, run: call(unseen.GET, req()) },
    { name: 'GET unseen 401', status: 401, user: false, run: call(unseen.GET, req()) },
    { name: 'GET unseen 429', status: 429, limit: true, run: call(unseen.GET, req()) },
    { name: 'GET unseen 400', status: 400, run: call(unseen.GET, req(undefined, 'http://localhost/api/x?since=nope')) },
    { name: 'GET unseen 500', status: 500, fault: true, run: call(unseen.GET, req()) },

    // #4694: the friends' challenges routes
    { name: 'GET challenges 200', status: 200, run: call(challenges.GET, req()) },
    { name: 'GET challenges 401', status: 401, user: false, run: call(challenges.GET, req()) },
    { name: 'GET challenges 429', status: 429, limit: true, run: call(challenges.GET, req()) },
    { name: 'GET challenges 500', status: 500, fault: true, run: call(challenges.GET, req()) },

    { name: 'POST challenges 201', status: 201, run: call(challenges.POST, json(challengeBody)) },
    { name: 'POST challenges 401', status: 401, user: false, run: call(challenges.POST, json(challengeBody)) },
    { name: 'POST challenges 429', status: 429, limit: true, run: call(challenges.POST, json(challengeBody)) },
    { name: 'POST challenges 413', status: 413, run: call(challenges.POST, req('x'.repeat(2000))) },
    { name: 'POST challenges 400 json', status: 400, run: call(challenges.POST, req('{nope')) },
    { name: 'POST challenges 400 body', status: 400, run: call(challenges.POST, json({})) },
    { name: 'POST challenges 404', status: 404, notFound: true, run: call(challenges.POST, json(challengeBody)) },
    { name: 'POST challenges 500', status: 500, fault: true, run: call(challenges.POST, json(challengeBody)) },

    { name: 'GET challenges?id 200', status: 200, run: call(challenges.GET, req(undefined, `http://localhost/api/x?id=${ID}`)) },
    { name: 'GET challenges?id 404 id', status: 404, run: call(challenges.GET, req(undefined, 'http://localhost/api/x?id=nope')) },
    { name: 'GET challenges?id 404', status: 404, notFound: true, run: call(challenges.GET, req(undefined, `http://localhost/api/x?id=${ID}`)) },
    { name: 'GET challenges?id 500', status: 500, fault: true, run: call(challenges.GET, req(undefined, `http://localhost/api/x?id=${ID}`)) },

    ...(['accept', 'decline', 'leave', 'cancel'] as const).flatMap(v => [
      { name: `POST ${v} 200`, status: 200, run: call(verbs[v].POST, req(), ctx(ID)) },
      { name: `POST ${v} 401`, status: 401, user: false, run: call(verbs[v].POST, req(), ctx(ID)) },
      { name: `POST ${v} 429`, status: 429, limit: true, run: call(verbs[v].POST, req(), ctx(ID)) },
      { name: `POST ${v} 404 id`, status: 404, run: call(verbs[v].POST, req(), ctx('nope')) },
      { name: `POST ${v} 404`, status: 404, notFound: true, run: call(verbs[v].POST, req(), ctx(ID)) },
      { name: `POST ${v} 500`, status: 500, fault: true, run: call(verbs[v].POST, req(), ctx(ID)) },
    ]),
  ]
  return cases
}

beforeEach(() => {
  sessionUser = { id: UID, timezone: 'Australia/Brisbane' }
  limited = false
  fault = null
  notFound = false
  reportServerError.mockClear()
})

describe('friends routes answer private, no-store on every branch', () => {
  it('covers every route file', async () => {
    const { readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const root = join(import.meta.dirname, '..')
    const walk = (d: string): string[] => readdirSync(d).flatMap(n => {
      const p = join(d, n)
      return statSync(p).isDirectory() ? (n === '__tests__' || n === '__check_fixture__' ? [] : walk(p)) : n === 'route.ts' ? [p] : []
    })
    expect(walk(root).length).toBe(14)
    const names = new Set((await routes()).map(c => c.name.split(' ').slice(0, 2).join(' ')))
    // One entry per exported handler: a new handler or route file fails here until it has cases.
    expect(names.size).toBe(19)
  })

  it('answers every case with its status and the header', async () => {
    for (const c of await routes()) {
      sessionUser = c.user === false ? null : { id: UID, timezone: 'Australia/Brisbane' }
      limited = c.limit === true
      fault = c.fault ? new Error('boom') : null
      notFound = c.notFound === true
      reportServerError.mockClear()
      const res = await c.run()
      expect(res.status, c.name).toBe(c.status)
      expect(res.headers.get('Cache-Control'), c.name).toBe('private, no-store')
      if (c.status >= 500) {
        expect(res.headers.get('Content-Type'), c.name).toMatch(/json/)
        expect(await res.json(), c.name).toHaveProperty('error')
        expect(reportServerError, c.name).toHaveBeenCalledTimes(1)
      }
    }
  })

  it('answers the feed of someone with no friends yet with the header', async () => {
    const { GET } = await import('../feed/route')
    const before = repo.getFriendIds
    repo.getFriendIds = async () => []
    try {
      const res = await (GET as Handler)()
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(await res.json()).toEqual({ events: [], users: {} })
    } finally {
      repo.getFriendIds = before
    }
  })

  it('answers a database timeout 503 with a retry hint', async () => {
    const { GET } = await import('../route')
    fault = Object.assign(new Error('canceling statement'), { code: '57014' })
    const res = await (GET as Handler)()
    expect(res.status).toBe(503)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('Retry-After')).toBe('5')
  })

  it('answers a fault thrown before the handler reaches the repository (the session read)', async () => {
    const { GET } = await import('../feed/route')
    sessionUser = { get id(): string { throw new Error('boom') } } as never
    const res = await (GET as Handler)()
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
