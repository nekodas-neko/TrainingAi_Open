import { describe, it, expect } from 'vitest'
import { isRestrictedFood, withoutRestrictedFoods } from '../restricted-foods'

describe('isRestrictedFood (#4630)', () => {
  it('matches across plurals, case and extra words', () => {
    expect(isRestrictedFood('Peanut butter', ['Peanuts'])).toBe(true)
    expect(isRestrictedFood('Roasted Tomatoes', ['tomato'])).toBe(true)
    expect(isRestrictedFood('Mushrooms, sliced', ['mushroom'])).toBe(true)
    expect(isRestrictedFood('Mixed berry compote', ['berries'])).toBe(true)
  })
  it('leaves unrelated food, and ignores labels shorter than three characters', () => {
    expect(isRestrictedFood('Chicken breast', ['peanuts', 'olives'])).toBe(false)
    expect(isRestrictedFood('Chicken breast', ['ch'])).toBe(false)
    expect(isRestrictedFood('Chicken breast', [])).toBe(false)
  })
  it('withoutRestrictedFoods keeps order and the same objects', () => {
    const a = { name: 'Rice' }, b = { name: 'Peanut butter' }, c = { name: 'Oats' }
    const out = withoutRestrictedFoods([a, b, c], ['peanut'])
    expect(out).toEqual([a, c])
    expect(out[0]).toBe(a)
  })
})
