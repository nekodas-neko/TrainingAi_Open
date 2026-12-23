// #5065: the live run's report must be on screen when the run passes. vitest shows `console.info` only for
// a failing test, so the lines go to stdout. No model and no database: nothing here can make a request.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { runCases, runLiveSuite } from './live-suite'

afterEach(() => { vi.restoreAllMocks() })

const written = () => {
  const out: string[] = []
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string) => { out.push(String(chunk)); return true }) as never)
  return out
}

describe('the live run report', () => {
  it('goes to stdout from a run', async () => {
    const out = written()
    await runCases([], { fixtureDir: '/tmp/made-up', meter: { used: () => 0, statuses: () => [] }, readLog: async () => [], ctx: { post: async () => new Response() } })
    expect(out.join('')).toMatch(/\[live\] recording responses to \/tmp\/made-up .*\n$/)
  })

  it('goes to stdout when the gate is closed', async () => {
    const out = written()
    await runLiveSuite([], { env: {}, makeDeps: async () => { throw new Error('the gate is closed') } })
    expect(out.join('')).toMatch(/\[live\] skipped all 0 cases: /)
  })
})
