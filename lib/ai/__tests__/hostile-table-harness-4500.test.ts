// #4500 — the hostile table has to be able to go red. A stub route that makes the mistake the review
// found (a write in the catch that answers a failed call) must fail the table; the same stub without
// the write must pass it. Without this, "nothing was saved" could be vacuous on every route.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateObject } from 'ai'
import { z } from 'zod'
import { gemini } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileRow, type HostileRoute } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'
import { loggedGenerateObject } from '@/lib/ai/instrument'
import { reportAiFailure } from '@/lib/ai/retry'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const recorded = recordingRepository(() => ({
  listThings: async () => [],
  saveThing: async () => {},
  insertAiCallLog: (row: unknown) => insertAiCallLog(row),
}), ['listThings'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

/** A route stub: reads, asks the model, and on failure answers JSON, optionally writing first. */
const stubRoute = (writeOnFailure: string | null): HostileRoute => ({
  section: 'exercises-generate',
  kind: 'object',
  call: async () => {
    try {
      await recorded.repo.listThings()
      const out = await loggedGenerateObject({ section: 'exercises-generate', userId: 'u' }, (signal, settings) =>
        generateObject({ ...settings, abortSignal: signal, schema: z.object({ title: z.string() }), prompt: 'x' }))
      return Response.json(out.object)
    } catch (err) {
      reportAiFailure(err, { userId: 'u', url: '/stub' })
      if (writeOnFailure) await (recorded.repo as unknown as Record<string, () => Promise<void>>)[writeOnFailure]()
      return Response.json({ error: 'failed' }, { status: 500 })
    }
  },
  saved: () => recorded.writes(),
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: { script: [], check: () => {} },
})

describe('the hostile table can fail', () => {
  it('passes a route that answers a failure and writes nothing', async () => {
    await runHostileRow(stubRoute(null), 'server-error')
  })

  it('fails a route that writes in the catch that answers a failed call', async () => {
    await expect(runHostileRow(stubRoute('saveThing'), 'server-error')).rejects.toThrow(/saveThing/)
  })

  it('fails a route that makes a write the test never heard of (a method with no stub)', async () => {
    await expect(runHostileRow(stubRoute('insertSomethingNew'), 'server-error')).rejects.toThrow(/insertSomethingNew/)
    expect(recorded.writes()).toEqual(['insertSomethingNew'])
  })
})

describe('one failure, one report', () => {
  it('fails a route that reports a retried failure a second time', async () => {
    const twice: HostileRoute = { ...stubRoute(null), call: async () => {
      const res = await stubRoute(null).call()
      reportServerError(new Error('a second report'), { userId: 'u', url: '/stub' })
      return res
    } }
    await expect(runHostileRow(twice, 'server-error')).rejects.toThrow(/2/)
  })
})
