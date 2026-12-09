// #4408: a Coach turn that carries only what the server does not hold. The model is a stub (no real
// call is made, no key is read): `loggedStreamText` records what it was handed. The saved thread is a
// real row, so what the delta is laid over is what the database returns. Needs DATABASE_URL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { buildDelta, messageFingerprint, type ServerCopy } from '@trainingai/shared/coach/delta'
import { recordedConversation, NEXT_QUESTION } from '@/lib/coach/__tests__/fixtures/recorded-conversation'

const canRun = !!process.env.DATABASE_URL
const ME = '00000000-0000-4000-8000-000000440801'
const OTHER = '00000000-0000-4000-8000-000000440802'

const state = vi.hoisted(() => ({ user: '', calls: [] as { system: string; messages: unknown[] }[] }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: state.user, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({ listInjuries: async () => [] }) }))
vi.mock('@ai-sdk/google', () => ({ google: { tools: { googleSearch: () => ({}) } } }))
vi.mock('@/lib/ai/instrument', () => ({
  loggedStreamText: (_meta: unknown, args: { system: string; messages: unknown[] }) => {
    state.calls.push(args)
    return { toUIMessageStream: () => new ReadableStream({ start: c => c.close() }) }
  },
}))

type M = { id?: string; role: string; parts: unknown[] }
const plain = (m: M) => ({ role: m.role, parts: m.parts })
/** The same value with object keys in sorted order: Postgres jsonb does not keep a key order. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)]))
      : v

async function post(body: unknown) {
  const { POST } = await import('@/app/api/coach/route')
  return POST(new Request('http://localhost/api/coach', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }))
}

describe.skipIf(!canRun)('/api/coach incremental turn (#4408)', () => {
  let threadId = ''
  let held: ServerCopy
  const saved = recordedConversation(20)

  async function save(userId: string, id: string | null, messages: M[]) {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { saveThread } = await import('@/lib/coach/threads')
    return saveThread(getDb(), userId, id, messages.map(plain))
  }
  async function copyOf(userId: string, id: string, messages: M[]): Promise<ServerCopy> {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { loadThreadState } = await import('@/lib/coach/threads')
    const loaded = await loadThreadState(getDb(), userId, id)
    return { threadId: id, revision: loaded!.revision, fingerprints: messages.map(m => messageFingerprint(m)) }
  }

  beforeAll(async () => {
    const { getDb, ensureSchema } = await import('@/lib/data/postgres/client')
    const { sql } = await import('drizzle-orm')
    await ensureSchema()
    for (const [id, tag] of [[ME, 'a'], [OTHER, 'b']]) {
      await getDb().execute(sql`INSERT INTO users (id, email, password_hash, timezone) VALUES (${id}, ${`turn-4408-${tag}@example.com`}, 'x', 'Australia/Brisbane') ON CONFLICT DO NOTHING`)
    }
    threadId = await save(ME, null, saved)
    held = await copyOf(ME, threadId, saved)
  })
  afterAll(async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    const { sql } = await import('drizzle-orm')
    await getDb().execute(sql`DELETE FROM users WHERE id IN (${ME}, ${OTHER})`)
  })
  beforeEach(() => { state.user = ME; state.calls = [] })

  const fullBody = (messages: M[]) => ({ messages })
  const deltaBody = (messages: M[], from: ServerCopy = held) => ({ turn: buildDelta(messages, from) })

  async function modelInput(body: unknown) {
    state.calls = []
    const res = await post(body)
    expect(res.status).toBe(200)
    expect(state.calls).toHaveLength(1)
    return state.calls[0]
  }

  it('hands the model the same messages as the full history, for a plain next question', async () => {
    const messages = [...saved, NEXT_QUESTION]
    const full = await modelInput(fullBody(messages))
    const delta = await modelInput(deltaBody(messages))
    expect(canonical(delta.messages)).toEqual(canonical(full.messages))
    expect(delta.system).toBe(full.system)
    // Byte for byte: what the model is sent, serialised. Postgres jsonb keeps no key order, so an
    // object inside a saved tool result may come back with its keys sorted; that is the one place the
    // two can differ, and the canonical comparison above is what proves nothing else does.
    console.info(`[4408] model input byte-identical to the full history: ${JSON.stringify(delta.messages) === JSON.stringify(full.messages)}`)
    // The new question is all that travels.
    expect(JSON.stringify(deltaBody(messages)).length).toBeLessThan(1500)
  })

  it('does so for a card answered since the save, one recorded stale, and a card a typed message resolved', async () => {
    const answered = saved.map((m, i) => i !== 29 ? m : {
      ...m, parts: m.parts.map(p => (p as { state?: string }).state === 'input-available'
        ? { ...p, state: 'output-available', output: { status: 'applied', summary: 'Pull A is lighter on Friday.' } } : p),
    })
    const stale = answered.map((m, i) => i !== 5 ? m : {
      ...m, parts: m.parts.map(p => (p as { type: string }).type === 'tool-proposeChange'
        ? { ...p, output: { status: 'stale', detail: 'The plan changed since this was proposed.' } } : p),
    })
    // The recorded conversation ends on an open card (turn 15 is not the last), so the typed question
    // overtakes it: the dangling-card close must see the same messages either way.
    for (const messages of [[...answered, NEXT_QUESTION], [...stale, NEXT_QUESTION], [...saved, NEXT_QUESTION]]) {
      const full = await modelInput(fullBody(messages))
      const delta = await modelInput(deltaBody(messages))
      expect(canonical(delta.messages)).toEqual(canonical(full.messages))
    }
    const body = deltaBody([...answered, NEXT_QUESTION])
    expect(body.turn.changed.map(c => c.index)).toEqual([29])
  })

  it('hands the model the same messages after a Retry that cut the last reply', async () => {
    const cut = saved.slice(0, 39)
    const full = await modelInput(fullBody(cut))
    const delta = await modelInput(deltaBody(cut))
    expect(canonical(delta.messages)).toEqual(canonical(full.messages))
    expect(deltaBody(cut).turn.length).toBe(39)
  })

  it('keeps the 60-message cap: a thread cut against 58 saved messages cannot grow past 60', async () => {
    const long = recordedConversation(29) // 58 messages
    const id = await save(ME, null, long)
    const from = await copyOf(ME, id, long)
    const three = [NEXT_QUESTION, { ...NEXT_QUESTION, id: 'x2' }, { ...NEXT_QUESTION, id: 'x3' }]
    const tooLong = await post(deltaBody([...long, ...three], from))
    expect(tooLong.status).toBe(400)
    expect(tooLong.headers.get('cache-control')).toBe('private, no-store')
    expect((await post(deltaBody([...long, three[0]], from))).status).toBe(200)
    expect((await post(fullBody([...long, ...three]))).status).toBe(400)
  })

  it('refuses another account\'s thread, and nothing of it reaches the model', async () => {
    state.user = OTHER
    const res = await post(deltaBody([...saved, NEXT_QUESTION]))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'coach_thread_mismatch' })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(state.calls).toHaveLength(0)
  })

  it('refuses a thread that is unknown, or a different count or revision, with the same answer', async () => {
    const next = [...saved, NEXT_QUESTION]
    const bodies = [
      deltaBody(next, { ...held, threadId: randomUUID() }),
      deltaBody(next, { ...held, fingerprints: held.fingerprints.slice(0, 38) }),
      deltaBody(next, { ...held, revision: '2020-01-01T00:00:00.000Z' }),
    ]
    for (const body of bodies) {
      const res = await post(body)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'coach_thread_mismatch' })
    }
    expect(state.calls).toHaveLength(0)
  })

  it('refuses a copy another save has moved on from (same count, new revision)', async () => {
    const id = await save(ME, null, saved)
    const from = await copyOf(ME, id, saved)
    await save(ME, id, saved.map((m, i) => (i === 3 ? { ...m, parts: [{ type: 'text', text: 'Edited elsewhere.' }] } : m)))
    expect((await post(deltaBody([...saved, NEXT_QUESTION], from))).status).toBe(409)
    expect(state.calls).toHaveLength(0)
  })

  it('still takes the full history exactly as before, and rejects a body that names both or a stray field', async () => {
    expect((await post(fullBody([...saved.slice(0, 2), NEXT_QUESTION]))).status).toBe(200)
    expect((await post({ ...fullBody([NEXT_QUESTION]), ...deltaBody([...saved, NEXT_QUESTION]) })).status).toBe(400)
    expect((await post({})).status).toBe(400)
    const bad = deltaBody([...saved, NEXT_QUESTION])
    expect((await post({ turn: { ...bad.turn, extra: 1 } })).status).toBe(400)
    expect((await post({ turn: { ...bad.turn, append: [] } })).status).toBe(400)
    expect((await post({ turn: { ...bad.turn, changed: [{ index: 99, message: { role: 'user', parts: [] } }] } })).status).toBe(400)
  })
  it('puts every message in one key order: each call\'s messages are a byte-identical prefix of the next call\'s', async () => {
    // 20 turns on a fresh thread. Turn 1 and turns 7 (after an Apply), 12 (a mismatch the phone then
    // resends in full) and 16 (a restart with no revision) go in full; the rest go as deltas.
    const { getDb } = await import('@/lib/data/postgres/client')
    const { saveThreadState, loadThreadState } = await import('@/lib/coach/threads')
    const all = recordedConversation(20)
    const FULL = new Set([1, 7, 16])
    let id: string | null = null
    let copy: ServerCopy | null = null
    let previous: string[] | null = null
    let calls = 0
    for (let turn = 1; turn <= 20; turn++) {
      const upto = turn === 20 ? [...all.slice(0, 39), NEXT_QUESTION] : all.slice(0, turn * 2 - 1)
      let body: unknown
      if (FULL.has(turn) || !copy) body = fullBody(upto)
      else if (turn === 12) {
        const refused = await post(deltaBody(upto, { ...copy, revision: '2020-01-01T00:00:00.000Z' }))
        expect(refused.status).toBe(409)
        body = fullBody(upto)
      } else body = deltaBody(upto, copy)
      const input = await modelInput(body)
      calls++
      const now = input.messages.map(m => JSON.stringify(m))
      if (previous) expect(now.slice(0, previous.length)).toEqual(previous)
      previous = now
      const saved = await saveThreadState(getDb(), ME, id, all.slice(0, turn * 2).map(plain))
      id = saved.id
      const state = (await loadThreadState(getDb(), ME, id))!
      copy = { threadId: id, revision: state.revision, fingerprints: all.slice(0, turn * 2).map(m => messageFingerprint(m)) }
    }
    console.info(`[4408] ${calls} model calls, each a byte-identical prefix of the next`)
    expect(calls).toBe(20)
  })

  it('sorts keys without changing the meaning, and the fingerprint, stored rows and mismatch check do not move', async () => {
    const { sortKeys } = await import('@/lib/coach/threads')
    const messages = [...saved, NEXT_QUESTION]
    const full = await modelInput(fullBody(messages))
    // Same input as `main` sends once keys are sorted: the model is handed the same content.
    const delta = await modelInput(deltaBody(messages))
    expect(canonical(full.messages)).toEqual(canonical(delta.messages))
    // And now byte for byte: jsonb's key order no longer reaches the model.
    expect(JSON.stringify(delta.messages)).toBe(JSON.stringify(full.messages))
    expect(sortKeys({ b: [{ z: 1, a: 2 }], a: null })).toEqual({ a: null, b: [{ a: 2, z: 1 }] })
    expect(Object.keys(sortKeys({ b: 1, a: 2 }))).toEqual(['a', 'b'])
    // The fingerprint is the phone's own key order and is untouched.
    expect(messageFingerprint({ role: 'user', parts: [{ z: 1, a: 2 }] })).toBe('{"role":"user","parts":[{"z":1,"a":2}]}')
  })
})
