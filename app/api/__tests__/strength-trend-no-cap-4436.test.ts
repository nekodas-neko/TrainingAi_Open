// #4436 item 9: the Strength Trend carousel lists every program exercise with history, not the
// first 12 in program order, and still reads the history in one query.
import { describe, it, expect, vi } from 'vitest'

const names = Array.from({ length: 14 }, (_, i) => `Lift ${i + 1}`)
const history = vi.fn(async (_user: string, wanted: string[]) =>
  Object.fromEntries(wanted.map((n) => [n, [{ date: '2026-11-01', rm: 50 }]])),
)

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'user', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/data/postgres/client', () => ({ ensureSchema: async () => {} }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listExerciseNameTypes: async () => [],
    getActiveProgram: async () => ({
      sessions: [
        { exercises: names.slice(0, 7).map((exerciseName) => ({ exerciseName })) },
        { exercises: names.slice(7).map((exerciseName) => ({ exerciseName })) },
      ],
    }),
    getExercise1rmHistory: history,
  }),
}))

describe('strength-trend with a long program (#4436)', () => {
  it('returns all 14 exercises with history, from one history query', async () => {
    const { GET } = await import('../strength-trend/route')
    const body = (await (await GET()).json()) as { exercises: { name: string }[] }
    expect(body.exercises).toHaveLength(14)
    expect(history).toHaveBeenCalledTimes(1)
    expect(history.mock.calls[0][1]).toHaveLength(14)
  })
})
