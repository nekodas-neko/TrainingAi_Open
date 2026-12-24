// #5102: what the next-session read and the assistant make of an empty workout. Made-up sessions; the
// database is a stub and no model is reachable.
import { describe, it, expect } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { PostgresWorkoutRepository } from '@/lib/data/postgres/adapter'

const sessions = [{ id: 'push', name: 'Push', position: 0, exercises: [] }, { id: 'pull', name: 'Pull', position: 1, exercises: [] }]
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
type Row = { startedAt: Date; sessionName: string; programSessionId: string | null; phaseType: string | null }
const empty = (n: number, name = 'Workout'): Row => ({ startedAt: daysAgo(n), sessionName: name, programSessionId: null, phaseType: 'no_program' })
const trained = (id: 'push' | 'pull', n: number): Row => ({ startedAt: daysAgo(n), sessionName: id, programSessionId: id, phaseType: null })

/** An adapter over `rows`. The stub honours the columns asked for, the empty-workout condition and the limit. */
function adapterOver(rows: Row[], phaseMode = 'manual') {
  const select = (columns: Record<string, unknown>) => {
    let condition = ''
    const chain = {
      from: () => chain,
      where: (w: SQL) => {
        const q = new PgDialect().sqlToQuery(w)
        if (q.params.includes('no_program')) condition = /is distinct from/i.test(q.sql) ? 'without' : 'only'
        return chain
      },
      orderBy: () => chain,
      limit: async (n: number) => [...rows]
        .filter(r => condition === '' || (r.phaseType === 'no_program') === (condition === 'only'))
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        .slice(0, n)
        .map(r => Object.fromEntries(Object.keys(columns).map(k => [k, r[k as keyof Row]]))),
    }
    return chain
  }
  const nothing = { value: async () => [] }
  const one = { value: async () => null }
  const adapter = Object.create(PostgresWorkoutRepository.prototype) as PostgresWorkoutRepository
  Object.defineProperties(adapter, {
    db: { value: { select } },
    getActiveProgram: { value: async () => ({ id: 'p', phaseMode, schedule: null, sessions }) },
    isRestDayChosen: { value: async () => false },
    getExerciseMuscleAssignments: { value: async () => ({}) },
    listExerciseMuscleMap: nothing,
    getOuraDaily: nothing, getWorkoutSessionsFrom: nothing, listSleepSessions: nothing, listBodyMetrics: nothing,
    getOuraDailyDerived: nothing, getOuraDailySummary: nothing, getMoodLog: one, getDayCheckin: one, getOuraCloudSwitchDay: one,
  })
  return adapter
}

describe('next session with empty workouts in the history (#5102)', () => {
  it.each(['manual', 'ai_dynamic'])('an empty workout named like a session is not that session (%s)', async mode => {
    const next = await adapterOver([empty(2, 'Push'), trained('pull', 4)], mode).getNextSession('u', 'UTC')
    expect(next.session?.id).toBe('push')
  })

  it('empty workouts take no places among the workouts a program session is looked for in', async () => {
    const rows = [...Array.from({ length: 30 }, (_, i) => empty(i + 2)), trained('push', 40), trained('pull', 45)]
    expect((await adapterOver(rows).getNextSession('u', 'UTC')).session?.id).toBe('pull')
  })

  it.each(['manual', 'ai_dynamic'])('an empty workout is no day towards a rest day (%s)', async mode => {
    const history = [trained('pull', 3), trained('push', 1)]
    const without = await adapterOver(history, mode).getNextSession('u', 'UTC')
    const withEmpty = await adapterOver([...history, empty(2)], mode).getNextSession('u', 'UTC')
    expect({ ...withEmpty, signals: undefined, program: undefined }).toEqual({ ...without, signals: undefined, program: undefined })
  })

  it('a program session trained earlier today is still "already trained" after an empty one', async () => {
    const rows = [{ ...empty(0), startedAt: new Date() }, { ...trained('pull', 0), startedAt: new Date(Date.now() - 1) }]
    expect((await adapterOver(rows).getNextSession('u', 'UTC')).reason).toBe('Already trained: Pull')
  })
})

describe('the assistant’s workout read (#5102)', () => {
  it('says there was no program, not the stored marker', async () => {
    const { workoutsTool } = await import('@/lib/assistant/tools/workouts')
    const workout = { id: 'w', startedAt: daysAgo(1), completedAt: daysAgo(1), sessionName: 'Workout', exercises: [], phaseType: 'no_program', isEarlyDeload: false }
    const repo = new Proxy({}, { get: (_t, m) => m === 'then' ? undefined : async () => m === 'getWorkoutSessionDetail' ? workout : [] })
    const out = JSON.stringify(await workoutsTool.run({ userId: 'u', tz: 'UTC', repo, areas: new Set(['body']) } as never, { id: 'w' } as never))
    expect(out).toContain('no program')
    expect(out).not.toContain('no_program')
  })
})
