/**
 * LB-60: `replayCollection` shipped with no caller and nothing on the client could assemble a
 * `ReplayInput` — of the four things the fold needs, one was reachable, over a fixed window, for one
 * of the three ladders. This route is that assembly.
 *
 * What is worth pinning is the ASSEMBLY, not the fold — `packages/shared/src/collection/__tests__`
 * already covers the fold. So these assert what the route feeds it: all history rather than a
 * window, the schedule-derived allowance on the ladder that has a schedule, the user's own rest days
 * as `pausedDays`, and the faucet thresholds applied to the right field.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { COLLECTION_RULES_VERSION, STEPS_MAX_REST_GAP, CARDIO_ACTIVITY_TYPES } from '@trainingai/shared/collection/ladder'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const listTrainedDayKeys = vi.fn(async () => [] as string[])
const listRestDays = vi.fn(async () => [] as string[])
const getActiveProgram = vi.fn(async () => null as unknown)
// RV-63 — step days now come from `listStepTotals` (one read, not two). The step and sleep reads
// were `listBodyMetrics`/`listSleepSessions` read in full and projected to `.date`.
// The `> 0` predicate moved into SQL with them, so the two cases below that used to prove it at
// this layer now prove it in `lib/data/postgres/__tests__/rv63-collection-day-keys.test.ts`
// against a real Postgres. The guarantee moved with the code rather than being dropped.
const listSleepDayKeys = vi.fn(async () => [] as string[])
const listStepTotals = vi.fn(async () => [] as { date: string; steps: number }[])
const listFoodLogDayKeys = vi.fn(async () => [] as string[])
const listWeightDayKeys = vi.fn(async () => [] as string[])
const listCardioSessionCounts = vi.fn(async () => [] as { date: string; sessions: number }[])

// #4482: which ladders the fold was run over, to prove `?fields=v2` skips the three v1 replays.
const replayed: unknown[] = []
vi.mock('@trainingai/shared/collection/ladder', async (importActual) => {
  const actual = await importActual<typeof import('@trainingai/shared/collection/ladder')>()
  return {
    ...actual,
    replayCollection: (input: { ladder: unknown }) => {
      replayed.push(input.ladder)
      return actual.replayCollection(input as never)
    },
  }
})

// The route's own limit (30 a minute) is not what these pin, and the file now reads it more than 30 times.
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-1', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ listTrainedDayKeys, listRestDays, getActiveProgram, listSleepDayKeys, listStepTotals, listFoodLogDayKeys, listWeightDayKeys, listCardioSessionCounts }),
}))

import { GET } from '@/app/api/collection/route'

const body = async () => {
  const res = await GET(new Request('http://x/api/collection'))
  expect(res.status).toBe(200)
  // Replayed from history on every read, so it must never be served stale (ladder.ts's versioning
  // note) — and the cache half of that is the header, not just the version field.
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  return res.json() as Promise<{
    collections: Record<'workout' | 'steps' | 'sleep', { stock: number[]; decayEvents: number }>
    rulesVersion: number
    today: string
    v2: { collections: Record<'workout' | 'steps' | 'cardio' | 'health', { stock: number[]; bank?: number } | null> }
  }>
}

/** N consecutive days ending `endExclusiveOffset` days before `today`, ascending — so a fixture can
 *  sit clear of the trailing gap that would otherwise decay what the test just spawned. Walked with
 *  `shiftDateStr` rather than epoch arithmetic: the banned UTC-slice is right here by accident and
 *  wrong the moment it is copied somewhere with a local-time date, which is what the rule is for. */
const runTo = (endExclusiveOffset: number, n: number, today: string) => {
  const out: string[] = []
  for (let i = n + endExclusiveOffset; i > endExclusiveOffset; i--) out.push(shiftDateStr(today, -i))
  return out
}

beforeEach(() => {
  for (const m of [listTrainedDayKeys, listRestDays, getActiveProgram, listSleepDayKeys, listCardioSessionCounts]) m.mockClear()
  listTrainedDayKeys.mockResolvedValue([])
  listRestDays.mockResolvedValue([])
  getActiveProgram.mockResolvedValue(null)
  listStepTotals.mockResolvedValue([])
  listSleepDayKeys.mockResolvedValue([])
  listCardioSessionCounts.mockResolvedValue([])
})

