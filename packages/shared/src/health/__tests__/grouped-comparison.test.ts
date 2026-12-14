import { describe, it, expect } from 'vitest'
import { groupedComparison, type GroupedRow } from '@trainingai/shared/health/grouped-comparison'
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation'

type G = 'a' | 'b'
type M = 'x' | 'y'
const row = (group: G, x: number | null, y?: number | null): GroupedRow<G, M> => ({ group, values: { x, y } })
const many = (group: G, n: number, x: number | null): GroupedRow<G, M>[] => Array.from({ length: n }, () => row(group, x))

describe('groupedComparison', () => {
  it('uses the same floor as the correlation buckets', () => {
    expect(MIN_GROUP_N).toBe(5)
  })

  it('withholds a group of 4 and shows a group of 5, each with its count', () => {
    const out = groupedComparison([...many('a', 4, 10), ...many('b', 5, 20)], ['a', 'b'], ['x'])
    expect(out[0]).toEqual({ group: 'a', days: 4, enough: false, metrics: { x: { n: 4, mean: null } } })
    expect(out[1]).toEqual({ group: 'b', days: 5, enough: true, metrics: { x: { n: 5, mean: 20 } } })
  })

  it('returns every named group, empty for empty input', () => {
    const out = groupedComparison<G, M>([], ['a', 'b'], ['x', 'y'])
    expect(out.map((g) => [g.group, g.days, g.enough])).toEqual([['a', 0, false], ['b', 0, false]])
    expect(out[0].metrics).toEqual({ x: { n: 0, mean: null }, y: { n: 0, mean: null } })
  })

  it('a group whose values are all missing has days but no figure', () => {
    const out = groupedComparison([...many('a', 6, null)], ['a'], ['x'])
    expect(out[0]).toEqual({ group: 'a', days: 6, enough: true, metrics: { x: { n: 0, mean: null } } })
  })

  it('withholds one figure recorded on too few of an otherwise full group', () => {
    const rows = [...Array.from({ length: 6 }, (_, i) => row('a', 10, i < 4 ? 70 : null))]
    const out = groupedComparison(rows, ['a'], ['x', 'y'])
    expect(out[0].metrics.x).toEqual({ n: 6, mean: 10 })
    expect(out[0].metrics.y).toEqual({ n: 4, mean: null })
  })

  it('ignores non-finite values and rows in an unnamed group', () => {
    const rows = [...many('a', 5, 2), row('a', Number.NaN), row('a', Infinity), ...many('b', 9, 1)]
    const out = groupedComparison(rows, ['a'], ['x'])
    expect(out).toHaveLength(1)
    expect(out[0].days).toBe(7)
    expect(out[0].metrics.x).toEqual({ n: 5, mean: 2 })
  })
})
