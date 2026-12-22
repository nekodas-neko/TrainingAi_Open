// #4481: the phone reads a compact "newest value per metric" instead of a year of rows. The groups it
// renders from the compact answer must equal the groups `readingGroups` gives over the full rows.
import { describe, expect, it } from 'vitest'
import {
  METRIC_GROUPS, readingGroups, measuredLatest, rowsFromMeasuredLatest, OVERVIEW_FIELDS, type MetricRow,
} from '../measured-overview'
import { shiftDateStr } from '../../../../packages/shared/src/date-utils'
import { displayBodyFat } from '../../../../packages/shared/src/health/body-fat-display'

const TODAY = '2026-12-10'
const WINDOW_FROM = '2026-12-03'
const day = (n: number) => shiftDateStr(TODAY, -n)
// What the phone does to each row before `readingGroups`: bodyFatPct is the displayed body fat.
const asScreens = (rows: MetricRow[]) =>
  rows.map(r => ({ ...r, bodyFatPct: displayBodyFat(r as never) })) as MetricRow[]
const fromFull = (rows: MetricRow[]) => readingGroups(asScreens(rows))
const fromCompact = (rows: MetricRow[]) =>
  readingGroups(asScreens(rowsFromMeasuredLatest(measuredLatest(rows, WINDOW_FROM))))

function year(): MetricRow[] {
  const rows: MetricRow[] = []
  for (let n = 0; n <= 366; n++) {
    rows.push({
      date: day(n), steps: 5000 + n, distanceKm: 4.2, restingHeartRate: 55, hrvMs: 50 + (n % 7),
      weightKg: n % 6 === 0 ? null : 80 + (n % 5) / 10,
      bodyFat: n % 6 === 0 ? null : 20 + (n % 3) / 10, bodyFatCorrected: null,
      bodyFatPct: null, waistCm: null,
    })
  }
  return rows
}

describe('compact overview over a year (#4481)', () => {
  it('renders exactly the groups the full rows do', () => {
    const rows = year()
    expect(fromCompact(rows)).toEqual(fromFull(rows))
    expect(fromFull(rows).length).toBeGreaterThan(1)
  })

  it('keeps a metric with no reading out, and the two sides agree on which', () => {
    const titles = fromCompact(year()).flatMap(g => g.readings.map(r => r.label))
    expect(titles).not.toContain('Skeletal muscle')
    expect(titles).toContain('Weight')
  })

  it('a metric whose newest row is today', () => {
    const rows = year().map(r => (r.date === TODAY ? { ...r, weightKg: 79.9 } : r))
    expect(fromCompact(rows)).toEqual(fromFull(rows))
    expect(fromCompact(rows)[0].readings.find(r => r.label === 'Weight')?.asOf).toBe(TODAY)
  })

  it('two metrics whose newest values are on different days, older than the window', () => {
    const rows = year().map(r => ({
      ...r,
      weightKg: r.date === day(20) ? 81.5 : null,
      bodyFat: r.date === day(40) ? 19.4 : null,
      bodyFatCorrected: null,
    }))
    const groups = fromCompact(rows)
    expect(groups).toEqual(fromFull(rows))
    const comp = groups.find(g => g.title === 'Body composition')!
    expect(comp.readings.map(r => [r.label, r.asOf])).toEqual([['Weight', day(20)], ['Body fat', day(40)]])
  })

  it('a null newest value with an older real one behind it', () => {
    const rows: MetricRow[] = [
      { date: day(1), weightKg: null, bodyFat: null, hrvMs: null },
      { date: day(30), weightKg: 84.2, bodyFat: 21.1, hrvMs: 48 },
      { date: day(90), weightKg: 85.0, bodyFat: 22.0, hrvMs: 40 },
    ]
    expect(fromCompact(rows)).toEqual(fromFull(rows))
    expect(fromCompact(rows)[0].readings[0].asOf).toBe(day(30))
  })

  it('shows the corrected body fat where one applies, the raw one where not', () => {
    const rows: MetricRow[] = [
      { date: day(10), bodyFat: 20, bodyFatCorrected: 22.5 },
      { date: day(20), bodyFat: 21, bodyFatCorrected: null },
      { date: day(2), bodyFat: 18, bodyFatCorrected: 19 },
    ]
    expect(fromCompact(rows)).toEqual(fromFull(rows))
    const older = measuredLatest(rows, WINDOW_FROM).older.bodyFat
    expect(older).toEqual({ value: 22.5, date: day(10) })
  })

  it('cuts the year to window rows plus at most one value per metric', () => {
    const m = measuredLatest(year(), WINDOW_FROM)
    expect(m.window.every(r => r.date >= WINDOW_FROM)).toBe(true)
    expect(Object.keys(m.older).length).toBeLessThanOrEqual(OVERVIEW_FIELDS.length)
    expect(OVERVIEW_FIELDS.length).toBe(METRIC_GROUPS.flatMap(g => g.specs).length)
    expect(JSON.stringify(m).length).toBeLessThan(20_000)
  })

  it('does not depend on the order the rows arrive in', () => {
    const rows = year()
    expect(measuredLatest([...rows].reverse(), WINDOW_FROM)).toEqual({
      ...measuredLatest(rows, WINDOW_FROM),
      window: [...measuredLatest(rows, WINDOW_FROM).window].reverse(),
    })
  })
})
