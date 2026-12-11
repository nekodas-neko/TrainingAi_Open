// #4547 finding 8. A failed read inside the calorie-day budgets used to answer an empty map with no
// word of it, so the calorie-goal trophies were judged on the typed target and the two routes that
// save on the strength of those verdicts could answer 403 for a trophy the person has. The lost read
// is now named, and the writers answer a retryable 503 and write nothing. Mocks only; made-up ids.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const repo: Record<string, ReturnType<typeof vi.fn>> = {}
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}) }))
vi.mock('@/lib/health/oura-budget-activities', () => ({
  budgetMovement: vi.fn(async () => ({ logs: [], oura: [] })),
}))

import { pastDayCalorieBudgets } from '@/lib/achievements'

const U = '00000000-0000-4000-8000-000000454701'
const DAYS = ['2026-12-01', '2026-12-02']

const healthy = () => {
  repo.getUserById = vi.fn(async () => ({ heightCm: 180, dateOfBirth: '1990-01-01', sex: 'male', fitnessGoal: 'maintain' }))
  repo.getUserGoals = vi.fn(async () => null)
  repo.listBudgetBodyMetrics = vi.fn(async () => [])
  repo.getBodyFatCalibration = vi.fn(async () => null)
  repo.listMeasuredRmr = vi.fn(async () => [])
  repo.getBudgetWorkoutsFrom = vi.fn(async () => [])
  repo.listActivityLogs = vi.fn(async () => [])
  repo.getAvgBpmBySession = vi.fn(async () => new Map())
}

describe('pastDayCalorieBudgets names a lost read', () => {
  beforeEach(healthy)

  it('reports nothing when every read answers, even with no weigh-ins or no days', async () => {
    const lost: string[] = []
    await pastDayCalorieBudgets(U, 'Australia/Brisbane', DAYS, r => lost.push(r))
    await pastDayCalorieBudgets(U, 'Australia/Brisbane', [], r => lost.push(r))
    expect(lost).toEqual([])
  })

  it.each([
    ['getUserById', 'calorie budgets'],
    ['getUserGoals', 'calorie budgets'],
    ['listBudgetBodyMetrics', 'calorie budgets'],
    ['getBudgetWorkoutsFrom', 'calorie budgets'],
    ['listActivityLogs', 'calorie budgets'],
    ['getBodyFatCalibration', 'body-fat calibration'],
    ['listMeasuredRmr', 'measured RMR'],
  ])('%s failing once is reported as %s', async (name, expected) => {
    repo[name] = vi.fn(async () => { throw new Error('boom') })
    const lost: string[] = []
    await pastDayCalorieBudgets(U, 'Australia/Brisbane', DAYS, r => lost.push(r))
    expect(lost).toEqual([expected])
  })

  it('reports a lost heart-rate read', async () => {
    repo.getBudgetWorkoutsFrom = vi.fn(async () => [{ id: 's1', completedAt: new Date() }])
    repo.getAvgBpmBySession = vi.fn(async () => { throw new Error('boom') })
    const lost: string[] = []
    await pastDayCalorieBudgets(U, 'Australia/Brisbane', DAYS, r => lost.push(r))
    expect(lost).toEqual(['workout heart rates'])
  })
})

