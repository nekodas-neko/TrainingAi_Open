// #4653: an allergy word that sits inside harmless words ("oat" in "goat" and "coated") is a whole-word
// synonym. Matcher behaviour is tested on literal lists; the migration is tested against its own text and,
// when DATABASE_URL is set, a real Postgres.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRestrictedFood, foodRestrictions } from '../restricted-foods'
import { stapleRestricted, TOP_UP_STAPLES } from '../food-reference/staples'

const FILE = '202612130958_allergy_whole_words_and_synonyms.sql'
const SQL = readFileSync(join(process.cwd(), 'lib/data/postgres/migrations', FILE), 'utf8')
const [plainSql, wholeSql] = SQL.split(/^-- WHOLE WORDS$/m)
const words = (sql: string, code: string): string[] => {
  const m = sql.match(new RegExp(`\\('${code}',\\s+'(\\[[^\\]]*\\])'::jsonb\\)`))
  return m ? JSON.parse(m[1]) : []
}
const wheatWhole = words(wholeSql, 'wheat')
const soyAdded = words(plainSql, 'soy')

const wheat = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: ['flour'], wholeWords: wheatWhole }])
const wheatOld = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: ['flour'] }])
const soy = foodRestrictions([{ severity: 'allergy', label: 'Soy', synonyms: ['tofu', ...soyAdded] }])

describe('whole-word allergy words (#4653)', () => {
  it('the migration lists the words the issue names', () => {
    for (const w of ['oat', 'oats', 'granola', 'muesli', 'oatmilk', 'lager', 'stout', 'ale', 'guinness', 'worcestershire', 'gravy', 'pizza', 'katsu', 'gyoza']) {
      expect(wheatWhole, w).toContain(w)
    }
    expect(soyAdded.sort()).toEqual(['hoisin', 'shoyu', 'teriyaki'])
    expect(new Set(wheatWhole).size).toBe(wheatWhole.length)
  })

  for (const f of ['Oats', 'oat', 'Rolled oats', 'Granola', 'Muesli', 'Beef lager stew', 'Pizza', 'Chicken katsu', 'Pork gyoza',
    'Pale ale', 'Guinness pie', 'Worcestershire sauce', 'Gravy', 'Oatmilk latte', 'Stout']) {
    it(`wheat drops ${f}`, () => { expect(isRestrictedFood(f, wheat), f).toBe(true) })
  }
  for (const f of ['Oats', 'Granola', 'Muesli', 'Beef lager stew', 'Pizza']) {
    it(`${f} was kept without the whole words`, () => { expect(isRestrictedFood(f, wheatOld), f).toBe(false) })
  }
  for (const f of ['Goat cheese', 'Coated almonds', 'Ginger ale', 'Root beer', 'Ginger beer', 'Kale salad', 'Boat noodle-free bowl', 'Rice']) {
    it(`wheat keeps ${f}`, () => { expect(isRestrictedFood(f, wheat), f).toBe(false) })
  }
  it('ginger ale beside a real beer is still caught', () => {
    expect(isRestrictedFood('Ginger ale and lager', wheat)).toBe(true)
  })
  it('plain plurals fold: "oats" meets "oat" but "goats" does not', () => {
    expect(isRestrictedFood('Steel cut oats', foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', wholeWords: ['oat'] }]))).toBe(true)
    expect(isRestrictedFood('Goats milk', foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', wholeWords: ['oat'] }]))).toBe(false)
  })
  it('an avoid or excluded restriction ignores whole words', () => {
    expect(isRestrictedFood('Oats', foodRestrictions([{ severity: 'avoid', label: 'Wheat / gluten', wholeWords: ['oat'] }]))).toBe(false)
  })

  for (const f of ['Chicken teriyaki', 'Pork hoisin stir fry', 'Salmon with shoyu']) {
    it(`soy drops ${f}`, () => { expect(isRestrictedFood(f, soy), f).toBe(true) })
  }
  it('soy keeps tamarind', () => { expect(isRestrictedFood('Tamarind', soy)).toBe(false) })

  it('the staple top-up reads whole words too', () => {
    // The label itself would catch the real oats staple through its excludedBy, so test the synonym path alone.
    const oats = { ...TOP_UP_STAPLES.find(s => s.name === 'rolled oats, dry')!, excludedBy: [] }
    expect(stapleRestricted(oats, [{ label: 'Allergy', wholeWords: ['oat'] }])).toBe(true)
    expect(stapleRestricted(oats, [{ label: 'Allergy', synonyms: [], wholeWords: ['goat'] }])).toBe(false)
    expect(stapleRestricted({ ...oats, name: 'goat cheese' }, [{ label: 'Allergy', wholeWords: ['oat'] }])).toBe(false)
  })
})

const canRun = !!process.env.DATABASE_URL
describe.skipIf(!canRun)('whole words migration against Postgres (#4653)', () => {
  const rows = async (pool: import('pg').Pool) => (await pool.query(
    `SELECT code, synonyms, whole_words FROM dietary_restrictions ORDER BY code`)).rows

  it('adds the words, keeps edited rows and removes nothing, and a second run changes nothing', async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const pool = getPool()
    await pool.query('BEGIN')
    try {
      await pool.query(`UPDATE dietary_restrictions SET whole_words = '["custom"]'::jsonb WHERE code = 'wheat'`)
      const prev = await rows(pool)
      await pool.query(SQL)
      const once = await rows(pool)
      const w = once.find(r => r.code === 'wheat')!
      expect(w.whole_words).toContain('custom')
      for (const x of wheatWhole) expect(w.whole_words, x).toContain(x)
      for (const x of prev.find(r => r.code === 'wheat')!.synonyms) expect(w.synonyms).toContain(x)
      const s = once.find(r => r.code === 'soy')!
      for (const x of soyAdded) expect(s.synonyms, x).toContain(x)
      for (const r of once.filter(r => !['wheat', 'soy'].includes(r.code))) {
        expect(r.whole_words).toEqual([])
        expect(r.synonyms).toEqual(prev.find(p => p.code === r.code)!.synonyms)
      }
      await pool.query(SQL)
      expect(await rows(pool)).toEqual(once)
    } finally {
      await pool.query('ROLLBACK')
    }
  })
})
