// #5279: the count script's arithmetic and the shape of its export query. Made-up numbers.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { countBatteryMax, type BatteryMaxExport } from '../tuning/battery-max-5279-entry'
import { shiftDateStr } from '../../packages/shared/src/date-utils'

const TODAY = '2026-05-20'
const day = (back: number) => shiftDateStr(TODAY, -back)
const data: BatteryMaxExport = {
  expectedMax: 180,
  cooperPeak: 0,
  today: TODAY,
  stored: Array.from({ length: 21 }, (_, i) => [day(i), 140, 60]),
  raw: [[day(5), 170]],
}

describe('battery-max-5279', () => {
  it('counts the days a raw peak raises, and how far their drain falls', () => {
    const r = countBatteryMax(data)
    // Days 0 to 4 are after the raw day. Day 5 itself keeps its stored peak.
    expect(r).toMatchObject({ daysCompared: 21, changed: 5, maximumUp: 5, maximumDown: 0 })
    expect(r.drainLower['20% or more']).toBe(5)
  })

  it('counts a lone stored day above the estimate as a lower maximum', () => {
    const stored: BatteryMaxExport['stored'] = data.stored.map((row, i) => (i === 3 ? [row[0], 200, 60] : row))
    const r = countBatteryMax({ ...data, stored, raw: [[day(3), 200]] })
    expect(r).toMatchObject({ changed: 4, maximumDown: 4 })
  })

  it('refuses an export whose params were left unset', () => {
    expect(() => countBatteryMax({ ...data, expectedMax: null as unknown as number })).toThrow(/params/)
    expect(() => countBatteryMax({ ...data, raw: [] })).toThrow(/tz/)
  })

  it('is one statement with no semicolon and no default values', () => {
    const sql = readFileSync(join(__dirname, '../tuning/battery-max-5279.sql'), 'utf8')
    expect(sql).not.toContain(';')
    expect(sql).toContain('SELECT NULL::text AS tz, NULL::int AS expected_max, NULL::int AS cooper_peak')
  })
})
