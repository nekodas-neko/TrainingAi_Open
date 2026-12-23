// #5073. The clients send each answer back as history, so an answer longer than the history takes stopped
// the chat. The answer is held to that length, and a longer earlier message is cut, not refused. The model
// is a stub. Made-up programme.
import { describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({
  prompt: '',
  answer: { response: '', program: { name: 'Plan', sessions: [] as unknown[] } },
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-5073', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('ai', async orig => ({
  ...(await orig<Record<string, unknown>>()),
  generateObject: vi.fn(async (args: { prompt: string }) => {
    h.prompt = args.prompt
    return { object: h.answer }
  }),
}))
const names = (kind: string) => Array.from({ length: 20 }, (_, i) => `Cable Machine ${kind} Movement Number ${String.fromCharCode(65 + i)}`)
const OLD = names('Pulling')
const NEW = names('Pushing')
vi.mock('@/lib/data', () => {
  const repo = {
    listExerciseLibrary: async () => [...OLD, ...NEW].map((name, i) => ({ id: String(i), name, muscles: [{ muscle: 'quads', role: 'main' }], equipment: ['cable'] })),
    listProgressionStyles: async () => [{ id: 's', name: 'Standard' }],
    listInjuries: async () => [],
    insertAiCallLog: async () => {},
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

async function ask(response: string, chatHistory: Array<{ role: 'user' | 'assistant'; content: string }> = []) {
  h.answer = { response, program: { name: 'Plan', sessions: [{ name: 'Full', icon: '🏋️', exercises: NEW.map(name => ({ name, exerciseRole: 'accessory', progressionStyleName: 'Standard' })) }] } }
  const { POST } = await import('@/app/api/builder-chat/route')
  const res = await POST(new Request('http://localhost/api/builder-chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: 'rebuild the day',
      program: { name: 'Plan', sessions: [{ name: 'Full', icon: '🏋️', exercises: OLD.map(name => ({ name, exerciseRole: 'accessory', mainMuscles: ['quads'], secondaryMuscles: [] })) }] },
      chatHistory, equipment: ['cable'],
    }),
  }))
  return { status: res.status, ...await res.json() as { response: string } }
}

const sentences = (n: number) => Array.from({ length: n }, (_, i) => `Point ${i + 1} about the week is here.`).join(' ')

describe('the builder chat answer fits the history (#5073)', () => {
  it('lists a few names and counts the rest, and the next message is accepted', async () => {
    const first = await ask('r'.repeat(620) + '.')
    expect(first.response.length).toBeLessThanOrEqual(2000)
    expect(first.response).toContain(`Also added: ${NEW.slice(0, 5).join(', ')} and 15 more.`)
    expect(first.response).toContain(`Also removed: ${OLD.slice(0, 5).join(', ')} and 15 more.`)
    const next = await ask('Done.', [{ role: 'assistant', content: first.response }])
    expect(next.status).toBe(200)
  })

  it('cuts a long model answer at a sentence and keeps the added lines', async () => {
    const body = await ask(sentences(120))
    expect(body.response.length).toBeLessThanOrEqual(2000)
    const [said] = body.response.split('\n\n')
    expect(said).toMatch(/is here\.$/)
    expect(said.length).toBeGreaterThan(1200)
    expect(body.response).toContain('Also removed:')
  })

  it('cuts a long answer with no sentence end at a word', async () => {
    const body = await ask('word '.repeat(600))
    expect(body.response.length).toBeLessThanOrEqual(2000)
    expect(body.response.split('\n\n')[0]).toMatch(/word…$/)
  })

  it('takes a longer earlier message, cut to the same length', async () => {
    const body = await ask('Done.', [{ role: 'assistant', content: `${'a'.repeat(2000)}BEYOND` }])
    expect(body.status).toBe(200)
    expect(h.prompt).toContain('a'.repeat(100))
    expect(h.prompt).not.toContain('BEYOND')
  })

  it('never ends in half an emoji', async () => {
    for (const lead of ['', 'a']) {
      const body = await ask(`${lead}${'💪'.repeat(1500)}`, [{ role: 'user', content: `${lead}${'🏋'.repeat(1100)}` }])
      expect(body.response.length).toBeLessThanOrEqual(2000)
      expect(body.response.isWellFormed()).toBe(true)
      expect(h.prompt.isWellFormed()).toBe(true)
    }
  })

  it('cuts at a word when the last whole sentence is near the start', async () => {
    const body = await ask(`Here is the plan. ${'- a set of rows '.repeat(200)}`)
    expect(body.response.split('\n\n')[0].length).toBeGreaterThan(1000)
  })
})