describe('GET /api/collection assembles what the fold needs', () => {
  it('returns all three ladders and the rules version', async () => {
    const json = await body()
    expect(Object.keys(json.collections).sort()).toEqual(['sleep', 'steps', 'workout'])
    expect(json.rulesVersion).toBe(COLLECTION_RULES_VERSION)
  })

  it('reads the workout days over ALL history, not a window', async () => {
    // A windowed read replays a partial history into a wrong answer — the reason `/api/streak-data`
    // could not have been reused for this.
    await body()
    expect(listTrainedDayKeys).toHaveBeenCalledWith('u-1', 'Australia/Brisbane')
    expect(listTrainedDayKeys.mock.calls[0]).toHaveLength(2)
  })

  it('spawns one cat per trained day', async () => {
    const json0 = await body()
    const today = json0.today
    listTrainedDayKeys.mockResolvedValue(runTo(0, 3, today))

    const json = await body()
    // Three consecutive days, no gap: three bottom-tier, nothing merged, nothing lost.
    expect(json.collections.workout.stock[0]).toBe(3)
    expect(json.collections.workout.decayEvents).toBe(0)
  })

  it('passes the user\'s chosen rest days through as pausedDays', async () => {
    const json0 = await body()
    const today = json0.today
    // Two trained days a week apart. Unexcused that is six chargeable rest days and the collection
    // decays; with every day between them marked rest, none of them is chargeable.
    const days = [runTo(0, 1, today)[0], runTo(7, 1, today)[0]].sort()
    listTrainedDayKeys.mockResolvedValue(days)

    const withoutRest = await body()
    expect(withoutRest.collections.workout.decayEvents).toBeGreaterThan(0)

    listRestDays.mockResolvedValue(runTo(1, 6, today))
    const withRest = await body()
    expect(withRest.collections.workout.decayEvents).toBe(0)
  })

  it('excuses the confirmed early-deload week, so a prescribed deload costs no cats', async () => {
    // LA-76. The mechanic's own argument is that decaying compliance turns it against the user, and
    // a deload the app asked for is compliance. `confirm-early-deload` stamps a dated 7-day span on
    // the program, and that span is the ONLY dated record of a deload in the schema — a deload
    // PHASE is measured in cycles, so it has no interval to read.
    const json0 = await body()
    const today = json0.today
    const days = [runTo(0, 1, today)[0], runTo(7, 1, today)[0]].sort()
    listTrainedDayKeys.mockResolvedValue(days)

    expect((await body()).collections.workout.decayEvents).toBeGreaterThan(0)

    // The week starting six days back covers every day between those two sessions.
    getActiveProgram.mockResolvedValue({ earlyDeloadWeekStart: shiftDateStr(today, -6) })
    expect((await body()).collections.workout.decayEvents).toBe(0)
  })

  it('does not excuse a deload week that has already ended', async () => {
    // The span is seven days and then it stops. Without that bound a single confirmed deload would
    // excuse every gap after it forever, which is the failure mode of pausing on a scalar flag
    // rather than a dated window.
    const json0 = await body()
    const today = json0.today
    listTrainedDayKeys.mockResolvedValue([runTo(0, 1, today)[0], runTo(7, 1, today)[0]].sort())
    getActiveProgram.mockResolvedValue({ earlyDeloadWeekStart: shiftDateStr(today, -60) })

    expect((await body()).collections.workout.decayEvents).toBeGreaterThan(0)
  })

  /**
   * RV-63 — this used to seed metric rows and assert the route spawned a cat for a LOW day
   * (400 steps, 3.5 h), proving there is no threshold above "recorded". The predicate now lives in
   * SQL, so what this layer can still prove is that the route spawns one cat per day it is GIVEN
   * and invents no bar of its own. The threshold half is asserted against a real Postgres in
   * `rv63-collection-day-keys.test.ts`.
   *
   * Measured before any of this was wired: only 35 of the owner's 130 step-days reach 8,000
   * (avg 5,646), so a threshold would decay the steps ladder most weeks.
   */
  it('spawns one cat per day it is given, with no threshold of its own', async () => {
    const today = (await body()).today
    const [d1, d2] = runTo(0, 2, today)
    listStepTotals.mockResolvedValue([d1, d2].map(date => ({ date, steps: 1 })))
    listSleepDayKeys.mockResolvedValue([d1, d2])

    const json = await body()
    expect(json.collections.steps.stock[0]).toBe(2)
    expect(json.collections.sleep.stock[0]).toBe(2)
  })

  it('spawns nothing when the reads return no recorded days', async () => {
    listStepTotals.mockResolvedValue([])
    listSleepDayKeys.mockResolvedValue([])

    const json = await body()
    expect(json.collections.steps.stock[0]).toBe(0)
    expect(json.collections.sleep.stock[0]).toBe(0)
  })

  it('uses the rest-gap constants ladder.ts already exports, not a new copy of the number', async () => {
    // A third `2` in a third file is the One Formula, One Place defect this repo keeps fixing — and
    // it is what the first draft of this route shipped, because the engine's field comment says
    // "a constant for steps and sleep" and the constant was never grepped for.
    const json0 = await body()
    const today = json0.today
    // A gap one wider than the allowance decays exactly once.
    const days = [runTo(0, 1, today)[0], runTo(STEPS_MAX_REST_GAP + 2, 1, today)[0]].sort()
    listStepTotals.mockResolvedValue(days.map(date => ({ date, steps: 1 })))

    const json = await body()
    expect(json.collections.steps.decayEvents).toBe(1)
  })

  it('takes the workout allowance from the schedule, not the unscheduled constant', async () => {
    const json0 = await body()
    const today = json0.today
    // A weekly schedule training Mon/Wed/Fri allows a two-day gap; the unscheduled fallback is one.
    // Same two trained days three days apart: allowed under the schedule, a decay without it.
    const days = [runTo(0, 1, today)[0], runTo(3, 1, today)[0]].sort()
    listTrainedDayKeys.mockResolvedValue(days)

    const unscheduled = await body()

    getActiveProgram.mockResolvedValue({
      schedule: {
        type: 'weekly',
        days: [
          { dayOfWeek: 1, sessionId: 's1' }, { dayOfWeek: 3, sessionId: 's1' }, { dayOfWeek: 5, sessionId: 's1' },
        ],
      },
    })
    const scheduled = await body()

    expect(scheduled.collections.workout.decayEvents).toBeLessThan(unscheduled.collections.workout.decayEvents)
  })
})

