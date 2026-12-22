// #4630 item 1 — a program stored before the trainer schema cleaned names may still hold a newline in
// one; the Coach's program-structure tool cleans names as it reads them.
import { describe, it, expect } from 'vitest'
import { buildWidgetTools } from '../tools'
import type { WorkoutRepository } from '@/lib/data/repository'

describe('getProgramStructure cleans stored names (#4630)', () => {
  it('returns every name as one line', async () => {
    const repo = {
      getActiveProgram: async () => ({
        id: 'p1', name: 'Block\nA', phaseMode: 'manual',
        sessions: [{ id: 's1', name: 'Day\n1', position: 0, exercises: [
          { id: 'e1', exerciseName: 'Squat\nnotes', position: 0, styleId: null, muscleGroups: ['quads\nx'] },
        ] }],
      }),
    } as unknown as WorkoutRepository
    const tools = buildWidgetTools(repo, 'u1') as unknown as Record<string, { execute: (i: unknown, o: unknown) => Promise<unknown> }>
    const r = await tools.getProgramStructure.execute({}, { toolCallId: 't', messages: [] }) as {
      program: { name: string; sessions: { name: string; exercises: { name: string; muscleGroups: string[] }[] }[] }
    }
    expect(r.program.name).toBe('Block A')
    expect(r.program.sessions[0].name).toBe('Day 1')
    expect(r.program.sessions[0].exercises[0].name).toBe('Squat notes')
    expect(r.program.sessions[0].exercises[0].muscleGroups).toEqual(['quads x'])
  })
})
