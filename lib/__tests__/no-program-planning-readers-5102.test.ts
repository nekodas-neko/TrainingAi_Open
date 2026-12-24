// #5102: one test for every place that keeps an empty workout out of a plan. Made-up numbers; the
// repository and database are stubs and no model is reachable.
import { describe, it, expect, vi } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { ExerciseLog } from '@trainingai/shared/types/log'
import {
  readPlanning1rmHistory, readPlanningLogs, readPlanningRecent1rm, readPlanningRecords,
} from '@trainingai/shared/workout/planning-reads'
import { buildWorkoutExercises, type BuildWorkoutExercisesCtx } from '@trainingai/shared/workout/session-data'
import { PostgresWorkoutRepository } from '@/lib/data/postgres/adapter'

const LIFT = 'Made Up Press'
const rendered = (q: SQL) => { const r = new PgDialect().sqlToQuery(q); return `${r.sql} ${r.params.join(' ')}` }

describe('the planning reads (#5102)', () => {
  it.each([
    ['records', (repo: never) => readPlanningRecords(repo, 'u', [LIFT]), 'listPersonalRecords'],
    ['logs', (repo: never) => readPlanningLogs(repo, 'u', [LIFT]), 'getLastExerciseLogsBatch'],
    ['recent estimates', (repo: never) => readPlanningRecent1rm(repo, 'u'), 'listRecent1rm'],
    ['estimate trend', (repo: never) => readPlanning1rmHistory(repo, 'u', [LIFT], 'UTC'), 'getExercise1rmHistory'],
  ] as const)('%s: asks for what a plan may use', async (_name, read, method) => {
    const spy = vi.fn(async (..._args: unknown[]) => new Map())
    await read({ [method]: spy } as never)
    expect(spy.mock.calls[0].at(-1)).toMatchObject({ forPlan: true })
  })

  // Every other caller of these four reads shows what was done. A new one, or a planning reader going
  // back to one, changes this list: a plan takes `planning-reads.ts`.
  it('are the only way a planner reads: the unfiltered reads have these callers', () => {
    const found: Record<string, number> = {}
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (name === 'node_modules' || name === '__tests__' || name === '__check_fixture__' || path === join('lib', 'data')) continue
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx?$/.test(name) && !name.includes('.test.') && name !== 'planning-reads.ts') {
          const calls = readFileSync(path, 'utf8')
            .match(/\.(listPersonalRecords|getLastExerciseLogsBatch|listRecent1rm|getExercise1rmHistory)\(/g)
          if (calls) found[path] = calls.length
        }
      }
    }
    for (const root of ['app', 'components', 'lib', join('packages', 'shared', 'src')]) walk(root)
    expect(found).toEqual({
      'app/api/ai-periodization/baseline/complete/route.ts': 1, // "use prior data": the person asked
      'app/api/strength-trend/route.ts': 1,
      'app/api/weights-summary/route.ts': 2,
      'app/api/workout-data/route.ts': 4, // as shown; planned from through planning-reads
      'lib/ai-chat/tools.ts': 3,
      'lib/workout/reconcile-personal-records.ts': 1,
    })
  })
})

describe('the session builder plans from the program’s log and record (#5102)', () => {
  const style = (pct: number) => [{ pct, reps: 8, restSec: 90, useFor1rm: true }]
  const log = (weightKg: number, styleName: string, target80: number) => new Map([[LIFT, {
    styleName, target80, loggedAt: new Date('2026-12-20T00:00:00Z'), sets: [{ weightKg, reps: 8 }],
  } as unknown as ExerciseLog]])
  const build = (bodyweight: boolean, over: Partial<BuildWorkoutExercisesCtx>) => buildWorkoutExercises(
    { id: 's', programId: 'p', name: 'Push', position: 0, exercises: [{ id: 'e', sessionId: 's', position: 0, exerciseName: LIFT, exerciseRole: 'primary', muscleGroups: [] }] } as never,
    {
      styleById: new Map(), styleByName: new Map([['Heavy', style(90)], ['Light', style(50)]]), styles: [],
      libByName: new Map([[LIFT.toLowerCase(), { name: LIFT, equipment: ['Barbell'], muscles: [], exerciseType: bodyweight ? 'bodyweight' : 'weighted' }]]),
      currentPhase: null, allPhases: [], isDeloadActive: false, isBaselinePhase: false, aiDrivesLoad: false,
      aiPrescription: null, aiPhaseLabel: '', isAiDynamic: false, aiDeload: false, droppedThisCycle: new Set(),
      loggedTodayInThisSession: new Set(), trainingGoal: 'strength', ...over,
    } as BuildWorkoutExercisesCtx)[0]

  // The newest log and the record are an empty workout's; the program's own are older and lighter.
  const both = { lastLogs: log(100, 'Light', 80), planLogs: log(50, 'Heavy', 40), prMap: new Map([[LIFT, 200]]), planPrMap: new Map([[LIFT, 40]]) }

  it('takes the style, the opening load, the target and the basis from the program', () => {
    const lift = build(false, both)
    expect({
      styleName: lift.styleName, pct: lift.progressionStyle?.[0].pct, opensOn: lift.latestWeight,
      target: lift.target80, basis: lift.estimated1rm,
    }).toEqual({ styleName: 'Heavy', pct: 90, opensOn: 50, target: 40, basis: 40 })
    // And what was done is still shown.
    expect([lift.lastSetWeights, lift.allTimePr1rm]).toEqual([[100], 200])
  })

  it('rescales a bodyweight style from the program’s record', () => {
    const planned = build(true, both).progressionStyle
    expect(planned).toEqual(build(true, { lastLogs: both.planLogs, prMap: both.planPrMap }).progressionStyle)
    expect(planned).not.toEqual(build(true, { lastLogs: both.planLogs, prMap: both.prMap }).progressionStyle)
  })
})

