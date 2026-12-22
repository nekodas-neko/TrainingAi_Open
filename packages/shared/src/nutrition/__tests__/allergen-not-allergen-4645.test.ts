// #4645: compounds that hold an allergy word but are not the allergen stay on the plate, and the allergen
// beside them is still caught. Word lists come from the seed and the widening migration, as in #4640.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRestrictedFood, foodRestrictions, ALLERGEN_NOT_ALLERGEN } from '../restricted-foods'
import { stapleRestricted, TOP_UP_STAPLES } from '../food-reference/staples'

const DIR = join(process.cwd(), 'lib/data/postgres/migrations')
const SQL = readFileSync(join(DIR, '202612130359_widen_allergy_synonyms.sql'), 'utf8')
const SEED = readFileSync(join(DIR, '178_dietary_restrictions.sql'), 'utf8')

const LABELS: Record<string, string> = {
  peanut: 'Peanuts', tree_nut: 'Tree nuts', milk: 'Dairy', egg: 'Eggs', fish: 'Fish',
  crustacean: 'Shellfish', soy: 'Soy', wheat: 'Wheat / gluten', sesame: 'Sesame',
}
const seeded: Record<string, string[]> = {}
for (const m of SEED.matchAll(/\('(\w+)',\s+'[^']*',\s+'allergen',\s+'(\[[^\]]*\])'/g)) seeded[m[1]] = JSON.parse(m[2])
const added: Record<string, string[]> = {}
for (const m of SQL.matchAll(/\('(\w+)',\s+'(\[[^\]]*\])'::jsonb\)/g)) added[m[1]] = JSON.parse(m[2])
// #4647 adds wheat words (beer) in a later migration; the beer lookalikes below need them.
const SQL2 = readFileSync(join(DIR, '202612130611_wheat_oats_and_sauces_synonyms.sql'), 'utf8')
for (const m of SQL2.matchAll(/\('(\w+)',\s+'(\[[^\]]*\])'::jsonb\)/g)) added[m[1]] = [...(added[m[1]] ?? []), ...JSON.parse(m[2])]
const restrictionFor = (code: string) =>
  foodRestrictions([{ severity: 'allergy', label: LABELS[code], synonyms: [...seeded[code], ...added[code]] }])

// Foods that carry the exclusion; each must be kept, and the allergen beside it must still be caught.
const KEPT: Record<string, { food: string; allergen: string }[]> = {
  milk: [
    { food: 'Peanut butter', allergen: 'butter toast' }, { food: 'Almond butter', allergen: 'Cream' },
    { food: 'Nut butter', allergen: 'Butter' }, { food: 'Cocoa butter', allergen: 'Butter' },
    { food: 'Shea butter', allergen: 'Butter' }, { food: 'Butter beans', allergen: 'Butter' },
    { food: 'Butter lettuce', allergen: 'Butter' }, { food: 'Butternut squash', allergen: 'Butter' },
    { food: 'Butternut pumpkin', allergen: 'Cream' },
    { food: 'Cream of tartar', allergen: 'Cream' }, { food: 'Smooth peanut butter', allergen: 'Butter' },
  ],
  wheat: [
    { food: 'Rice flour', allergen: 'Wheat flour' }, { food: 'Almond flour', allergen: 'Flour' },
    { food: 'Chickpea flour', allergen: 'Flour' }, { food: 'Coconut flour', allergen: 'Flour' },
    { food: 'Cornflour', allergen: 'Flour' }, { food: 'Zucchini noodles', allergen: 'Egg noodles' },
    { food: 'Shirataki noodles', allergen: 'Egg noodles' }, { food: 'Spaghetti squash', allergen: 'Pasta' },
    { food: 'Root beer', allergen: 'Beer' }, { food: 'Ginger beer', allergen: 'Beer' }, { food: 'Ginger ale', allergen: 'Wheat flour' },
    { food: 'Dry ginger ale', allergen: 'Wheat flour' }, { food: 'Canada Dry Ginger Ale', allergen: 'Wheat flour' },
  ],
  tree_nut: [
    { food: 'Water chestnuts', allergen: 'Chestnuts' }, { food: 'Chestnut mushrooms', allergen: 'Chestnuts' },
  ],
  crustacean: [{ food: 'Oyster mushrooms', allergen: 'Oysters' }],
  soy: [{ food: 'Tamarind', allergen: 'Tamari' }],
}

describe('still caught after the #4646 review', () => {
  it('creamed corn and cream soda stay caught for dairy (creamed means cooked in cream)', () => {
    const r = restrictionFor('milk')
    expect(isRestrictedFood('Creamed corn', r)).toBe(true)
    expect(isRestrictedFood('Cream soda', r)).toBe(true)
  })
  it('rice and glass noodle dishes stay caught for wheat (their sauces are often wheat-based)', () => {
    const r = restrictionFor('wheat')
    for (const food of ['Rice noodles', 'Glass noodles', 'Rice noodle soup with soy sauce', 'Glass noodle soup with teriyaki', 'Pad thai rice noodles']) {
      expect(isRestrictedFood(food, r), food).toBe(true)
    }
  })
  it('a label naming two allergens applies no exclusions: Dairy / Peanuts still loses peanut butter', () => {
    const r = foodRestrictions([{ severity: 'allergy', label: 'Dairy / Peanuts', synonyms: [...seeded.milk, ...added.milk, 'peanut'] }])
    expect(isRestrictedFood('Peanut butter', r)).toBe(true)
    expect(isRestrictedFood('Butter beans', r)).toBe(true)
  })
  it('a dish around an excluded compound is still caught (round 2)', () => {
    const milk = restrictionFor('milk')
    for (const food of ['Coconut cream pie', 'Coconut cream cake', 'Coconut cream', 'Peanut butter cookies', 'Peanut butter cake', 'Butter beans in sauce']) {
      expect(isRestrictedFood(food, milk), food).toBe(true)
    }
    expect(isRestrictedFood('Tamarind paste', restrictionFor('soy'))).toBe(true)
    expect(isRestrictedFood('Almond flour bread', restrictionFor('wheat'))).toBe(true)
  })
  it('Wheat / gluten is one allergen, so its exclusions still apply', () => {
    expect(isRestrictedFood('Rice flour', restrictionFor('wheat'))).toBe(false)
  })
})

describe('not-this-allergen compounds (#4645)', () => {
  for (const [code, cases] of Object.entries(KEPT)) {
    describe(LABELS[code], () => {
      for (const c of cases) {
        it(`keeps ${c.food}, still catches ${c.allergen} beside it`, () => {
          const r = restrictionFor(code)
          expect(isRestrictedFood(c.food, r), c.food).toBe(false)
          expect(isRestrictedFood(`${c.food} and ${c.allergen}`, r), c.allergen).toBe(true)
          expect(isRestrictedFood(c.allergen, r), c.allergen).toBe(true)
        })
      }
    })
  }

  it('every listed exclusion is covered above', () => {
    for (const [code, list] of Object.entries(ALLERGEN_NOT_ALLERGEN)) {
      expect(list.length, code).toBeGreaterThan(0)
      for (const e of list) {
        expect(KEPT[code].some(c => c.food.toLowerCase().startsWith(e) || c.food.toLowerCase().replace(/s\b/g, '').includes(e.replace(/s\b/g, ''))), `${code}/${e}`).toBe(true)
      }
    }
  })

  it('the example from the brief: peanut butter and butter toast is still dairy', () => {
    expect(isRestrictedFood('Peanut butter and butter toast', restrictionFor('milk'))).toBe(true)
  })

  it('oat flour stays caught for gluten (oats are not excluded)', () => {
    const r = restrictionFor('wheat')
    expect(isRestrictedFood('Oat flour', r)).toBe(true)
    expect(ALLERGEN_NOT_ALLERGEN.wheat.some(e => e.includes('oat'))).toBe(false)
  })

  it('a single word is never an exclusion', () => {
    for (const list of Object.values(ALLERGEN_NOT_ALLERGEN)) {
      for (const e of list) {
        if (e === 'butternut' || e === 'shirataki' || e === 'cornflour' || e === 'tamarind') continue // one word, but a whole compound word of its own
        expect(e.split(' ').length, e).toBeGreaterThan(1)
      }
    }
    const r = restrictionFor('milk')
    for (const w of ['Butter', 'Cream', 'Milk', 'Cheese']) expect(isRestrictedFood(w, r), w).toBe(true)
  })

  it('a compound under another allergy is not excluded (peanut butter is peanut, coconut flour still tree-nut-free)', () => {
    expect(isRestrictedFood('Peanut butter', restrictionFor('peanut'))).toBe(true)
    expect(isRestrictedFood('Almond butter', restrictionFor('tree_nut'))).toBe(true)
    expect(isRestrictedFood('Almond flour', restrictionFor('tree_nut'))).toBe(true)
  })

  it('a label that is not a seeded allergen has no exclusions', () => {
    const r = foodRestrictions([{ severity: 'allergy', label: 'Custom', synonyms: ['butter'] }])
    expect(isRestrictedFood('Peanut butter', r)).toBe(true)
  })

  it('avoid and excluded foods are unchanged', () => {
    expect(isRestrictedFood('Peanut butter', foodRestrictions([{ severity: 'avoid', label: 'Butter' }]))).toBe(true)
    expect(isRestrictedFood('Rice noodles', foodRestrictions([], ['noodle']))).toBe(true)
  })

  it('the staple top-up is unchanged for normal input', () => {
    for (const s of TOP_UP_STAPLES) expect(stapleRestricted(s, [s.name]), s.name).toBe(true)
    const almonds = TOP_UP_STAPLES.find(s => s.name === 'almonds')!
    expect(stapleRestricted(almonds, ['Tree nuts'])).toBe(true)
    expect(stapleRestricted(almonds, ['Shellfish'])).toBe(false)
  })
})
