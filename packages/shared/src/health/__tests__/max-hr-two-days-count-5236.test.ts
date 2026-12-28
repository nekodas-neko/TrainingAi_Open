// #5236: the count the Orchestrator runs on real data. Made-up readings.
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect } from 'vitest'
import { countTwoDayRule, type MaxHrExport } from '../../../../../scripts/tuning/max-hr-two-days-5236-entry'

describe('countTwoDayRule', () => {
  // Expected 180, resting 60: moderate starts at 108 with a ceiling of 180, at 120 with one of 210.
  const data: MaxHrExport = {
    expectedMax: 180, restingHr: 60, cooperPeak: 0,
    rows: [
      ['2030-03-04', 210, 40, 200],
      ['2030-03-05', 110, 90, 400],
      ['2030-03-06', 115, 20, 90],
      ['2030-03-07', 115, 5, 30],
      ['2030-03-07', 130, 200, 900],
    ],
  }

  it('reports counts only', () => {
    expect(countTwoDayRule(data)).toEqual({
      daysOverExpected: 1, maximumChanges: true, daysGainingAtLeast1: 2, daysGainingAtLeast5: 1,
    })
  })

  it('moves nothing once a second day is over the expected maximum', () => {
    expect(countTwoDayRule({ ...data, rows: [...data.rows, ['2030-03-08', 210, 5, 25]] })).toEqual({
      daysOverExpected: 2, maximumChanges: false, daysGainingAtLeast1: 0, daysGainingAtLeast5: 0,
    })
  })

  it('refuses an export whose params were not set', () => {
    for (const unset of [{ expectedMax: null }, { restingHr: null }, { cooperPeak: null }, { rows: [] }]) {
      expect(() => countTwoDayRule({ ...data, ...unset } as MaxHrExport)).toThrow()
    }
  })

  it('has SQL the db-query route accepts: one statement', () => {
    const sql = readFileSync(join(process.cwd(), 'scripts/tuning/max-hr-two-days-5236.sql'), 'utf8')
    expect(sql.replace(/;\s*$/, '')).not.toContain(';')
  })
})