describe('the queries behind a plan (#5102)', () => {
  /** An adapter whose database records each query's condition. */
  function recording() {
    const asked: string[] = []
    const chain = (rows: unknown[]) => {
      const c: Record<string, unknown> = {
        from: () => c, groupBy: () => c,
        where: (w: SQL) => { asked.push(rendered(w)); return c },
        then: (done: (v: unknown) => unknown) => done(rows),
      }
      return c
    }
    const adapter = Object.create(PostgresWorkoutRepository.prototype)
    Object.defineProperty(adapter, 'db', { value: {
      select: () => chain([]),
      execute: async (q: SQL) => { asked.push(rendered(q)); return Object.assign([{ phases: [], names: [], groups: [] }], { rows: [] }) },
    } })
    return { adapter: adapter as PostgresWorkoutRepository, asked }
  }
  // The program's own row and its session names are read first; the count is the last query.
  const skips = (query: string) => /phase_type"? is distinct from/i.test(query) && query.includes('no_program')

  it('skip an empty workout for the basis a load is set from', async () => {
    const { adapter, asked } = recording()
    await adapter.getLastRealOneRmBatch('u', [LIFT])
    expect(skips(asked[0])).toBe(true)
  })

  it.each([
    ['one session’s count', (a: PostgresWorkoutRepository) => a.countSessionsSinceStart('u', 'p')],
    ['every session’s count', (a: PostgresWorkoutRepository) => a.countAllSessionsSinceStart('u', 'p')],
    ['the phase state', (a: PostgresWorkoutRepository) => a.getProgramPhaseState('u', 'p')],
  ])('leave an empty workout out of %s', async (_name, count) => {
    const { adapter, asked } = recording()
    await count(adapter)
    expect(skips(asked.at(-1)!)).toBe(true)
  })

  it('mark a newest log that came from an empty workout, so the plan’s own is read', async () => {
    const row = (id: string, phase_type: string | null) => ({ id, exercise_name: id, phase_type, muscle_groups: [], logged_at: new Date() })
    const adapter = Object.create(PostgresWorkoutRepository.prototype)
    Object.defineProperty(adapter, 'db', { value: {
      execute: async () => ({ rows: [row('a', 'no_program'), row('b', null)] }),
      select: () => ({ from: () => ({ where: () => ({ orderBy: async () => [] }) }) }),
    } })
    const logs = await adapter.getLastExerciseLogsBatch('u', ['a', 'b'])
    expect([logs.get('a')!.noProgram, logs.get('b')!.noProgram]).toEqual([true, undefined])
  })

  it('a swap on the web takes no weight from an empty workout', () => {
    expect(readFileSync('components/workout-screen.tsx', 'utf8')).toContain('d?.entries?.find(e => !e.noProgram)?.estimated1rm')
  })
})

describe('the session screen re-checks a stored AI plan on the program’s record (#5102)', () => {
  it('hands the re-check the planning records', async () => {
    const seen: Map<string, number>[] = []
    vi.doMock('@trainingai/shared/ai-periodization/reevaluate-for-today', () => ({
      reevaluateStoredPlanForToday: async (args: { prMap: Map<string, number> }) => { seen.push(args.prMap); return { kind: 'unchanged' } },
    }))
    vi.doMock('@trainingai/shared/ai-periodization/apply-prescription', async original => ({
      ...await original<object>(), prescriptionDrivesLoad: () => true,
    }))
    const program = { id: 'prog', phaseMode: 'ai_dynamic', schedule: null, sessions: [{ id: 'sess', programId: 'prog', name: 'Push', position: 0, exercises: [{ id: 'e', sessionId: 'sess', position: 0, exerciseName: LIFT, exerciseRole: 'primary', muscleGroups: [] }] }] }
    const state = { phase: 'accumulation', prescriptionStatus: 'accepted', baselineComplete: true, prescription: { phase: 'accumulation', phaseAction: 'stay', exercises: [] } }
    const answers: Record<string, (args: unknown[]) => unknown> = {
      getActiveProgram: () => program,
      getSessionPeriodization: () => state,
      reconcileSessionsInPhase: () => undefined,
      getProgramPhaseState: () => ({ phases: [], sessionCounts: new Map() }),
      getLastExerciseLogsBatch: () => new Map(),
      getLastRealOneRmBatch: () => new Map(),
      listPersonalRecords: ([, opts]) => new Map([[LIFT, (opts as { forPlan?: boolean } | undefined)?.forPlan ? 60 : 125]]),
      listExercisePreferences: () => new Map(),
      getLastCompletedWorkoutBySession: () => new Map(),
    }
    vi.doMock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005102', timezone: 'Australia/Brisbane' } }) }))
    vi.doMock('@/lib/observability', () => ({ reportServerError: () => {} }))
    vi.doMock('@/lib/data', () => ({
      getRepository: async () => new Proxy({}, {
        get: (_t, method: string) => method === 'then' ? undefined : async (...args: unknown[]) =>
          method in answers ? answers[method](args) : [],
      }),
    }))
    const { GET } = await import('@/app/api/workout-data/route')
    const res = await GET(new NextRequest('http://x/api/workout-data?session=sess&poll=1'))
    expect(res.status).toBe(200)
    expect(seen.map(m => m.get(LIFT))).toEqual([60])
  })
})