describe('writer routes refuse on a partial verdict', () => {
  const computeAchievements = vi.fn()
  const updateEquippedTitle = vi.fn(async () => undefined)
  const updateTrophyPins = vi.fn(async () => true)
  const getTrophyPins = vi.fn(async (): Promise<string[] | null> => null)

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.doMock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: 'Australia/Brisbane' } }) }))
    vi.doMock('@/lib/achievements', () => ({ computeAchievements }))
    vi.doMock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
    vi.doMock('@/lib/data', () => {
      const r = async () => ({ updateEquippedTitle, updateTrophyPins, getTrophyPins })
      return { getRepository: r, getRepositoryAsync: r }
    })
  })

  const partial = { achievements: [], degraded: ['calorie budgets'] }
  // What the real function answers on a lost budget read: the lifting verdicts stand, the two
  // calorie ones are in doubt (and here read as locked, the wrong way round for this person).
  const doubtful = {
    achievements: [{ id: 'first_session', unlocked: true }, { id: 'sessions_10', unlocked: true }, { id: 'calorie_goal_30', unlocked: false }],
    degraded: ['calorie budgets'], unsure: ['calorie_goal_30', 'calorie_goal_7'],
  }
  const put = async (pins: string[]) => (await import('@/app/api/user/trophy-pins/route')).PUT(new Request('http://x/api/user/trophy-pins', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pins }),
  }) as never)
  const patch = async (titleId: string) => (await import('@/app/api/user/equipped-title/route')).PATCH(new Request('http://x/api/user/equipped-title', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titleId }),
  }) as never)

  it('a title whose trophy the lost read cannot touch is still equipped; one it can is refused', async () => {
    const { TITLES } = await import('@trainingai/shared/types/friends')
    const free = 'century_club'
    const requirement = TITLES[free].unlockedBy
    expect(doubtful.unsure).not.toContain(requirement)
    computeAchievements.mockResolvedValue({ ...doubtful, achievements: [{ id: requirement, unlocked: true }] })
    expect((await patch(free)).status).toBe(200)
    expect(updateEquippedTitle).toHaveBeenCalledWith(U, free)

    updateEquippedTitle.mockClear()
    const res = await patch('macro_master')
    expect(TITLES.macro_master.unlockedBy).toBe('calorie_goal_30')
    expect(res.status).toBe(503)
    expect(updateEquippedTitle).not.toHaveBeenCalled()
  })

  it('a new pin the lost read cannot touch is saved; a new calorie pin is refused', async () => {
    computeAchievements.mockResolvedValue(doubtful)
    expect((await put(['first_session'])).status).toBe(200)
    expect(updateTrophyPins).toHaveBeenCalledWith(U, ['first_session'])

    updateTrophyPins.mockClear()
    const res = await put(['first_session', 'calorie_goal_30'])
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(updateTrophyPins).not.toHaveBeenCalled()
  })

  it('taking a pin off works while a calorie pin already saved stays, though its verdict is in doubt', async () => {
    computeAchievements.mockResolvedValue(doubtful)
    getTrophyPins.mockResolvedValue(['calorie_goal_30', 'first_session', 'sessions_10'])
    const res = await put(['calorie_goal_30', 'first_session'])
    expect(res.status).toBe(200)
    expect(updateTrophyPins).toHaveBeenCalledWith(U, ['calorie_goal_30', 'first_session'])
  })

  it('one new calorie pin beside a saved one is still refused', async () => {
    computeAchievements.mockResolvedValue(doubtful)
    getTrophyPins.mockResolvedValue(['calorie_goal_30', 'first_session'])
    const res = await put(['calorie_goal_30', 'calorie_goal_7'])
    expect(res.status).toBe(503)
    expect(updateTrophyPins).not.toHaveBeenCalled()
  })

  it('a saved calorie pin does not carry a locked trophy in with it', async () => {
    computeAchievements.mockResolvedValue({ ...doubtful, achievements: [...doubtful.achievements, { id: 'sessions_250', unlocked: false }] })
    getTrophyPins.mockResolvedValue(['calorie_goal_30'])
    const res = await put(['calorie_goal_30', 'sessions_250'])
    expect(res.status).toBe(403)
    expect(updateTrophyPins).not.toHaveBeenCalled()
  })

  it('a locked trophy is still a 403 while a read is lost, in doubt or not', async () => {
    computeAchievements.mockResolvedValue({ ...doubtful, achievements: [{ id: 'first_session', unlocked: false }] })
    expect((await put(['first_session'])).status).toBe(403)
    expect(updateTrophyPins).not.toHaveBeenCalled()
  })

  it('equipped-title answers 503 with Retry-After and writes nothing', async () => {
    computeAchievements.mockResolvedValue(partial)
    const { TITLES } = await import('@trainingai/shared/types/friends')
    const { PATCH } = await import('@/app/api/user/equipped-title/route')
    const res = await PATCH(new Request('http://x/api/user/equipped-title', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ titleId: Object.keys(TITLES)[0] }),
    }) as never)
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(updateEquippedTitle).not.toHaveBeenCalled()
  })

  it('trophy-pins answers 503 with Retry-After and writes nothing', async () => {
    computeAchievements.mockResolvedValue(partial)
    const { PUT } = await import('@/app/api/user/trophy-pins/route')
    const res = await PUT(new Request('http://x/api/user/trophy-pins', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pins: ['a'] }),
    }) as never)
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(updateTrophyPins).not.toHaveBeenCalled()
  })

  it('trophy-pins still saves on a healthy verdict', async () => {
    computeAchievements.mockResolvedValue({ achievements: [{ id: 'a', unlocked: true }] })
    const { PUT } = await import('@/app/api/user/trophy-pins/route')
    const res = await PUT(new Request('http://x/api/user/trophy-pins', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pins: ['a'] }),
    }) as never)
    expect(res.status).toBe(200)
    expect(updateTrophyPins).toHaveBeenCalled()
  })
})
