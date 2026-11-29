import { describe, it, expect } from 'vitest'
import { firstCrossingSec } from '../hr-analysis'

const at = (sec: number, bpm: number) => ({ timestamp: new Date(sec * 1000), bpm })

describe('firstCrossingSec', () => {
  const readings = [at(0, 150), at(10, 140), at(20, 118), at(30, 100)]
  it('returns the seconds to the first reading at or below the threshold, after the start', () => {
    expect(firstCrossingSec(readings, 0, 60_000, 120)).toEqual({ sec: 20, hadData: true })
  })
  it('reports a populated window that never crossed as censored, not unknown', () => {
    expect(firstCrossingSec(readings, 0, 15_000, 120)).toEqual({ sec: null, hadData: true })
  })
  it('reports an empty window as unknown', () => {
    expect(firstCrossingSec(readings, 40_000, 60_000, 120)).toEqual({ sec: null, hadData: false })
  })
})
