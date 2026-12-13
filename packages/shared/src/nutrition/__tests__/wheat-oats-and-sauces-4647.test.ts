// #4647: oats and wheat-based sauces are caught by a Wheat / gluten allergy; tamari and the beer
// lookalikes are kept. Word lists come from the seed and the two widening migrations.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRestrictedFood, foodRestrictions } from '../restricted-foods'

const DIR = join(process.cwd(), 'lib/data/postgres/migrations')
const FILE = '202612130611_wheat_oats_and_sauces_synonyms.sql'
const SQL = readFileSync(join(DIR, FILE), 'utf8')
const SEED = readFileSync(join(DIR, '178_dietary_restrictions.sql'), 'utf8')
const WIDEN = readFileSync(join(DIR, '202612130359_widen_allergy_synonyms.sql'), 'utf8')

const parse = (sql: string, code: string): string[] => {
  const m = sql.match(new RegExp(`\\('${code}',\\s+'(\\[[^\\]]*\\])'::jsonb\\)`))
  return m ? JSON.parse(m[1]) : []
}
const seedWheat: string[] = JSON.parse(SEED.match(/\('wheat',\s+'[^']*',\s+'allergen',\s+'(\[[^\]]*\])'/)![1])
const added = parse(SQL, 'wheat')
const before = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: [...seedWheat, ...parse(WIDEN, 'wheat')] }])
const after = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: [...seedWheat, ...parse(WIDEN, 'wheat'), ...added] }])

const CAUGHT = [
  'Rolled oats', 'Oatmeal', 'Porridge', 'Steel cut oats', 'Oat milk', 'Chicken in soy sauce', 'Salmon with shoyu',
  'Chicken teriyaki', 'Pork hoisin stir fry', 'Beef in oyster sauce', 'Malt vinegar chips', 'Malted barley drink',
  'Beer battered fish', 'Panko crumbed fish', 'Breadcrumbs', 'Caesar salad with croutons', 'Maltodextrin',
  'Gluten free beer',
]
const KEPT = ['Tamari', 'Tamari chicken', 'Root beer', 'Ginger beer', 'Goat cheese', 'Coated almonds', 'Rice', 'Chicken breast']

describe('wheat: oats and wheat-based sauces (#4647)', () => {
  it('adds the words the issue lists, and not tamari', () => {
    for (const w of ['rolled oat', 'soy sauce', 'shoyu', 'teriyaki', 'hoisin', 'oyster sauce', 'malt', 'malt vinegar', 'beer', 'seitan', 'panko', 'breadcrumb', 'crouton']) {
      expect(added, w).toContain(w)
    }
    expect(added).not.toContain('tamari')
    expect(added).not.toContain('oat')
    expect(new Set(added).size).toBe(added.length)
  })

  for (const f of CAUGHT) {
    it(`drops ${f}`, () => { expect(isRestrictedFood(f, after), f).toBe(true) })
  }
  for (const f of ['Rolled oats', 'Chicken in soy sauce', 'Chicken teriyaki', 'Beef in oyster sauce', 'Panko crumbed fish', 'Caesar salad with croutons']) {
    it(`${f} was kept before the migration`, () => { expect(isRestrictedFood(f, before), f).toBe(false) })
  }
  for (const f of KEPT) {
    it(`keeps ${f}`, () => { expect(isRestrictedFood(f, after), f).toBe(false) })
  }
  it('root beer beside a real beer is still caught', () => {
    expect(isRestrictedFood('Root beer and beer', after)).toBe(true)
  })
})

const canRun = !!process.env.DATABASE_URL
describe.skipIf(!canRun)('wheat oats and sauces migration against Postgres (#4647)', () => {
  const wheat = async (pool: import('pg').Pool) => (await pool.query(
    `SELECT code, synonyms FROM dietary_restrictions ORDER BY code`)).rows

  it('adds the words, removes none, and a second run changes nothing', async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const pool = getPool()
    const prev = await wheat(pool)
    await pool.query(SQL)
    const once = await wheat(pool)
    const row = once.find(r => r.code === 'wheat')!
    for (const w of prev.find(r => r.code === 'wheat')!.synonyms) expect(row.synonyms).toContain(w)
    for (const w of added) expect(row.synonyms, w).toContain(w)
    expect(row.synonyms).not.toContain('tamari')
    const res = await pool.query(SQL)
    expect(res.rowCount).toBe(0)
    expect(await wheat(pool)).toEqual(once)
    for (const r of once.filter(r => r.code !== 'wheat')) expect(r.synonyms).toEqual(prev.find(p => p.code === r.code)!.synonyms)
  })
})
