// #4450 / #4445. The nutrition day and the energy balance of one date share one balance read per step.
// When that read fails (rejects, or answers an empty copy of a failed part) both tools answer an error,
// never a too-low `eatenKcal`, and the failure is not remembered for the next step. Made-up numbers;
// the balance is a stub and no model or database is touched.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'

const balance = vi.hoisted(() => ({ compute: vi.fn() }))
vi.mock('@/lib/health/energy-balance-service', () => ({ computeEnergyBalance: balance.compute }))
const logged = vi.hoisted(() => ({ errorLog: vi.fn() }))
vi.mock('@trainingai/shared/logger', async (orig) => ({ ...(await orig<Record<string, unknown>>()), errorLog: logged.errorLog }))

import { buildChatTools } from '../tools'

const TODAY = '2026-12-09'
const whole = {
  balance: { intakeKcal: 1650, budgetKcal: 2200, remainingKcal: 550, expenditureKcal: 2400, restingBaseKcal: 1700, activeKcal: 700, netKcal: -750, targetNetKcal: -500, projectedWeeklyKg: -0.5, zoneLabel: 'on track' },
  macroTargets: null, target: { recommendedKcal: 2100 }, goal: null, maintenance: null, activeBreakdown: null, missingProfileFields: [],
}

const repo = {
  listFoodLogs: async () => [{ calories: 500, proteinG: 30, carbsG: 50, fatG: 10, mealTypeId: 'm1', foodItem: { name: 'Rice' } }],
  getNutritionTargets: async () => null,
} as unknown as WorkoutRepository

function tools() {
  const t = buildChatTools(repo, 'u1', 'Australia/Brisbane', TODAY) as unknown as Record<string, { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }>
  return (name: string, input: unknown = { date: null }) => t[name].execute(input, { toolCallId: 'x', messages: [] })
}
const both = (call: ReturnType<typeof tools>) => Promise.all([call('getNutritionDay'), call('getEnergyBalance')])

beforeEach(() => { balance.compute.mockReset(); logged.errorLog.mockReset() })

describe('a failed shared balance read', () => {
  it('answers an error from both food tools when the read rejects, and reads again in the next step', async () => {
    balance.compute.mockRejectedValueOnce(new Error('connection reset')).mockResolvedValue(whole)
    const call = tools()
    const [day, energy] = await both(call)
    expect(balance.compute).toHaveBeenCalledTimes(1) // one read, one fact, shared by the step
    expect(energy.error).toMatch(/Could not read the energy balance/)
    for (const r of [day, energy]) {
      expect(r.error).toBeTruthy()
      for (const figure of ['eatenKcal', 'remainingKcal', 'targets', 'budgetKcal']) expect(r).not.toHaveProperty(figure)
    }
    // The food log is its own read and it succeeded: "what did I eat today" still has an answer.
    expect(day.error).toMatch(/food log below is the logged food alone/)
    expect(day.loggedKcal).toBe(500)
    expect(day.items).toEqual([{ name: 'Rice', meal: 'm1', calories: 500, proteinG: 30 }])
    expect(energy).not.toHaveProperty('items')
    // One failed read shared by two tools is one line in the log, not two.
    expect(logged.errorLog).toHaveBeenCalledTimes(1)
    const [day2, energy2] = await both(call) // the next step
    expect(balance.compute).toHaveBeenCalledTimes(2)
    expect(day2.eatenKcal).toBe(1650)
    expect(energy2.available).toBe(true)
  })

  it('answers an error from both when a part of the balance was answered empty, and reads again in the next step', async () => {
    balance.compute
      .mockImplementationOnce(async (_r, _u, _tz, _d, onReadFailure: (r: string) => void) => { onReadFailure('meal estimates'); return { ...whole, balance: { ...whole.balance, intakeKcal: 500 } } })
      .mockResolvedValue(whole)
    const call = tools()
    const [day, energy] = await both(call)
    for (const r of [day, energy]) {
      expect(r.error).toBeTruthy()
      expect(r).not.toHaveProperty('eatenKcal')
    }
    const [day2] = await both(call)
    expect(balance.compute).toHaveBeenCalledTimes(2)
    expect(day2.eatenKcal).toBe(1650)
  })

  it('passes a collector to the balance on every read', async () => {
    balance.compute.mockResolvedValue(whole)
    await both(tools())
    expect(typeof balance.compute.mock.calls[0][4]).toBe('function')
  })
})
