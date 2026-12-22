import { describe, it, expect } from 'vitest'
import { usualFoods, usualMeals } from '../usual-foods'

const food = (name: string, quantities: number[], over: Partial<{ servingSizeG: number; proteinG: number; brand: string | null; calories: number }> = {}) => ({
  name, brand: null, servingSizeG: 100, calories: 100, proteinG: 10, carbsG: 5, fatG: 2, quantities, ...over,
})

describe('usualFoods (#4821)', () => {
  it('takes the median logged quantity, scales grams and protein by it, and counts the logs', () => {
    const [yogurt] = usualFoods([food('Test yogurt', [1, 2, 2, 3, 2], { servingSizeG: 100, proteinG: 10 })])
    expect(yogurt).toMatchObject({ name: 'Test yogurt', usualQuantity: 2, usualGrams: 200, usualProteinG: 20, logs: 5 })
  })
  it('an even count takes the middle two’s mean, and nonsense quantities are left out', () => {
    const [a] = usualFoods([food('A', [1, 2, 0, -1, Number.NaN])])
    expect(a).toMatchObject({ usualQuantity: 1.5, logs: 2 })
    expect(usualFoods([food('B', [0, -2])])).toEqual([])
    expect(usualFoods([])).toEqual([])
  })
  it('look-alike copies of one food merge into one; a different serving stays its own food', () => {
    const rows = [food('Oats', [1, 1]), food(' oats ', [3]), food('Oats', [1], { servingSizeG: 40 })]
    const out = usualFoods(rows)
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ logs: 3, usualQuantity: 1 })
    expect(out[1]).toMatchObject({ logs: 1, servingSizeG: 40 })
  })
  it('lists the most-logged first, ties by name, and cuts to the limit', () => {
    const out = usualFoods([food('Zed', [1, 1]), food('Abe', [1, 1]), food('Many', [1, 1, 1])], 2)
    expect(out.map((f) => f.name)).toEqual(['Many', 'Abe'])
  })
})

describe('usualMeals (#4821)', () => {
  it('a saved meal is one line: the median protein of each time it was eaten', () => {
    expect(usualMeals([{ name: 'Test bowl', proteins: [38, 41, 44, 41] }, { name: 'Never', proteins: [] }])).toEqual([
      { name: 'Test bowl', usualProteinG: 41, logs: 4 },
    ])
  })
})
