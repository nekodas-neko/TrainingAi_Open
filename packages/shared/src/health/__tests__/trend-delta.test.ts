import { describe, expect, it } from 'vitest'
import { weekOverWeekChange } from '../trend-delta'

describe('weekOverWeekChange', () => {
  const week = (v: number) => Array<number>(7).fill(v)
  it('is null without today or a first week', () => {
    expect(weekOverWeekChange([])).toBeNull()
    expect(weekOverWeekChange([...week(10), ...week(10), null])).toBeNull()
    expect(weekOverWeekChange([...Array(7).fill(null), 5])).toBeNull()
  })
  it('reports a rise against the first-week average', () => {
    expect(weekOverWeekChange([...week(100), ...week(100), 104])).toEqual({
      direction: 'up', amount: 4, text: '▲ 4 vs last week',
    })
  })
  it('reports a fall', () => {
    expect(weekOverWeekChange([...week(100), 97])).toMatchObject({ direction: 'down', amount: 3, text: '▼ 3 vs last week' })
  })
  it('reports no change when it rounds to zero', () => {
    expect(weekOverWeekChange([...week(100), 100.4])).toEqual({
      direction: 'same', amount: 0, text: '— same as last week',
    })
  })
})

describe('weekOverWeekChange on a day-total metric (#4328)', () => {
  const week = (v: number) => Array<number>(7).fill(v)
  // 14 days, oldest first: the last is today, 09:00, a fraction of a day.
  it('leaves out today\'s partial value: 1,800 steps at 9 am is not a drop', () => {
    const series = [...week(9000), ...week(9000).slice(0, 6), 9200, 1800]
    expect(weekOverWeekChange(series)).toMatchObject({ direction: 'down', amount: 7200 })
    expect(weekOverWeekChange(series, { partialLastDay: true })).toMatchObject({ direction: 'up', amount: 200 })
  })
  it('compares yesterday with the first seven days, and is null when yesterday is empty', () => {
    expect(weekOverWeekChange([...week(100), ...week(100).slice(0, 6), null, 5], { partialLastDay: true })).toBeNull()
    expect(weekOverWeekChange([...week(100), 0, 0, 0, 0, 0, 0, 97, 3], { partialLastDay: true })).toMatchObject({ direction: 'down', amount: 3 })
  })
})

describe('trendCue (#4328)', () => {
  it('a rise is good, a fall bad, same neither', async () => {
    const { trendCue } = await import('../trend-delta')
    expect([trendCue('up'), trendCue('down'), trendCue('same')]).toEqual(['good', 'bad', 'same'])
  })
  it('resting heart rate swaps them: a rising RHR is bad', async () => {
    const { trendCue } = await import('../trend-delta')
    expect([trendCue('up', true), trendCue('down', true), trendCue('same', true)]).toEqual(['bad', 'good', 'same'])
  })
})

describe('weekOverWeekChange precision and unit (#4416)', () => {
  const week = (v: number) => Array<number>(7).fill(v)
  it('without options the output is exactly what it was', () => {
    expect(weekOverWeekChange([...week(1.5), 1.1])).toEqual({ direction: 'same', amount: 0, text: '— same as last week' })
    expect(weekOverWeekChange([...week(1.5), 0.9])).toEqual({ direction: 'down', amount: 1, text: '▼ 1 vs last week' })
    expect(weekOverWeekChange([...week(9000), 8500])).toEqual({ direction: 'down', amount: 500, text: '▼ 500 vs last week' })
  })
  it('a 0.4 g/kg drop is not "same as last week" at one decimal', () => {
    expect(weekOverWeekChange([...week(1.5), 1.1], { decimals: 1, unit: 'g/kg' })).toEqual({
      direction: 'down', amount: 0.4, text: '▼ 0.4 g/kg vs last week',
    })
  })
  it('a unit alone keeps whole numbers', () => {
    expect(weekOverWeekChange([...week(9000), 8500], { unit: 'ml' })?.text).toBe('▼ 500 ml vs last week')
  })
  it('a change that rounds to zero at the asked precision is still "same"', () => {
    expect(weekOverWeekChange([...week(1.5), 1.54], { decimals: 1, unit: 'g/kg' })?.direction).toBe('same')
  })
  it('a change that rounds up to 1 keeps its decimal', () => {
    expect(weekOverWeekChange([...week(1.5), 0.54], { decimals: 1, unit: 'g/kg' })?.text).toBe('▼ 1.0 g/kg vs last week')
    expect(weekOverWeekChange([...week(1.5), 0.54])?.text).toBe('▼ 1 vs last week')
  })
  it('a change of exactly 1 uses the singular unit when one is given', () => {
    expect(weekOverWeekChange([...week(9000), 9001], { unit: 'steps', unitSingular: 'step' })?.text).toBe('▲ 1 step vs last week')
    expect(weekOverWeekChange([...week(9000), 9002], { unit: 'steps', unitSingular: 'step' })?.text).toBe('▲ 2 steps vs last week')
    expect(weekOverWeekChange([...week(9000), 9001], { unit: 'steps' })?.text).toBe('▲ 1 steps vs last week')
  })
})
