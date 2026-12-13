import { describe, it, expect } from 'vitest'
import { isRestrictedFood, withoutRestrictedFoods, foodRestrictions, foodMatchesTerms } from '../restricted-foods'
import { stapleRestricted, TOP_UP_STAPLES } from '../food-reference/staples'

// The seeded allergy catalogue (migration 178): label, synonyms, two foods each that must be dropped.
const ALLERGENS: { label: string; synonyms: string[]; foods: [string, string] }[] = [
  { label: 'Tree nuts', synonyms: ['almond', 'cashew', 'walnut', 'pecan', 'pistachio'], foods: ['Almonds, raw', 'Cashew butter'] },
  { label: 'Dairy', synonyms: ['milk', 'lactose', 'cheese', 'yoghurt', 'yogurt'], foods: ['Whole milk', 'Cheddar cheese'] },
  { label: 'Fish', synonyms: ['salmon', 'tuna', 'cod', 'seafood'], foods: ['Atlantic salmon', 'Tuna, canned'] },
  { label: 'Shellfish', synonyms: ['prawn', 'shrimp', 'crab', 'lobster', 'seafood'], foods: ['King prawns', 'Crab meat'] },
  { label: 'Wheat / gluten', synonyms: ['gluten', 'bread', 'pasta', 'coeliac', 'celiac'], foods: ['Wholemeal bread', 'Penne pasta'] },
  { label: 'Sesame', synonyms: ['tahini', 'hummus'], foods: ['Tahini', 'Hummus'] },
]

describe('allergy: label plus the catalogue synonyms (#4630)', () => {
  for (const a of ALLERGENS) {
    it(`${a.label} drops its synonym foods and keeps unrelated food`, () => {
      const r = foodRestrictions([{ severity: 'allergy', label: a.label, synonyms: a.synonyms }])
      for (const f of a.foods) expect(isRestrictedFood(f, r), f).toBe(true)
      expect(isRestrictedFood('Chicken breast', r)).toBe(false)
      expect(isRestrictedFood('Brown rice', r)).toBe(false)
    })
  }
  it('without the synonyms the label alone drops nothing (why they are selected)', () => {
    expect(isRestrictedFood('Almonds, raw', foodRestrictions([{ severity: 'allergy', label: 'Tree nuts' }]))).toBe(false)
  })
  it('forward only: a peanut allergy keeps butter and drops peanut butter and oil', () => {
    const r = foodRestrictions([{ severity: 'allergy', label: 'Peanuts' }])
    expect(isRestrictedFood('Butter', r)).toBe(false)
    expect(isRestrictedFood('Peanut butter', r)).toBe(true)
    expect(isRestrictedFood('Peanut oil', r)).toBe(true)
  })
  it('an egg allergy over-drops eggplant (the safe direction)', () => {
    expect(isRestrictedFood('Eggplant', foodRestrictions([{ severity: 'allergy', label: 'Eggs' }]))).toBe(true)
  })
})

describe('avoid and excluded: whole words, forward only (#4630)', () => {
  it('strips a leading "no " and still drops the food', () => {
    const r = foodRestrictions([], ['No mushrooms'])
    expect(isRestrictedFood('Mushroom soup', r)).toBe(true)
    expect(isRestrictedFood('Mushrooms, sliced', r)).toBe(true)
  })
  it('"oat" no longer drops goat cheese', () => {
    const r = foodRestrictions([{ severity: 'avoid', label: 'Oat' }])
    expect(isRestrictedFood('Goat cheese', r)).toBe(false)
    expect(isRestrictedFood('Rolled oats', r)).toBe(true)
  })
  it('does not match in reverse', () => {
    expect(isRestrictedFood('Butter', foodRestrictions([], ['peanut butter']))).toBe(false)
  })
  it('avoid labels do not use synonyms', () => {
    const r = foodRestrictions([{ severity: 'avoid', label: 'Dairy', synonyms: ['milk'] }])
    expect(isRestrictedFood('Whole milk', r)).toBe(false)
  })
})

describe('short names and order', () => {
  it('a food name under 3 characters never matches', () => {
    expect(isRestrictedFood('Ox', foodRestrictions([{ severity: 'allergy', label: 'Ox' }], ['ox']))).toBe(false)
    expect(foodMatchesTerms('', ['nut'], 'substring')).toBe(false)
  })
  it('withoutRestrictedFoods keeps order and the same objects', () => {
    const a = { name: 'Rice' }, b = { name: 'Peanut butter' }, c = { name: 'Oats' }
    const out = withoutRestrictedFoods([a, b, c], foodRestrictions([{ severity: 'allergy', label: 'Peanuts' }]))
    expect(out).toEqual([a, c])
    expect(out[0]).toBe(a)
  })
})

describe('stapleRestricted uses the same matcher (#4630)', () => {
  it('rules every staple out by its own name, and by a catalogue label', () => {
    for (const s of TOP_UP_STAPLES) expect(stapleRestricted(s, [s.name]), s.name).toBe(true)
    const almonds = TOP_UP_STAPLES.find(s => s.name === 'almonds')!
    expect(stapleRestricted(almonds, ['Tree nuts'])).toBe(true)
    expect(stapleRestricted(almonds, ['Shellfish'])).toBe(false)
  })
})
