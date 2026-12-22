import { describe, expect, it } from 'vitest'
import { DOTS_COEFFICIENTS, dotsCoefficient, dotsDenominator, dotsPoints } from '@trainingai/shared/health/dots'

// Worked examples published outside this repo, each checked to the precision its page prints:
// - Men, 83 kg body weight, 600 kg total: polynomial about 740.6449, coefficient about 0.675087, 405.05 DOTS
//   (https://powerlifting-calculator.com/what-is-dots/).
// - Men, 90 kg, 600 kg total: coefficient 0.6466, 388.0 DOTS
//   (https://onerepmaxcalculators.com/guides/powerlifting-competition/dots-score/).
// - Women, 60 kg, 380 kg total: 421.2 DOTS (same page as the 90 kg example).
// - Men, 80 kg, 500 kg total: 344.77 DOTS (a third calculator's worked case).
describe('dotsPoints against published worked examples', () => {
  it('men, 83 kg, 600 kg total', () => {
    expect(dotsDenominator('male', 83)).toBeCloseTo(740.6449, 4)
    expect(dotsCoefficient('male', 83)).toBeCloseTo(0.675087, 6)
    expect(dotsPoints('male', 83, 600)!.toFixed(2)).toBe('405.05')
  })
  it('men, 90 kg, 600 kg total', () => {
    expect(dotsCoefficient('male', 90).toFixed(4)).toBe('0.6466')
    expect(dotsPoints('male', 90, 600)!.toFixed(1)).toBe('388.0')
  })
  it('women, 60 kg, 380 kg total', () => {
    expect(dotsPoints('female', 60, 380)!.toFixed(1)).toBe('421.2')
  })
  it('men, 80 kg, 500 kg total', () => {
    expect(dotsPoints('male', 80, 500)!.toFixed(2)).toBe('344.77')
  })
})

describe('dotsPoints edges', () => {
  it('clamps body weight to the formula bounds, never extrapolating', () => {
    expect(dotsCoefficient('male', 30)).toBe(dotsCoefficient('male', 40))
    expect(dotsCoefficient('male', 300)).toBe(dotsCoefficient('male', 210))
    expect(dotsCoefficient('female', 200)).toBe(dotsCoefficient('female', 150))
  })
  it('is null without a positive total and body weight', () => {
    expect(dotsPoints('male', 0, 500)).toBeNull()
    expect(dotsPoints('female', 60, 0)).toBeNull()
    expect(dotsPoints('male', Number.NaN, 500)).toBeNull()
    expect(dotsPoints('male', 80, -5)).toBeNull()
  })
  it('pins five constants per sex', () => {
    expect(DOTS_COEFFICIENTS.male.poly).toHaveLength(5)
    expect(DOTS_COEFFICIENTS.female.poly).toHaveLength(5)
  })
})
