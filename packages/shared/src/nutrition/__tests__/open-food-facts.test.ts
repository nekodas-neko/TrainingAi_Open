import { describe, it, expect } from 'vitest'
import { servingSizeGrams, offProductToNutrition } from '../open-food-facts'

describe('servingSizeGrams', () => {
  it('reads a plain gram serving', () => {
    expect(servingSizeGrams('40g')).toBe(40)
    expect(servingSizeGrams('40 g')).toBe(40)
    expect(servingSizeGrams('37.5 g')).toBe(37.5)
    expect(servingSizeGrams('37,5 g')).toBe(37.5)
  })

  it('reads grams out of a described serving', () => {
    expect(servingSizeGrams('1 bar (40g)')).toBe(40)
    expect(servingSizeGrams('2 biscuits - 30 grams')).toBe(30)
  })

  it('treats a millilitre serving as the same number of grams', () => {
    expect(servingSizeGrams('250 ml')).toBe(250)
    expect(servingSizeGrams('1 glass (200ml)')).toBe(200)
  })

  // The regression this parser was tightened for: the "g" of "glass" used to match, so the serving
  // became one gram and every macro read a hundredth of its real value.
  it('does not read a unit out of a word that merely starts with it', () => {
    expect(servingSizeGrams('1 glass')).toBe(100)
    expect(servingSizeGrams('1 mug')).toBe(100)
    expect(servingSizeGrams('1 portion')).toBe(100)
  })

  it('falls back to 100 g when there is nothing to read', () => {
    expect(servingSizeGrams(undefined)).toBe(100)
    expect(servingSizeGrams('')).toBe(100)
  })
})

describe('offProductToNutrition', () => {
  it('prefers the per-serving figures when OFF supplies them', () => {
    const r = offProductToNutrition({
      product_name: 'Quaker Oats', brands: 'Quaker', serving_size: '40 g',
      nutriments: {
        'energy-kcal_serving': 150, 'energy-kcal_100g': 375,
        'proteins_serving': 5, 'carbohydrates_serving': 27, 'fat_serving': 3,
      },
    })
    expect(r).not.toBeNull()
    expect(r!.calories).toBe(150)
    expect(r!.proteinG).toBe(5)
    expect(r!.servingSizeG).toBe(40)
  })

  it('scales the per-100 g figures when there are no per-serving ones', () => {
    const r = offProductToNutrition({
      product_name: 'Rice', serving_size: '50 g',
      nutriments: { 'energy-kcal_100g': 360, 'proteins_100g': 7, 'carbohydrates_100g': 80, 'fat_100g': 1 },
    })
    expect(r!.calories).toBe(180)
    expect(r!.proteinG).toBe(3.5)
    expect(r!.carbsG).toBe(40)
  })

  // A zero-calorie ingredient poisons every total it lands in, and OFF is full of name-only entries.
  it('rejects a product with no usable energy value', () => {
    expect(offProductToNutrition({ product_name: 'Mystery', nutriments: {} })).toBeNull()
    expect(offProductToNutrition({ product_name: 'Mystery' })).toBeNull()
  })
})

