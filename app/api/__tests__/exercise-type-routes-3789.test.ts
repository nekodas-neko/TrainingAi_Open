// #3789 — exercise-history and strength-trend now read an exercise's type through the light
// catalogue reads (`getExerciseType`, `listExerciseNameTypes`). Their responses carry the same
// types they did when they read the full library: a bodyweight lift stays bodyweight, and a name
// the catalogue lacks falls back to 'weighted'.
import { describe, it, expect, vi } from 'vitest'

const TYPES: Record<string, 'weighted' | 'bodyweight'> = { 'Pull Up': 'bodyweight', 'Bench Press': 'weighted' }

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'user', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/data/postgres/client', () => ({ ensureSchema: async () => {} }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getExerciseHistoryRows: async () => [],
    // Case-insensitive, as the real query is (`LOWER(name) = LOWER($1)`).
    getExerciseType: async (n: string) =>
      Object.entries(TYPES).find(([k]) => k.toLowerCase() === n.toLowerCase())?.[1] ?? 'weighted',
    listExerciseNameTypes: async () => Object.entries(TYPES).map(([name, exerciseType]) => ({ name, exerciseType })),
    getActiveProgram: async () => ({
      sessions: [{ exercises: [{ exerciseName: 'Pull Up' }, { exerciseName: 'Bench Press' }, { exerciseName: 'Mystery Lift' }] }],
    }),
    getExercise1rmHistory: async () => ({
      'Pull Up': [{ date: '2026-11-01', rm: 10 }],
      'Bench Press': [{ date: '2026-11-02', rm: 100 }],
      'Mystery Lift': [{ date: '2026-11-03', rm: 50 }],
    }),
  }),
}))

import { NextRequest } from 'next/server'

describe('exercise type in routes that read only name and type (#3789)', () => {
  it('exercise-history returns the catalogue type, weighted when unknown', async () => {
    const { GET } = await import('../exercise-history/route')
    const get = async (name: string) =>
      (await (await GET(new NextRequest(`http://x/api/exercise-history?name=${encodeURIComponent(name)}`))).json()).exerciseType
    expect(await get('Pull Up')).toBe('bodyweight')
    expect(await get('Bench Press')).toBe('weighted')
    expect(await get('Mystery Lift')).toBe('weighted')
    // Exact match, as the full catalogue read did: a name differing only in case is unknown.
    expect(await get('pull up')).toBe('weighted')
  })

  it('strength-trend returns the catalogue type for each lift', async () => {
    const { GET } = await import('../strength-trend/route')
    const body = await (await GET()).json() as { exercises: { name: string; exerciseType: string }[] }
    const byName = Object.fromEntries(body.exercises.map(e => [e.name, e.exerciseType]))
    expect(byName).toEqual({ 'Pull Up': 'bodyweight', 'Bench Press': 'weighted', 'Mystery Lift': 'weighted' })
  })
})
