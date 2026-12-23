// #5019: `profile` and `nutrition_totals` give one calorie goal, the one the app uses.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { getRepository } from '@/lib/data'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501ab'

describe.skipIf(!canRun)('the calorie goal', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    await raw(`UPDATE users SET calorie_goal = 1800 WHERE id = $1`, [USER])
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  const both = async () => [
    (await call(key, 'profile')).data.goal_calories_kcal,
    (await call(key, 'nutrition_totals')).data.current_targets?.calories_kcal,
  ]

  it('is the profile\'s where no target is set', async () => {
    expect(await both()).toEqual([1800, 1800])
  })

  it('is the nutrition target where one is set', async () => {
    await (await getRepository()).upsertNutritionTargets(USER, { calories: 2200 } as never)
    expect(await both()).toEqual([2200, 2200])
  })
})