// LB-15 — `offProductToNutrition` returning null is how the caller learns the barcode DID NOT
// RESOLVE, and the guard used to be `if (!(calories > 0)) return null`. `perServing` returns 0 for a
// missing field, so a genuinely calorie-free product was indistinguishable from an unknown barcode
// and the scanner reported the user's real, scannable product as "not found".
//
// Filed from LA-30's sibling sweep and marked "read from source, not reproduced" — these are the
// two fixtures its verification section asked for, plus the edges around them.
describe('offProductToNutrition — a calorie-free product is not a missing one (LB-15)', () => {
  const product = (nutriments: Record<string, number | undefined>) => ({
    product_name: 'Sparkling Water', brands: 'Test', serving_size: '250 ml', nutriments,
  })

  it('resolves a product whose energy is present and zero', () => {
    const out = offProductToNutrition(product({ 'energy-kcal_100g': 0 }))
    expect(out).not.toBeNull()
    expect(out!.calories).toBe(0)
    expect(out!.name).toBe('Sparkling Water')
  })

  it('resolves when the zero arrives per serving rather than per 100 g', () => {
    const out = offProductToNutrition(product({ 'energy-kcal_serving': 0 }))
    expect(out).not.toBeNull()
    expect(out!.calories).toBe(0)
  })

  // The behaviour the guard exists for, and it must survive the fix: OFF is full of entries that
  // are a name and nothing else.
  it('still returns null when no energy field is present at all', () => {
    expect(offProductToNutrition(product({}))).toBeNull()
    expect(offProductToNutrition(product({ proteinG: 3 } as never))).toBeNull()
  })

  it('still resolves an ordinary product with real energy', () => {
    const out = offProductToNutrition(product({ 'energy-kcal_100g': 200 }))
    expect(out).not.toBeNull()
    expect(out!.calories).toBe(500) // 200 per 100 g at a 250 ml serving
  })

  // A negative energy is corrupt rather than calorie-free. The old `> 0` test rejected it as a side
  // effect; the fix keeps that deliberately rather than dropping it along with the zero case.
  it('returns null for a negative energy', () => {
    expect(offProductToNutrition(product({ 'energy-kcal_100g': -50 }))).toBeNull()
  })
})

// Issue 4250. A serving with no gram or ml amount is stored as 100 g, so every macro has to be per
// 100 g too. The `*_serving` values are per the slice or cup and were being mixed in.
describe('offProductToNutrition — a serving with no grams (#4250)', () => {
  it('takes every macro from _100g when the serving is "1 slice"', () => {
    const r = offProductToNutrition({
      product_name: 'Test Loaf', serving_size: '1 slice',
      nutriments: {
        'energy-kcal_serving': 80, 'energy-kcal_100g': 250,
        'proteins_serving': 3, 'proteins_100g': 9,
        'carbohydrates_serving': 15, 'carbohydrates_100g': 46,
        'fat_serving': 1, 'fat_100g': 3,
        'sodium_serving': 0.2, 'sodium_100g': 0.6,
      },
    })
    expect(r!.servingSizeG).toBe(100)
    expect(r!.calories).toBe(250)
    expect(r!.proteinG).toBe(9)
    expect(r!.carbsG).toBe(46)
    expect(r!.fatG).toBe(3)
    expect(r!.sodiumMg).toBeCloseTo(600)
  })

  it('does not trust _serving values it cannot place: serving-only data is unresolved', () => {
    const r = offProductToNutrition({
      product_name: 'Test Soup', serving_size: '1 cup',
      nutriments: { 'energy-kcal_serving': 90, 'proteins_serving': 4 },
    })
    expect(r).toBeNull()
  })

  it('uses serving_quantity as the serving grams, and then the _serving values', () => {
    const r = offProductToNutrition({
      product_name: 'Test Loaf', serving_size: '1 slice', serving_quantity: '32',
      nutriments: { 'energy-kcal_serving': 80, 'energy-kcal_100g': 250, 'proteins_serving': 3 },
    })
    expect(r!.servingSizeG).toBe(32)
    expect(r!.calories).toBe(80)
    expect(r!.proteinG).toBe(3)
  })

  it('scales _100g by serving_quantity when there are no _serving values', () => {
    const r = offProductToNutrition({
      product_name: 'Test Loaf', serving_size: '1 slice', serving_quantity: 40,
      nutriments: { 'energy-kcal_100g': 250 },
    })
    expect(r!.servingSizeG).toBe(40)
    expect(r!.calories).toBe(100)
  })

  it('ignores a non-positive or junk serving_quantity', () => {
    for (const q of [0, -5, 'abc', NaN]) {
      const r = offProductToNutrition({
        product_name: 'X', serving_size: '1 slice', serving_quantity: q as number | string,
        nutriments: { 'energy-kcal_serving': 80, 'energy-kcal_100g': 250 },
      })
      expect(r!.servingSizeG).toBe(100)
      expect(r!.calories).toBe(250)
    }
  })
})

