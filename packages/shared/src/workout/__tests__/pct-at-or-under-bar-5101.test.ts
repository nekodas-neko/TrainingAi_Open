/** #5101: the percentage stored for the bar a cut started from never prices the plate above it. */
import { describe, it, expect } from 'vitest'
import { pctAtOrUnderBar, prescribedBar, weightStepFor } from '@trainingai/shared/workout/load-rounding'

describe('pctAtOrUnderBar', () => {
  for (const equipment of [['barbell'], ['dumbbell']]) {
    it(`prices the bar it was made from, over a sweep of bases (${equipment[0]})`, () => {
      const step = weightStepFor(equipment)
      const wrong: string[] = []
      for (let tenths = 200; tenths <= 3000; tenths++) {
        const basis = tenths / 10
        for (let bar = 20; bar <= Math.min(basis, 250); bar += step) {
          const got = prescribedBar(basis, pctAtOrUnderBar(bar, basis, equipment), equipment)
          if (got !== bar) wrong.push(`${basis}/${bar}: ${got}`)
        }
      }
      expect(wrong.slice(0, 5)).toEqual([])
    })
  }
})
