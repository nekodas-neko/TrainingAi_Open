import { describe, expect, it } from 'vitest'
import { roundTo } from '../../stats'
import { amountToShow } from '../quantity-bounds'

// #5344. The grams box read 14.000000000000002 after 14 was typed against a 50 g serving.
describe('amountToShow', () => {
  it('shows the grams that were typed', () => {
    expect((14 / 50) * 50).not.toBe(14)
    expect(amountToShow(14 / 50, 50)).toBe(14)
  })

  it('never shows an amount that would be saved as another quantity', () => {
    for (const serving of [1, 3, 30, 33.33, 50, 100, 330, 1000]) {
      for (let tenths = 1; tenths <= 3000; tenths += 7) {
        const quantity = roundTo(tenths / 10 / serving, 4)
        const shown = amountToShow(quantity, serving)
        expect(roundTo(shown / serving, 4)).toBe(quantity)
        expect(String(shown).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(4)
      }
    }
  })

  it('rounds a servings tail', () => {
    expect(amountToShow(0.1 + 0.2)).toBe(0.3)
  })

  // Four places of grams are too few for a serving under 1 g, so it can be off in the fourth place.
  it('does not always read back a quantity of a serving under 1 g', () => {
    const shown = amountToShow(1.2345, 0.3)
    expect(shown).toBe(0.3703)
    expect(Math.round((shown / 0.3) * 1e4) / 1e4).not.toBe(1.2345)
  })
})