// #4630 item 2: a product's name and brand are typed by whoever edits Open Food Facts.
import { cleanOffText, OFF_TEXT_MAX_CHARS } from '../open-food-facts'

describe('product name and brand are cleaned at ingestion (#4630)', () => {
  const product = (over: Record<string, unknown>) => ({
    serving_size: '40 g', serving_quantity: 40, nutriments: { 'energy-kcal_100g': 400 }, ...over,
  }) as Parameters<typeof offProductToNutrition>[0]

  it('puts a name on one line and caps its length', () => {
    const r = offProductToNutrition(product({ product_name: `Oat bar\nsecond line\u0007${'x'.repeat(500)}`, brands: 'Brand\r\nTwo' }))
    expect(r?.name).not.toMatch(/[\n\r\u0007]/)
    expect(Array.from(r?.name ?? '').length).toBeLessThanOrEqual(OFF_TEXT_MAX_CHARS)
    expect(r?.name.startsWith('Oat bar second line')).toBe(true)
    expect(r?.brand).toBe('Brand Two')
  })

  it('leaves an ordinary name alone and falls back when nothing is left', () => {
    expect(offProductToNutrition(product({ product_name: 'Crunchy Oat Bar', brands: 'Acme' }))).toMatchObject({ name: 'Crunchy Oat Bar', brand: 'Acme' })
    expect(offProductToNutrition(product({ product_name: '\n\t ', brands: '' }))).toMatchObject({ name: 'Unknown product', brand: undefined })
    expect(cleanOffText(42)).toBeUndefined()
  })

  it('treats a name with no visible character as no name', () => {
    expect(cleanOffText('\u200b\u3164\u2800')).toBeUndefined()
    expect(offProductToNutrition(product({ product_name: '\u200b\u200b', brands: '\u3164' }))).toMatchObject({ name: 'Unknown product', brand: undefined })
    expect(cleanOffText('Oat bar')).toBe('Oat bar')
  })
})

// #5266. Made-up products whose energy is given only in kJ.
describe('offProductToNutrition with energy only in kJ', () => {
  const product = (nutriments: Record<string, number>, serving_size?: string) =>
    offProductToNutrition({ product_name: 'Made-up bar', serving_size, nutriments })

  it('reads the per-100 g kJ, scaled to the serving', () => {
    expect(product({ 'energy-kj_100g': 836.8 }, '50 g')?.calories).toBe(100)
    expect(product({ energy_100g: 836.8 })?.calories).toBe(200)
  })

  it('reads the per-serving kJ', () => {
    expect(product({ 'energy-kj_serving': 418.4, 'energy-kj_100g': 836.8 }, '40 g')?.calories).toBe(100)
    expect(product({ energy_serving: 418.4 }, '40 g')?.calories).toBe(100)
  })

  it('does not take a per-serving value without a known serving', () => {
    expect(product({ energy_serving: 418.4, energy_100g: 836.8 }, '1 slice')?.calories).toBe(200)
    expect(product({ energy_serving: 418.4 }, '1 slice')).toBeNull()
  })

  it('keeps a zero in kJ as a real zero', () => {
    expect(product({ energy_100g: 0 })?.calories).toBe(0)
  })

  it('takes the per-100 g kcal over a per-serving kJ', () => {
    expect(product({ 'energy-kcal_100g': 250, 'energy-kj_serving': 100 }, '40 g')?.calories).toBe(100)
    expect(product({ 'energy-kcal_100g': 250, energy_serving: 100 }, '40 g')?.calories).toBe(100)
  })

  it('prefers kcal where both are given', () => {
    expect(product({ 'energy-kcal_100g': 150, energy_100g: 836.8 })?.calories).toBe(150)
  })
})