/**
 * #2085 — the Rogue, at the owner's provisional 1 session = 1 T1, draining ⅕ of a session a day.
 * The fold is covered in `ps49-v2-bank.test.ts`; what this pins is the assembly: all history, the
 * engine's own list of cardio types, and a SESSION count rather than a day count.
 */
describe('GET /api/collection feeds the v2 Rogue', () => {
  it("reads cardio sessions over all history, with the engine's list of cardio types", async () => {
    const { today } = await body()
    expect(listCardioSessionCounts).toHaveBeenCalledWith('u-1', '2000-01-01', today, CARDIO_ACTIVITY_TYPES)
  })

  it('pays one T1 per session, so two runs in a day are two cats', async () => {
    const { today } = await body()
    listCardioSessionCounts.mockResolvedValue([{ date: today, sessions: 2 }])

    const json = await body()
    expect(json.v2.collections.cardio?.stock[0]).toBe(2)
  })

  it('returns an empty Rogue rather than null when nothing was logged', async () => {
    const json = await body()
    expect(json.v2.collections.cardio?.stock.every(n => n === 0)).toBe(true)
  })

  // Issue 2187 — the collection surface reads this block, so it must keep serving every row it draws.
  it('issue 2187: v2 carries a real six-tier state for each of the four rows the surface reads', async () => {
    const json = await body()
    expect(Object.keys(json.v2.collections).sort()).toEqual(['cardio', 'health', 'steps', 'workout'])
    for (const state of Object.values(json.v2.collections)) expect(state?.stock).toHaveLength(6)
  })
})


describe('GET /api/collection?fields=v2 (#4482)', () => {
  const read = (url: string) => GET(new Request(url))

  it('leaves out v1 collections, the scene titles and each cat\'s from list, and runs no v1 replay', async () => {
    const { V2_LADDERS, LADDERS } = await import('@trainingai/shared/collection/ladder')
    listTrainedDayKeys.mockResolvedValue(['2026-01-01', '2026-01-02', '2026-01-03'])
    replayed.length = 0
    const res = await read('http://x/api/collection?fields=v2')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const json = await res.json()
    expect(json).not.toHaveProperty('collections')
    expect(json).not.toHaveProperty('rulesVersion')
    expect(json.v2).not.toHaveProperty('titles')
    expect(Object.keys(json.v2.collections).sort()).toEqual(['cardio', 'health', 'steps', 'workout'])
    expect(json.v2.rulesVersion).toBeTypeOf('number')
    expect(typeof json.today).toBe('string')
    for (const state of Object.values(json.v2.collections) as { cats?: object[] }[])
      for (const cat of state.cats ?? []) expect(cat).not.toHaveProperty('from')
    const v1 = new Set<unknown>(Object.values(LADDERS))
    expect(replayed.filter((ladder) => v1.has(ladder))).toEqual([])
    expect(replayed).toContain(V2_LADDERS.workout)
  })

  it('carries the same v2 ladders as the full answer, less the from lists', async () => {
    listTrainedDayKeys.mockResolvedValue(['2026-01-01', '2026-01-02', '2026-01-03'])
    const full = await (await GET(new Request('http://x/api/collection'))).json()
    const lean = await (await read('http://x/api/collection?fields=v2')).json()
    const strip = (c: Record<string, { cats?: Record<string, unknown>[] }>) =>
      JSON.parse(JSON.stringify(c, (k, v) => (k === 'from' ? undefined : v)))
    expect(lean.v2.collections).toEqual(strip(full.v2.collections))
    expect(lean.today).toBe(full.today)
  })

  it('answers in full without the parameter, whatever other query the request carries', async () => {
    listTrainedDayKeys.mockResolvedValue(['2026-01-01'])
    const a = await (await read('http://x/api/collection')).text()
    const c = await (await read('http://x/api/collection?other=1')).text()
    expect(c).toBe(a)
    expect(JSON.parse(a)).toHaveProperty('collections')
    expect(JSON.parse(a).v2).toHaveProperty('titles')
  })

  it('refuses any other value or extra key', async () => {
    expect((await read('http://x/api/collection?fields=all')).status).toBe(400)
    expect((await read('http://x/api/collection?fields=v2&x=1')).status).toBe(400)
  })
})
