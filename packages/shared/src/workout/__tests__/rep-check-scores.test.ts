// Scores are relative to the best rep in the same clip and say nothing against a standard.
import { describe, it, expect } from 'vitest'
import { scoreAgainstBest, type RepMeasure } from '@trainingai/shared/workout/rep-check/scores'

const rep = (rangePx: number, durationMs: number, driftPx: number | null = 10): RepMeasure => ({
  rangePx,
  durationMs,
  driftPx,
})

describe('scoring against the best rep', () => {
  it('gives the best rep 100 on everything and picks it by range', () => {
    const r = scoreAgainstBest([rep(500, 2000), rep(600, 2200), rep(550, 2100)])
    expect(r.bestIndex).toBe(1)
    expect(r.compared).toBe(true)
    expect(r.scores[1]).toMatchObject({ range: 100, tempo: 100, path: 100, overall: 100, isBest: true })
    expect(r.scores[0]?.isBest).toBe(false)
  })

  it('scores a shorter rep by how much shorter it was', () => {
    const r = scoreAgainstBest([rep(600, 2000), rep(540, 2000)])
    expect(r.scores[1]?.range).toBe(90)
    expect(r.scores[1]?.labels.range).toBe('10% shorter range than your best rep')
  })

  it('scores pace by the gap either way, and words it as slower or faster', () => {
    const r = scoreAgainstBest([rep(600, 2000), rep(590, 2400), rep(590, 1600)])
    expect(r.scores[1]?.tempo).toBe(80)
    expect(r.scores[1]?.labels.tempo).toBe('20% slower than your best rep')
    expect(r.scores[2]?.tempo).toBe(80)
    expect(r.scores[2]?.labels.tempo).toBe('20% faster than your best rep')
  })

  it('calls a pace within 5% the same pace', () => {
    const r = scoreAgainstBest([rep(600, 2000), rep(600, 2080)])
    expect(r.scores[1]?.labels.tempo).toBe('Same pace as your best rep')
  })

  it('scores a wider path lower, and treats two near-straight paths as the same', () => {
    const wide = scoreAgainstBest([rep(600, 2000, 5), rep(590, 2000, 60)])
    expect(wide.scores[1]?.path).toBeLessThan(40)
    expect(wide.scores[1]?.labels.path).toMatch(/wider than your best rep$/)
    const straight = scoreAgainstBest([rep(600, 2000, 1), rep(590, 2000, 3)])
    expect(straight.scores[1]?.labels.path).toBe('Same path as your best rep')
  })

  it('never says same path for a path that scores well under 100', () => {
    // best has no drift; the other strays exactly the slack (2% of 600 = 12 px).
    const r = scoreAgainstBest([rep(600, 2000, 0), rep(590, 2000, 40)])
    const s = r.scores[1]!
    expect(s.path).toBeLessThan(95)
    expect(s.labels.path).not.toBe('Same path as your best rep')
    const near = scoreAgainstBest([rep(600, 2000, 0), rep(590, 2000, 12)]).scores[1]!
    expect(near.path).toBe(100)
    expect(near.labels.path).toBe('Same path as your best rep')
  })

  it('never lets a straighter path score above 100', () => {
    const r = scoreAgainstBest([rep(600, 2000, 40), rep(590, 2000, 2)])
    expect(r.scores[1]?.path).toBe(100)
  })

  it('breaks a tie in range by the narrower path, then by the earlier rep', () => {
    expect(scoreAgainstBest([rep(600, 2000, 30), rep(600, 2000, 10)]).bestIndex).toBe(1)
    expect(scoreAgainstBest([rep(600, 2000, 10), rep(600, 2000, 10)]).bestIndex).toBe(0)
  })

  it('leaves the path out, and averages the rest, when there is no path to read', () => {
    const r = scoreAgainstBest([rep(600, 2000, null), rep(540, 2000, null)])
    expect(r.scores[1]?.path).toBeNull()
    expect(r.scores[1]?.labels.path).toBeNull()
    expect(r.scores[1]?.overall).toBe(Math.round((90 + 100) / 2))
  })

  it('skips an unreadable rep: it neither scores nor decides the best', () => {
    const r = scoreAgainstBest([rep(500, 2000), null, rep(600, 2000)])
    expect(r.scores[1]).toBeNull()
    expect(r.bestIndex).toBe(2)
  })

  it('scores nothing with fewer than two readable reps, since there is nothing to compare', () => {
    expect(scoreAgainstBest([rep(600, 2000)])).toEqual({ bestIndex: null, compared: false, scores: [null] })
    expect(scoreAgainstBest([rep(600, 2000), null])).toMatchObject({ compared: false, scores: [null, null] })
    expect(scoreAgainstBest([])).toMatchObject({ compared: false, scores: [] })
  })

  it('keeps every score between 0 and 100', () => {
    const r = scoreAgainstBest([rep(600, 1000, 0), rep(60, 9000, 500)])
    for (const s of r.scores) {
      for (const v of [s?.range, s?.tempo, s?.path, s?.overall]) {
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(100)
      }
    }
  })

  it('never uses a verdict or a medical word in a label', () => {
    const r = scoreAgainstBest([rep(600, 2000, 5), rep(300, 4000, 90), rep(590, 1500, 40), rep(600, 2000, 5)])
    const banned = /\b(good|bad|great|poor|wrong|right|correct|perfect|safe|unsafe|danger|risk|injur|pain|hurt|strain|medical)/i
    for (const s of r.scores) {
      for (const label of Object.values(s?.labels ?? {})) {
        if (label != null) expect(label).not.toMatch(banned)
      }
    }
  })

  it('is deterministic and does not change its input', () => {
    const input = [rep(500, 2000), rep(600, 2200)]
    const before = JSON.stringify(input)
    expect(scoreAgainstBest(input)).toEqual(scoreAgainstBest(input))
    expect(JSON.stringify(input)).toBe(before)
  })
})
