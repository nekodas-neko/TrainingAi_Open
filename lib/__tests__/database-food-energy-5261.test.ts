/**
 * #5261. A barcode or name-search food whose calories do not come from protein, carbs and fat was
 * saved with the macros' sum: a beer at about a third of its label, a food with no macros at 0 kcal.
 * Every figure and product here is made up.
 */
import { describe, it, expect } from 'vitest'
import {
  sanitiseFoodItemNutrition, sanitiseNutrition, sourceEveryServerKeeps, type RawNutrition,
} from '@trainingai/shared/nutrition/scan-totals'
import { scanOriginToSource, sourceAfterEdit, lookupHitSource } from '@trainingai/shared/nutrition/food-source'
import { offProductToNutrition } from '@trainingai/shared/nutrition/open-food-facts'

const food = (servingSizeG: number, calories: number, proteinG = 0, carbsG = 0, fatG = 0) =>
  ({ servingSizeG, calories, proteinG, carbsG, fatG })

const LABELS = {
  'no macros': food(100, 228),
  beer: food(375, 150, 1.5, 12),
  spirits: food(30, 65),
  'sugar-free sweets': food(30, 45, 0, 28),
}

describe.each(['barcode', 'text'])('a %s food keeps the stated energy (#5261)', source => {
  it.each(Object.entries(LABELS))('%s', (_name, label) => {
    const saved = sanitiseFoodItemNutrition(label, source)
    expect(saved).toMatchObject(label)
    expect(sanitiseFoodItemNutrition(saved, source)).toEqual(saved)
  })

  it('takes the macros sum for energy no food can hold (2,100 kcal per 100 g)', () => {
    expect(sanitiseFoodItemNutrition(food(100, 2100, 2, 3, 1), source).calories).toBe(29)
  })

  it('has nothing to take when there are no macros either, and saves 0 as before', () => {
    expect(sanitiseFoodItemNutrition(food(100, 2100), source).calories).toBe(0)
  })

  it('still fills a missing energy from the macros', () => {
    expect(sanitiseFoodItemNutrition(food(100, 0, 10, 10, 1), source).calories).toBe(89)
  })

  it('keeps pure fat whose serving was rounded down', () => {
    expect(sanitiseFoodItemNutrition(food(4.4, 40, 0, 0, 4.4), source).calories).toBe(40)
  })

  it('does not rewrite the database fat to fit its energy', () => {
    expect(sanitiseFoodItemNutrition(food(100, 100, 0, 0, 40), source)).toMatchObject({ calories: 100, fatG: 40 })
  })

  it('keeps the serving and macro caps', () => {
    expect(sanitiseFoodItemNutrition(food(30, 100, 50), source).proteinG).toBe(30)
  })

  it('leaves an ordinary food as before', () => {
    const ordinary = food(40, 180, 4, 27, 6)
    expect(sanitiseFoodItemNutrition(ordinary, source)).toEqual(sanitiseNutrition(ordinary))
  })
})

describe('what does not change', () => {
  it('a photo or a description is repaired as before', () => {
    for (const origin of ['photo', 'text'] as const) {
      expect(sanitiseFoodItemNutrition(LABELS.beer, scanOriginToSource(origin)).calories).toBe(54)
    }
  })

  it('a scan the person edited is kept as typed', () => {
    const scan = food(375, 150, 1.5, 12)
    const form = { ...scan, calories: 2100 }
    expect(sanitiseFoodItemNutrition(form, sourceAfterEdit('barcode', scan, form))).toMatchObject(form)
  })

  it('a label that states only kJ is found, converted to kcal (#5266)', () => {
    expect(offProductToNutrition({ product_name: 'Made-up bar', nutriments: { energy_100g: 954 } }))
      .toMatchObject({ servingSizeG: 100, calories: 228 })
  })

  it('a name hit with no macros keeps its energy on an old and a new server', () => {
    const hit = LABELS['no macros']
    expect(sanitiseFoodItemNutrition(hit, lookupHitSource(hit)).calories).toBe(228)
  })
})

// The server from before #5261 ran the model repair on every source that is not 'manual'.
const oldServer = (r: RawNutrition, source: string) =>
  source === 'manual' ? r : sanitiseNutrition(r)

describe('phones and servers of different ages end on the same figures (#5261)', () => {
  const same = (a: RawNutrition, b: RawNutrition) => {
    const { servingSizeG, calories, proteinG, carbsG, fatG } = b
    expect(a).toMatchObject({ servingSizeG, calories, proteinG, carbsG, fatG })
  }
  const labels = [...Object.values(LABELS), food(100, 100, 0, 0, 40), food(100, 2100, 2, 3, 1), food(100, 910, 0, 0, 100)]
  // 910 kcal in 100 g is over pure fat, but its own macros back it: every age of app keeps it.

  it('an old phone repairs first, and the new server leaves that alone', () => {
    for (const source of ['barcode', 'text']) {
      for (const label of labels) {
        const pushed = sanitiseNutrition(label)
        same(sanitiseFoodItemNutrition(pushed, source), pushed)
      }
    }
  })

  it('a new phone uploads under a source the old and new server both keep', () => {
    for (const source of ['barcode', 'text']) {
      for (const label of labels) {
        const pushed = sanitiseFoodItemNutrition(label, source)
        const sentAs = sourceEveryServerKeeps(pushed, source)
        same(oldServer(pushed, sentAs), pushed)
        same(sanitiseFoodItemNutrition(pushed, sentAs), pushed)
      }
    }
  })

  it('keeps the barcode source where the old server agrees', () => {
    expect(sourceEveryServerKeeps(sanitiseFoodItemNutrition(food(40, 180, 4, 27, 6), 'barcode'), 'barcode')).toBe('barcode')
    expect(sourceEveryServerKeeps(LABELS.beer, 'barcode')).toBe('manual')
    expect(sourceEveryServerKeeps(LABELS.beer, 'ai')).toBe('ai')
  })
})

describe('a second pass never changes a database food (#5261 review)', () => {
  it('at the line, where rounding takes the energy past pure fat', () => {
    const once = sanitiseFoodItemNutrition(food(58.1, 526.5, 0, 0, 27), 'barcode')
    expect(sanitiseFoodItemNutrition(once, 'barcode')).toEqual(once)
  })

  it('over a sweep of awkward figures', () => {
    for (let serving = 4.4; serving < 2100; serving *= 1.37) {
      for (const perGram of [8.99, 9.0, 9.04, 9.0775, 12, 21]) {
        for (const share of [0, 0.049, 0.333, 0.6, 1]) {
          const once = sanitiseFoodItemNutrition(
            food(serving, serving * perGram, serving * share * 0.13, serving * share * 0.21, serving * share), 'barcode')
          const twice = sanitiseFoodItemNutrition(once, 'barcode')
          expect(twice, `${serving} ${perGram} ${share}`).toMatchObject({
            calories: once.calories, proteinG: once.proteinG, carbsG: once.carbsG, fatG: once.fatG, servingSizeG: once.servingSizeG,
          })
        }
      }
    }
  })
})
