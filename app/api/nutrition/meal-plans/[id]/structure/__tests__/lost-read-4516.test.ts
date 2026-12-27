// #4516 — a retarget is not written from an energy balance that lost a read.
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini } from '@/lib/ai/__tests__/helpers/fake-gemini'

vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4516', timezone: 'Australia/Brisbane' } }) }))

const errorLog = vi.hoisted(() => vi.fn(() => ''))
vi.mock('@trainingai/shared/logger', () => ({ errorLog }))

const state = vi.hoisted(() => ({ failRead: null as string | null }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async (_r: unknown, _u: string, _t: string, _d: string, onReadFailure?: (read: string) => void) => {
    if (state.failRead) onReadFailure?.(state.failRead)
    const rest = state.failRead ? 1400 : 2000
    return { target: { recommendedKcal: rest }, balance: { restingBaseKcal: rest, activeKcal: 0, targetNetKcal: 0 } }
  },
}))

const replace = vi.fn(async (_id: string, _u: string, input: unknown) => ({ id: 'p', input }))
const repo = {
  getMealPlan: async () => ({
    id: 'p', mealsPerDay: 3, trainingTime: null, targetCalories: 1800, targetProteinG: 140, targetCarbsG: 180, targetFatG: 60,
    variants: [{ dayType: 'all', meals: [0, 1, 2].map(position => ({ position, name: `M${position}`, notes: null, savedMealId: null, mealTypeId: null, ingredients: [] })) }],
  }),
  getNutritionTargets: async () => ({ calories: 2000, proteinG: 150, carbsG: 200, fatG: 67 }),
  replaceMealPlanStructure: replace,
}
vi.mock('@/lib/data', () => ({ getRepository: async () => repo }))

import { PATCH } from '@/app/api/nutrition/meal-plans/[id]/structure/route'

const ID = '00000000-0000-4000-8000-000000004516'
const call = () => PATCH(new Request('http://localhost/x', {
  method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ retarget: true }),
}) as never, { params: Promise.resolve({ id: ID }) }) as Promise<Response>

beforeEach(() => { gemini.reset(); replace.mockClear(); errorLog.mockClear(); state.failRead = null })

it('refuses a retarget when the balance lost a read, then retargets to the full figure once healthy', async () => {
  state.failRead = 'activity'
  const refused = await call()
  expect(refused.status).toBe(503)
  expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
  const body = await refused.json()
  expect(Object.keys(body)).toEqual(['error'])
  expect(JSON.stringify(body)).not.toMatch(/activity|\d/)
  expect(gemini.requests).toHaveLength(0)
  expect(replace).not.toHaveBeenCalled()
  expect(errorLog).toHaveBeenCalledWith(expect.any(Error), expect.any(String), { reads: ['activity'] })

  state.failRead = null
  const ok = await call()
  expect(ok.status).toBe(200)
  expect(replace).toHaveBeenCalledWith(ID, 'u-4516', expect.objectContaining({ targetCalories: 2000 }))
})
