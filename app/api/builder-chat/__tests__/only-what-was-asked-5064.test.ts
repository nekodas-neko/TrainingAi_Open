// #5064: the builder chat changes only what was asked. The session floor is a rebuild rule, never above
// what a day holds, and an exercise that came or went unmentioned is named in the answer. The model is a
// stub. Made-up programme.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  system: '', prompt: '',
  answer: { response: '', program: { name: 'Plan', sessions: [] as unknown[] } },
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-5064', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('ai', async orig => ({
  ...(await orig<Record<string, unknown>>()),
  generateObject: vi.fn(async (args: { system: string; prompt: string }) => {
    h.system = args.system
    h.prompt = args.prompt
    return { object: h.answer }
  }),
}))
const LIBRARY = ['Barbell Back Squat', 'Leg Press', 'Barbell Row', 'Barbell Bench Press', 'Leg Curl']
vi.mock('@/lib/data', () => {
  const repo = {
    listExerciseLibrary: async () => LIBRARY.map((name, i) => ({ id: String(i), name, muscles: [{ muscle: 'quads', role: 'main' }], equipment: ['barbell'] })),
    listProgressionStyles: async () => [{ id: 's', name: 'Standard' }],
    listInjuries: async () => [],
    insertAiCallLog: async () => {},
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

const ex = (name: string) => ({ name, exerciseRole: 'accessory' as const, mainMuscles: ['quads'], secondaryMuscles: [] })
const day = (...names: string[]) => ({ name: 'Full', icon: '🏋️', exercises: names.map(ex) })
const model = (...names: string[]) => ({ name: 'Full', icon: '🏋️', exercises: names.map(name => ({ name, exerciseRole: 'accessory', progressionStyleName: 'Standard' })) })

async function ask(sent: string[], returned: string[], response: string) {
  h.answer = { response, program: { name: 'Plan', sessions: [model(...returned)] } }
  const { POST } = await import('@/app/api/builder-chat/route')
  const res = await POST(new Request('http://localhost/api/builder-chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: 'swap a squat for a leg press',
      program: { name: 'Plan', sessions: [day(...sent)] },
      chatHistory: [], equipment: ['barbell'], timePerSessionMinutes: 45,
    }),
  }))
  return await res.json() as { response: string; program: { sessions: Array<{ exercises: Array<{ name: string }> }> } }
}

beforeEach(() => { h.system = ''; h.prompt = '' })

describe('what the model is told (#5064)', () => {
  it('limits the session minimum to a rebuild and to what the day already holds', async () => {
    await ask(['Barbell Back Squat', 'Barbell Row'], ['Leg Press', 'Barbell Row'], 'Swapped the squat for a leg press.')
    expect(h.system).not.toMatch(/NEVER reduce any session below/)
    expect(h.system).toMatch(/applies ONLY when the user asks to rebuild, recalculate or add volume/)
    expect(h.system).toMatch(/do not reduce a session below this: Full 2\./)
    expect(h.system).toMatch(/CHANGE ONLY WHAT WAS ASKED/)
    expect(h.prompt).toMatch(/do not add exercises for it unless the user asked/)
  })
})

describe('what the answer says (#5064)', () => {
  const sent = ['Barbell Back Squat', 'Barbell Row']

  it('names the exercises added without being mentioned, and keeps them', async () => {
    const body = await ask(sent, ['Leg Press', 'Barbell Row', 'Barbell Bench Press', 'Leg Curl'], 'Swapped the barbell back squat for a leg press in this 4-exercise session.')
    expect(body.response).toContain('Also added: Barbell Bench Press, Leg Curl.')
    expect(body.response).not.toContain('Also removed')
    expect(body.program.sessions[0].exercises).toHaveLength(4)
  })

  it('names one removed without being mentioned', async () => {
    const body = await ask([...sent, 'Leg Curl'], ['Leg Press', 'Barbell Row'], 'Swapped the barbell back squat for a leg press.')
    expect(body.response).toContain('Also removed: Leg Curl.')
  })

  it('adds nothing when the answer already names each change, whatever the case or plural', async () => {
    const said = 'Swapped the Barbell Back Squat for a leg press and added leg curls.'
    expect((await ask(sent, ['Leg Press', 'Barbell Row', 'Leg Curl'], said)).response).toBe(said)
  })

  it('does not take a spelling or an order change for a swap', async () => {
    const body = await ask(['barbell rows', 'Barbell Back Squat'], ['Barbell Back Squat', 'Barbell Row'], 'Reordered the day.')
    expect(body.response).toBe('Reordered the day.')
  })

  it('counts a dropped name once, in the line that already reports it', async () => {
    const body = await ask([...sent, 'Made Up Lift'], [...sent, 'Made Up Lift'], 'No change.')
    expect(body.response).toBe('No change.\n\n(Removed 1 exercise not in the exercise library.)')
  })
})
