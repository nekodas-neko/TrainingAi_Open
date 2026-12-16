// #4833. What I ate before my sessions: pure rollup of the foods logged 1 to 4 hours before a program session's last workouts.
import { describe, it, expect } from 'vitest'
import { preSessionFoods, type PreSessionLog } from '../pre-session-foods'

const food = (over: Partial<PreSessionLog> & Pick<PreSessionLog, 'workout' | 'minutesBefore'>): PreSessionLog => ({
  name: 'Test banana', brand: null, servingSizeG: 120, calories: 105, proteinG: 1.3, carbsG: 27, fatG: 0.4, quantity: 1, backfilled: false, ...over,
})

describe('preSessionFoods', () => {
  it('counts a food once per workout, most often first, with the median minutes and portion', () => {
    const got = preSessionFoods(5, [
      food({ workout: 0, minutesBefore: 80 }), food({ workout: 1, minutesBefore: 90 }), food({ workout: 2, minutesBefore: 100 }), food({ workout: 3, minutesBefore: 70 }),
      food({ workout: 0, minutesBefore: 120, name: 'Test yogurt', servingSizeG: 200, proteinG: 10, carbsG: 8, quantity: 2 }),
      food({ workout: 1, minutesBefore: 130, name: 'Test yogurt', servingSizeG: 200, proteinG: 10, carbsG: 8, quantity: 2 }),
    ])
    expect(got.foods.map((f) => [f.name, f.workouts])).toEqual([['Test banana', 4], ['Test yogurt', 2]])
    expect(got.foods[0]).toMatchObject({ minutesBefore: 85, proteinG: 1.3, carbsG: 27 })
    expect(got.foods[1]).toMatchObject({ minutesBefore: 125, proteinG: 20, carbsG: 16 })
    expect(got).toMatchObject({ workouts: 5, withFood: 4, nothing: 1, unknown: 0 })
  })

  it('merges two saved copies of one food, and keeps a different serving of it apart', () => {
    const got = preSessionFoods(2, [
      food({ workout: 0, minutesBefore: 90, name: ' Test Banana ' }),
      food({ workout: 1, minutesBefore: 90, name: 'test banana' }),
      food({ workout: 1, minutesBefore: 95, servingSizeG: 60 }),
    ])
    expect(got.foods.map((f) => f.workouts)).toEqual([2, 1])
  })

  it('adds the portions of one food eaten twice before one workout and takes the log nearest the start', () => {
    const got = preSessionFoods(1, [food({ workout: 0, minutesBefore: 200 }), food({ workout: 0, minutesBefore: 70, quantity: 2 })])
    expect(got.foods).toEqual([{ name: 'Test banana', brand: null, workouts: 1, minutesBefore: 70, proteinG: 3.9, carbsG: 81 }])
  })

  it('does not count a food 30 minutes before the start, or after it, or beyond 4 hours', () => {
    const got = preSessionFoods(3, [
      food({ workout: 0, minutesBefore: 30 }),
      food({ workout: 1, minutesBefore: -30 }),
      food({ workout: 2, minutesBefore: 241 }),
      food({ workout: 2, minutesBefore: 60 }),
      food({ workout: 1, minutesBefore: 240 }),
    ])
    expect(got.foods).toHaveLength(1)
    expect(got.foods[0].workouts).toBe(2)
    expect(got).toMatchObject({ withFood: 2, nothing: 1 })
  })

  it('leaves a backfilled meal out and counts it, and reads a workout with only that as unknown, not nothing', () => {
    const got = preSessionFoods(3, [
      food({ workout: 0, minutesBefore: 90, backfilled: true }),
      food({ workout: 1, minutesBefore: 90 }),
      food({ workout: 1, minutesBefore: 100, backfilled: true, name: 'Test oats' }),
    ])
    expect(got).toMatchObject({ workouts: 3, withFood: 1, nothing: 1, unknown: 1, backfilledLogs: 2 })
    expect(got.foods.map((f) => f.name)).toEqual(['Test banana'])
  })

  it('says nothing logged for every workout with no foods, and handles no workouts at all', () => {
    expect(preSessionFoods(5, [])).toEqual({ workouts: 5, withFood: 0, nothing: 5, unknown: 0, backfilledLogs: 0, foods: [] })
    expect(preSessionFoods(0, [])).toEqual({ workouts: 0, withFood: 0, nothing: 0, unknown: 0, backfilledLogs: 0, foods: [] })
  })

  it('shows at most ten foods, ties by name, and ignores a log for a workout the answer does not have', () => {
    const logs = Array.from({ length: 12 }, (_, i) => food({ workout: 0, minutesBefore: 90, name: `Test food ${String.fromCharCode(97 + i)}`, calories: 100 + i }))
    logs.push(food({ workout: 7, minutesBefore: 90, name: 'Test ghost' }))
    const got = preSessionFoods(1, logs)
    expect(got.foods).toHaveLength(10)
    expect(got.foods[0].name).toBe('Test food a')
    expect(got.foods.some((f) => f.name === 'Test ghost')).toBe(false)
  })
})
