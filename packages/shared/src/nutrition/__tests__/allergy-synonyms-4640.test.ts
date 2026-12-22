// #4640: the migration that widens the seeded allergy synonyms. The migration file is the data, so the
// test reads it (and the seed it extends) rather than restating the word lists. The DB half runs the
// file itself, twice, against a real Postgres.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRestrictedFood, foodRestrictions } from '../restricted-foods'

const DIR = join(process.cwd(), 'lib/data/postgres/migrations')
const FILE = '202612130359_widen_allergy_synonyms.sql'
const SQL = readFileSync(join(DIR, FILE), 'utf8')
const SEED = readFileSync(join(DIR, '178_dietary_restrictions.sql'), 'utf8')

const LABELS: Record<string, string> = {
  peanut: 'Peanuts', tree_nut: 'Tree nuts', milk: 'Dairy', egg: 'Eggs', fish: 'Fish',
  crustacean: 'Shellfish', soy: 'Soy', wheat: 'Wheat / gluten', sesame: 'Sesame',
}

const seeded: Record<string, string[]> = {}
for (const m of SEED.matchAll(/\('(\w+)',\s+'[^']*',\s+'allergen',\s+'(\[[^\]]*\])'/g)) seeded[m[1]] = JSON.parse(m[2])
const added: Record<string, string[]> = {}
for (const m of SQL.matchAll(/\('(\w+)',\s+'(\[[^\]]*\])'::jsonb\)/g)) added[m[1]] = JSON.parse(m[2])

const restrictionFor = (code: string) =>
  foodRestrictions([{ severity: 'allergy', label: LABELS[code], synonyms: [...seeded[code], ...added[code]] }])

// A food per word from the issue: the allergen must be dropped for its label.
const CAUGHT: Record<string, string[]> = {
  milk: ['Whey', 'Butter', 'Cream', 'Mozzarella', 'Parmesan', 'Casein', 'Ghee', 'Kefir'],
  egg: ['Omelette', 'Mayonnaise', 'Meringue'],
  fish: ['Haddock', 'Sardines', 'Anchovies', 'Cod', 'Tuna', 'Salmon', 'Trout', 'Mackerel'],
  crustacean: ['Squid', 'Mussels', 'Oysters', 'Clams', 'Scallops', 'Lobster', 'Crayfish'],
  wheat: ['Flour', 'Couscous', 'Noodles', 'Semolina', 'Barley', 'Rye', 'Bulgur', 'Seitan'],
  sesame: ['Tahini', 'Halva'],
  tree_nut: ['Hazelnuts', 'Macadamia nuts', 'Brazil nuts', 'Chestnuts'],
  peanut: ['Satay sauce'],
}

// Common foods that none of the nine allergens is: every label must keep every one.
const SAFE = [
  'Chicken breast', 'Beef mince', 'Lamb chop', 'Pork loin', 'Turkey breast', 'Brown rice', 'Basmati rice',
  'Quinoa', 'Sweet potato', 'Potato', 'Pumpkin', 'Zucchini', 'Broccoli', 'Cauliflower', 'Spinach', 'Carrot',
  'Cucumber', 'Tomato', 'Capsicum', 'Onion', 'Garlic', 'Avocado', 'Banana', 'Apple', 'Strawberries',
  'Blueberries', 'Orange', 'Coconut', 'Olive oil', 'Black beans', 'Lentils', 'Chickpeas', 'Honey',
  'Green beans', 'Asparagus', 'Black coffee', 'Water', 'Dark chocolate',
  'Steak', 'Bacon', 'Corn on the cob', 'Popcorn',
]

describe('allergy synonyms widened (#4640)', () => {
  it('the migration covers every seeded allergen row and only those codes', () => {
    expect(Object.keys(added).sort()).toEqual(Object.keys(LABELS).sort())
  })

  for (const [code, foods] of Object.entries(CAUGHT)) {
    it(`${LABELS[code]} drops ${foods.join(', ')}`, () => {
      const r = restrictionFor(code)
      for (const f of foods) expect(isRestrictedFood(f, r), f).toBe(true)
    })
  }

  it('the seeded list alone missed them (why the migration exists)', () => {
    const r = foodRestrictions([{ severity: 'allergy', label: 'Dairy', synonyms: seeded.milk }])
    expect(isRestrictedFood('Whey', r)).toBe(false)
  })

  it('keeps at least 30 common safe foods for every label', () => {
    expect(new Set(SAFE).size).toBeGreaterThanOrEqual(30)
    for (const code of Object.keys(LABELS)) {
      const r = restrictionFor(code)
      for (const f of SAFE) expect(isRestrictedFood(f, r), `${LABELS[code]} / ${f}`).toBe(false)
    }
  })

  it('still keeps butter for a peanut allergy and coconut for tree nuts', () => {
    expect(isRestrictedFood('Butter', restrictionFor('peanut'))).toBe(false)
    expect(isRestrictedFood('Coconut', restrictionFor('tree_nut'))).toBe(false)
  })

  it('adds words only: no duplicates within a row (a seeded word listed again is skipped by the SQL)', () => {
    for (const code of Object.keys(added)) {
      expect(new Set(added[code]).size, code).toBe(added[code].length)
    }
  })
})

const canRun = !!process.env.DATABASE_URL
describe.skipIf(!canRun)('allergy synonyms migration against Postgres (#4640)', () => {
  const rows = async (pool: import('pg').Pool) => (await pool.query(
    `SELECT code, synonyms FROM dietary_restrictions ORDER BY code`)).rows

  it('adds every word, never removes one, and a second run changes nothing', async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const pool = getPool()
    const before = await rows(pool)
    await pool.query(SQL)
    const once = await rows(pool)
    for (const row of once) {
      const prev = before.find(b => b.code === row.code)!
      for (const w of prev.synonyms) expect(row.synonyms, `${row.code} kept ${w}`).toContain(w)
      for (const w of added[row.code] ?? []) expect(row.synonyms, `${row.code} has ${w}`).toContain(w)
    }
    const res = await pool.query(SQL)
    expect(res.rowCount).toBe(0)
    expect(await rows(pool)).toEqual(once)
    // Rows outside the allergen set are untouched.
    const diet = once.find(r => r.code === 'halal')!
    expect(diet.synonyms).toEqual(before.find(b => b.code === 'halal')!.synonyms)
  })
})
