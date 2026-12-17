// Joint angles (atan2 over three points) and the wrist path of a rep.
import { describe, it, expect } from 'vitest'
import { cleanTrack, type LandmarkFrame } from '@trainingai/shared/workout/rep-check/landmarks'
import {
  angleDeg,
  jointAnglesAt,
  repJointAngles,
  repPaths,
} from '@trainingai/shared/workout/rep-check/angles'
import { buildTrack, CLEAN_PRESS, FRAME } from './rep-check-fixtures'

const px = (x: number, y: number) => ({ x, y })

describe('angleDeg', () => {
  it('is 90 for a right-angle corner and 180 for a straight line', () => {
    expect(angleDeg(px(0, 10), px(0, 0), px(10, 0))).toBeCloseTo(90, 6)
    expect(angleDeg(px(-5, 0), px(0, 0), px(5, 0))).toBeCloseTo(180, 6)
  })

  it('does not depend on which arm of the angle comes first', () => {
    expect(angleDeg(px(10, 0), px(0, 0), px(0, 10))).toBeCloseTo(90, 6)
    expect(angleDeg(px(3, 4), px(0, 0), px(-4, 3))).toBeCloseTo(90, 6)
  })

  it('is null when a point sits on the joint, which has no direction', () => {
    expect(angleDeg(px(1, 1), px(1, 1), px(5, 5))).toBeNull()
  })
})

describe('jointAnglesAt', () => {
  const frame = cleanTrack(buildTrack({ ...CLEAN_PRESS, leadMs: 0 }))[0]

  it('reads a straight arm and leg in the fixture as about 180 degrees', () => {
    const a = jointAnglesAt(frame, FRAME)
    expect(a.left_elbow).toBeGreaterThan(170)
    expect(a.left_knee).toBeGreaterThan(170)
  })

  it('measures in pixels, not normalised units: a corner that is square in the picture reads 90', () => {
    const f: LandmarkFrame = JSON.parse(JSON.stringify(frame))
    // Shoulder straight above the elbow, wrist straight to the side: 90 in pixels. In normalised
    // units the same points would read ~ 2.3 degrees off, because the picture is 9:16.
    f.points.left_shoulder = { x: 0.5, y: 0.3, visibility: 1 }
    f.points.left_elbow = { x: 0.5, y: 0.5, visibility: 1 }
    f.points.left_wrist = { x: 0.7, y: 0.5, visibility: 1 }
    expect(jointAnglesAt(f, FRAME).left_elbow).toBeCloseTo(90, 6)
  })

  it('says not measurable when any of the three points is hidden', () => {
    const f: LandmarkFrame = JSON.parse(JSON.stringify(frame))
    f.points.left_knee.visibility = 0.1
    const a = jointAnglesAt(f, FRAME)
    expect(a.left_knee).toBeNull()
    expect(a.left_hip).toBeNull() // the knee is one of the hip's three points
    expect(a.right_knee).not.toBeNull()
  })
})

describe('per-rep joint summary and wrist path', () => {
  const frames = cleanTrack(buildTrack(CLEAN_PRESS))
  const window = { startMs: 3800, endMs: 5800, peakMs: 4800 }

  it('summarises a joint over the rep with its range and its angle at the top', () => {
    const s = repJointAngles(frames, FRAME, window)
    const e = s.left_elbow!
    expect(e.maxDeg).toBeGreaterThan(170) // arm straight at the start of the rep
    expect(e.minDeg).toBeLessThan(e.maxDeg) // and it moves through the rep
    expect(e.atPeakDeg).not.toBeNull()
    expect(e.atPeakDeg!).toBeGreaterThanOrEqual(e.minDeg)
    expect(e.atPeakDeg!).toBeLessThanOrEqual(e.maxDeg)
    expect(s.left_elbow?.coverage).toBe(1)
  })

  it('reports a joint as not measurable when most of the rep hides it', () => {
    const hidden = cleanTrack(buildTrack({ ...CLEAN_PRESS, hiddenKnees: [[3900, 5700]] }))
    const s = repJointAngles(hidden, FRAME, window)
    expect(s.left_knee).toBeNull()
    expect(s.left_elbow).not.toBeNull()
  })

  it('still reports a joint that is hidden for only a short part of the rep', () => {
    const brief = cleanTrack(buildTrack({ ...CLEAN_PRESS, hiddenKnees: [[3900, 4200]] }))
    expect(repJointAngles(brief, FRAME, window).left_knee).not.toBeNull()
  })

  it('draws a bar path from the wrist midpoint, wider when the path bulges sideways', () => {
    const straight = repPaths(frames, FRAME, window, 'wrist_midpoint')
    const bulgy = repPaths(
      cleanTrack(buildTrack({ ...CLEAN_PRESS, reps: CLEAN_PRESS.reps.map(r => ({ ...r, driftFrac: 0.03 })) })),
      FRAME,
      window,
      'wrist_midpoint',
    )
    expect(straight.midpoint?.widthPx).toBeLessThan(2)
    // 3% of a 1080 px frame is about 32 px.
    expect(bulgy.midpoint?.widthPx).toBeGreaterThan(25)
    expect(bulgy.midpoint?.widthPx).toBeLessThan(40)
    expect(bulgy.driftPx).toBe(bulgy.midpoint?.widthPx)
  })

  it('midpoint is halfway between the two wrists', () => {
    const p = repPaths(frames, FRAME, window, 'wrist_midpoint').midpoint!.points[0]
    const f = frames.find(fr => fr.tMs === p.tMs)!
    expect(p.x).toBeCloseTo(((f.points.left_wrist.x + f.points.right_wrist.x) / 2) * FRAME.widthPx, 6)
    expect(p.y).toBeCloseTo(((f.points.left_wrist.y + f.points.right_wrist.y) / 2) * FRAME.heightPx, 6)
  })

  it('gives two paths for dumbbells and none for a machine', () => {
    const two = repPaths(frames, FRAME, window, 'each_wrist')
    expect(two.left).not.toBeNull()
    expect(two.right).not.toBeNull()
    expect(two.midpoint).toBeNull()
    const none = repPaths(frames, FRAME, window, 'none')
    expect(none).toMatchObject({ midpoint: null, left: null, right: null, driftPx: null })
  })

  it('gives no path, and no drift, when the wrists are hidden for most of the rep', () => {
    const hidden = cleanTrack(buildTrack({ ...CLEAN_PRESS, hiddenWrists: [[3900, 5700]] }))
    const p = repPaths(hidden, FRAME, window, 'wrist_midpoint')
    expect(p.midpoint).toBeNull()
    expect(p.driftPx).toBeNull()
  })
})
