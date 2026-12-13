// #4674: "oatcake" is a closed compound the whole word `oat` cannot see, and "dry ginger ale" is a soft drink
// the `ginger ale` exclusion did not clear.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRestrictedFood, foodRestrictions } from '../restricted-foods'

const FILE = '202612131114_allergy_oatcake_synonym.sql'
const SQL = readFileSync(join(process.cwd(), 'lib/data/postgres/migrations', FILE), 'utf8')
const added = (() => {
  const m = SQL.match(/\('wheat',\s+'(\[[^\]]*\])'::jsonb\)/)
  return m ? (JSON.parse(m[1]) as string[]) : []
})()

const wheat = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: ['flour', ...added] }])
const wheatDrink = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: ['flour', ...added], wholeWords: ['ale', 'lager', 'oat'] }])
const peanut = foodRestrictions([{ severity: 'allergy', label: 'Peanut', synonyms: ['peanut'] }])

describe('oatcake synonym migration (#4674)', () => {
  it('adds exactly oatcake to the wheat synonyms, add-only and idempotent', () => {
    expect(added).toEqual(['oatcake'])
    expect(SQL).toMatch(/NOT jsonb_exists\(d\.synonyms, w\)/)
    expect(SQL).not.toMatch(/\bDELETE\b|\bDROP\b/i)
  })
  for (const f of ['Oatcake', 'Oatcakes', 'Oatcakes with cheese']) {
    it(`wheat drops ${f}`, () => { expect(isRestrictedFood(f, wheat), f).toBe(true) })
  }
  it('a wheat list without it kept oatcakes (the gap)', () => {
    expect(isRestrictedFood('Oatcakes', foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: ['flour'] }]))).toBe(false)
  })
})

describe('dry ginger ale (#4674)', () => {
  for (const f of ['Dry ginger ale', 'Canada Dry Ginger Ale', 'Ginger ale']) {
    it(`wheat keeps ${f}`, () => { expect(isRestrictedFood(f, wheatDrink), f).toBe(false) })
  }
  it('still drops ginger ale beside a real beer', () => {
    expect(isRestrictedFood('Dry ginger ale and lager', foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', wholeWords: ['lager'] }]))).toBe(true)
  })
  it('"dry" opens nothing else', () => {
    expect(isRestrictedFood('Dry roasted peanuts', peanut)).toBe(true)
    const w = foodRestrictions([{ severity: 'allergy', label: 'Wheat / gluten', synonyms: ['flour'], wholeWords: ['ale', 'lager'] }])
    expect(isRestrictedFood('Dry ale', w)).toBe(true)
    expect(isRestrictedFood('Dry lager', w)).toBe(true)
    expect(isRestrictedFood('Dry flour mix', w)).toBe(true)
  })
})
