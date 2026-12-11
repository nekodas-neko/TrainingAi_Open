// #4466 — the person left while the exercise was being generated: nothing is reported as an error and
// nothing is saved. A request that stays answers as before. Mocks only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const reportServerError = vi.fn()
const listExerciseLibrary = vi.fn(async () => [] as unknown[])
let leave: AbortController
let leaves = false

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4466' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
vi.mock('ai', () => ({ generateObject: async () => ({ object: {} }) }))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async (meta: { abortSignal?: AbortSignal }) => {
    if (leaves && meta.abortSignal) { leave.abort(); throw new DOMException('aborted', 'AbortError') }
    return { object: { normalizedName: 'Cable Row', instructions: '…', muscles: [{ muscle: 'Back', role: 'main' }], equipment: ['cable'] } }
  },
}))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ listExerciseLibrary }) }))

import { POST } from '@/app/api/exercises/generate/route'

const generate = (signal: AbortSignal) =>
  POST(new Request('http://localhost/api/exercises/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'cable row' }), signal,
  }) as never)

beforeEach(() => { vi.clearAllMocks(); leave = new AbortController(); leaves = false })

describe('/api/exercises/generate when the person leaves (#4466)', () => {
  it('answers nobody, and reports no error', async () => {
    leaves = true
    const res = await generate(leave.signal)
    expect(res.status).toBe(499)
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('a request that stays gets its exercise', async () => {
    const res = await generate(new AbortController().signal)
    expect(res.status).toBe(200)
    expect((await res.json()).normalizedName).toBe('Cable Row')
  })
})
