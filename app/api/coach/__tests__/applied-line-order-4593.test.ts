// #4593 (round 1): the "Done"/"Undone" line the phone writes under an applied change card, sent back
// through the real POST /api/coach to a fake Gemini, must reach the model as call → response → text.
// Nothing is replaced but `auth`, the rate limit and the model's `fetch`. No model call is made.
// Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal =>
  (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL
const U = '00000000-0000-4000-8000-0000045931a1'
const CHANGE = '00000000-0000-4000-8000-0000045931c1'
const SUMMARY = 'Made-up Press: one plate lighter next time'

type Part = Record<string, unknown>
const tool = (output: unknown): Part => ({
  type: 'tool-proposeChange', toolCallId: 'card1', state: 'output-available',
  input: { kind: 'change_preview', title: 'Lighter next workout' }, output,
})
const applied = { status: 'applied', summary: SUMMARY, changeId: CHANGE }
const user = (t: string) => ({ id: 'u1', role: 'user', parts: [{ type: 'text', text: t }] })
const done = `Done — ${SUMMARY}.`

describe.skipIf(!canRun)('the local Done / Undone line reaches the model in a valid order (#4593)', () => {
  let pool: import('pg').Pool
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [U, `coach-line-order-${U}@example.com`])
    authUser.id = U
  })
  afterAll(async () => {
    await vi.waitFor(async () => { expect((await pool.query(`SELECT count(*)::int n FROM ai_call_log WHERE user_id = $1`, [U])).rows[0].n).toBeGreaterThan(0) }, { timeout: 5000 }).catch(() => {})
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(() => gemini.reset())

  /** What the fake received on turn 2, as [role, kinds of parts]. */
  async function sent(assistantParts: Part[]) {
    gemini.script(text('Noted.'))
    const { POST } = await import('@/app/api/coach/route')
    const res = await POST(new Request('http://localhost/api/coach', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [user('Too heavy'), { id: 'a1', role: 'assistant', parts: assistantParts }, user('And the bench?')] }),
    }))
    expect(res.status).toBe(200)
    await res.text()
    const contents = gemini.requests[0].body.contents as { role: string; parts: Part[] }[]
    return contents.map(c => `${c.role}[${c.parts.map(p => p.functionCall ? 'call' : p.functionResponse ? 'response' : 'text').join(',')}]`)
  }

  it('after Apply: model[call], user[response], model[text] — the order a real reply has', async () => {
    expect(await sent([{ type: 'step-start' }, tool(applied), { type: 'step-start' }, { type: 'text', text: done }]))
      .toEqual(['user[text]', 'model[call]', 'user[response]', 'model[text]', 'user[text]'])
  })

  it('after Undo: the two lines are one text step', async () => {
    const out = await sent([{ type: 'step-start' }, tool({ ...applied, undone: true }), { type: 'step-start' },
      { type: 'text', text: done }, { type: 'text', text: `Undone — ${SUMMARY}.` }])
    expect(out).toEqual(['user[text]', 'model[call]', 'user[response]', 'model[text,text]', 'user[text]'])
  })

  it('what an earlier build stored (no marker) is the shape the phone now repairs on load: the route would send text beside the call', async () => {
    // Pins WHY the marker matters: without it the text rides in the call's turn, ahead of its response.
    const out = await sent([{ type: 'step-start' }, tool(applied), { type: 'text', text: done }])
    expect(out[1]).toBe('model[call,text]')
  })
})
