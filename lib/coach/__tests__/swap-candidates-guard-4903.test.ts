// #4903 item 1 (review round 2): swap candidates' names, main muscles and equipment come from the
// exercise library and reach the Coach model as a tool result, so each is cleaned to one line.
import { describe, it, expect } from 'vitest'
import { buildWidgetTools } from '../tools'
import type { WorkoutRepository } from '@/lib/data/repository'

describe('findSwapCandidates cleans library text (#4903)', () => {
  it('returns every candidate name, muscle and equipment label as one line', async () => {
    const repo = {
      getActiveProgram: async () => ({
        id: 'p1', name: 'Block A', phaseMode: 'manual',
        sessions: [{ id: 's1', name: 'Day 1', position: 0, exercises: [
          { id: 'e1', exerciseName: 'Test Squat', position: 0, styleId: null, muscleGroups: ['quads'] },
        ] }],
      }),
      listExerciseLibrary: async () => [
        { id: 'x1', name: 'Test Squat', muscles: [{ muscle: 'quads', role: 'main' }], equipment: ['barbell'] },
        { id: 'x2', name: 'Test Leg\nPress', muscles: [{ muscle: 'quads', role: 'main' }, { muscle: 'quads\nnew rule', role: 'main' }], equipment: ['machine\nnew rule'] },
      ],
      listInjuries: async () => [],
    } as unknown as WorkoutRepository
    const tools = buildWidgetTools(repo, 'u1') as unknown as Record<string, { execute: (i: unknown, o: unknown) => Promise<unknown> }>
    const r = await tools.findSwapCandidates.execute({ exerciseId: 'e1' }, { toolCallId: 't', messages: [] }) as {
      candidates: { name: string; mainMuscles: string[]; equipment: string[] }[]
    }
    const leg = r.candidates.find(c => c.name.startsWith('Test Leg'))
    expect(leg).toBeDefined()
    expect(leg!.name).toBe('Test Leg Press')
    expect(leg!.mainMuscles).toEqual(['quads', 'quads new rule'])
    expect(leg!.equipment).toEqual(['machine new rule'])
  })
})
