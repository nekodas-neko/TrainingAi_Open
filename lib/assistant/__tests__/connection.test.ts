// #5019. `/api/mcp` itself, against a real Postgres: who gets in, what every refusal looks like,
// what a key may see, and that nothing a tool does can write. Skips cleanly without DATABASE_URL.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { z } from 'zod'
import { makeAccount, makeKey, raw, post, toolNames, call } from './helpers'

const probe = vi.hoisted(() => ({ run: undefined as undefined | ((ctx: import('../tool').ToolContext) => Promise<unknown>) }))
vi.mock('../tools', async importOriginal => {
  const real = await importOriginal<typeof import('../tools')>()
  const { defineTool } = await import('../tool')
  const probeTool = defineTool({
    name: 'probe', area: null, description: 'test only', input: z.object({ note: z.string().optional() }).strict(),
    async run(ctx) { await probe.run?.(ctx); return { data: {}, rows: 0 } },
  })
  return { ASSISTANT_TOOLS: [...real.ASSISTANT_TOOLS, probeTool] }
})

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-0000000501a3'
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })

describe.skipIf(!canRun)('the assistant connection (#5019)', () => {
  beforeAll(async () => { await makeAccount(USER) })
  beforeEach(async () => {
    probe.run = undefined
    const { _resetRateLimitL1 } = await import('@/lib/rate-limit')
    _resetRateLimitL1()
    await raw(`DELETE FROM assistant_keys WHERE user_id = $1`, [USER])
    await raw(`UPDATE users SET is_active = true WHERE id = $1`, [USER])
  })
  afterAll(async () => { if (canRun) await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('answers a live key and records that it was used', async () => {
    const { key, id } = await makeKey(USER)
    const res = await post(bearer(key), INIT)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect((await res.json()).result.serverInfo.name).toBe('trainingai')
    const { rows: [row] } = await raw(`SELECT last_used_at FROM assistant_keys WHERE id = $1`, [id])
    expect(row.last_used_at).not.toBeNull()
  })

  it('gives every key that does not work the same 401', async () => {
    const revoked = await makeKey(USER)
    await raw(`UPDATE assistant_keys SET revoked_at = now() WHERE id = $1`, [revoked.id])
    const expired = await makeKey(USER)
    await raw(`UPDATE assistant_keys SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1`, [expired.id])
    const off = await makeKey(USER)
    const { newAssistantKey } = await import('@/lib/auth/assistant-key-hash')

    const answers = async (headers: Record<string, string>) => {
      const res = await post(headers, INIT)
      return { status: res.status, body: await res.text(), headers: [...res.headers].sort() }
    }
    const first = await answers({})
    expect(first.status).toBe(401)
    for (const headers of [
      { Authorization: 'Bearer nonsense' }, { Authorization: off.key }, { Cookie: 'authjs.session-token=abc' },
      bearer(newAssistantKey()), bearer(revoked.key), bearer(expired.key),
    ]) expect(await answers(headers), JSON.stringify(headers)).toEqual(first)
    await raw(`UPDATE users SET is_active = false WHERE id = $1`, [USER])
    expect(await answers(bearer(off.key))).toEqual(first)
  })

  it('refuses a totals-only key like any bad key, before a tool is listed (#5287)', async () => {
    const { key, id } = await makeKey(USER, ['food_totals'])
    const { newAssistantKey } = await import('@/lib/auth/assistant-key-hash')
    const answers = async (k: string, method: string) => {
      const res = await post(bearer(k), { jsonrpc: '2.0', id: 1, method, params: {} })
      return { status: res.status, body: await res.text(), headers: [...res.headers].sort() }
    }
    for (const method of ['tools/list', 'initialize', 'tools/call']) {
      const refused = await answers(key, method)
      expect(refused.status).toBe(401)
      expect(refused).toEqual(await answers(newAssistantKey(), method))
    }
    const { rows: [row] } = await raw(`SELECT last_used_at FROM assistant_keys WHERE id = $1`, [id])
    expect(row.last_used_at).toBeNull()
  })

  it('has no CORS headers, no GET or DELETE, and takes one message at a time', async () => {
    const { key } = await makeKey(USER)
    const res = await post({ ...bearer(key), Origin: 'https://example.com' }, INIT)
    expect([...res.headers.keys()].filter(h => h.startsWith('access-control'))).toEqual([])
    const route = await import('@/app/api/mcp/route')
    expect(Object.keys(route)).toEqual(['POST'])
    expect((await post(bearer(key), [INIT, INIT])).status).toBe(400)
    expect((await post(bearer(key), 'x'.repeat(40_000))).status).toBe(413)
    expect((await post(bearer(key), '{')).status).toBe(400)
  })

  it('limits by address before the lookup and by key after it', async () => {
    const { key } = await makeKey(USER)
    const from = (ip: string) => ({ ...bearer(key), 'x-forwarded-for': ip })
    for (let i = 0; i < 60; i++) expect((await post(from(`10.0.0.${i}`), INIT)).status).toBe(200)
    expect((await post(from('10.0.1.1'), INIT)).status).toBe(429)
    for (let i = 0; i < 120; i++) await post({ 'x-forwarded-for': '10.9.9.9' }, INIT)
    expect((await post({ 'x-forwarded-for': '10.9.9.9' }, INIT)).status).toBe(429)
  })

  it('cannot write from inside a tool, by the repository or by SQL', async () => {
    const { key } = await makeKey(USER)
    const failures: unknown[] = []
    probe.run = async ctx => {
      const { getPool } = await import('@/lib/data/postgres/client')
      const attempts = [
        () => ctx.repo.updateUserGoals(ctx.userId, { stepsGoal: 12345 }),
        () => getPool().query(`UPDATE users SET steps_goal = 12345 WHERE id = $1`, [ctx.userId]),
        () => ctx.repo.endSignInsBefore(ctx.userId),
      ]
      for (const attempt of attempts) {
        await attempt().then(() => failures.push('wrote'), (e: { code?: string; cause?: { code?: string } }) => failures.push(e.cause?.code ?? e.code))
      }
    }
    expect((await call(key, 'probe')).isError).toBe(false)
    expect(failures).toEqual(['25006', '25006', '25006'])
    const { rows: [row] } = await raw(`SELECT steps_goal, sign_ins_valid_from FROM users WHERE id = $1`, [USER])
    expect(row).toEqual({ steps_goal: null, sign_ins_valid_from: null })
  })

  it('answers a failed tool without the error, and logs a call without its arguments', async () => {
    const { key, id } = await makeKey(USER)
    probe.run = async () => { throw new Error(`Failed query: select secret params: ${USER}`) }
    const lines: string[] = []
    const info = vi.spyOn(console, 'info').mockImplementation(m => { lines.push(String(m)) })
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call(key, 'probe', { note: 'do-not-log-me' })
    info.mockRestore(); err.mockRestore()
    expect(res.isError).toBe(true)
    expect(res.text).not.toContain('secret')
    const line = lines.find(l => l.startsWith('[assistant]'))!
    expect(line).toMatch(new RegExp(`tool=probe key=${id} rows=0 ms=\\d+ ok=false`))
    expect(lines.join('\n')).not.toContain('do-not-log-me')
  })

  it('answers a tool call with no initialize before it, as the plain HTTP example sends', async () => {
    const { key } = await makeKey(USER)
    const res = await post(bearer(key), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workouts', arguments: { limit: 5 } } })
    expect(res.status).toBe(200)
    expect((await res.json()).result.isError).toBeUndefined()
  })

  it('refuses an argument a tool does not take', async () => {
    const { key } = await makeKey(USER)
    const res = await call(key, 'profile', { userId: USER })
    expect(res.isError).toBe(true)
  })

  it('gives each area only its own part of the profile', async () => {
    const training = await makeKey(USER, ['training'])
    const body = await makeKey(USER, ['body'])
    const t = (await call(training.key, 'profile')).data
    const b = (await call(body.key, 'profile')).data
    expect(t).not.toHaveProperty('height_cm')
    expect(t).not.toHaveProperty('goal_calories_kcal')
    expect(b).toMatchObject({ sex: 'female', height_cm: 171, goal_weight_kg: null })
    expect(b.missing_reasons.goal_weight_kg).toBeTruthy()
    expect(b).not.toHaveProperty('training_goal')
    expect(JSON.stringify([t, b])).not.toMatch(/Zelda|example\.com|1990-03-04/)
    expect(await toolNames(training.key)).toContain('profile')
  })
})
