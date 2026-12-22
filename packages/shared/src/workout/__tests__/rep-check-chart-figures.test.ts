import { describe, expect, it } from 'vitest'
import { analyseRepClip } from '@trainingai/shared/workout/rep-check/analyse'
import { deepestKneeDeg, type JointSummary } from '@trainingai/shared/workout/rep-check/angles'
import { buildTrack, CLEAN_PRESS, FRAME } from './rep-check-fixtures'

const knee = (minDeg: number, coverage: number): JointSummary => ({ minDeg, maxDeg: 175, atPeakDeg: null, coverage })
const joints = (left_knee: JointSummary | null, right_knee: JointSummary | null) => ({
  left_elbow: null,
  right_elbow: null,
  left_hip: null,
  right_hip: null,
  left_knee,
  right_knee,
})

describe('rep check figures for the result screen', () => {
  it('gives the height over the whole clip, one sample per readable frame', () => {
    const track = buildTrack(CLEAN_PRESS)
    const { heights } = analyseRepClip(track, { frame: FRAME, equipment: ['barbell'] })
    expect(heights).toHaveLength(track.length)
    expect(heights[0].tMs).toBe(0)
    const values = heights.map(h => h.heightPx)
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.2 * FRAME.heightPx)
  })

  it('takes the deepest bend of the better-seen knee, and says nothing when neither was seen', () => {
    expect(deepestKneeDeg(joints(knee(120, 0.7), knee(110, 0.9)))).toBe(110)
    expect(deepestKneeDeg(joints(knee(120, 0.9), knee(110, 0.9)))).toBe(120)
    expect(deepestKneeDeg(joints(null, knee(105, 0.6)))).toBe(105)
    expect(deepestKneeDeg(joints(null, null))).toBeNull()
  })
})
