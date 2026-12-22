// Joint angles and the wrist path for one rep (plan sections 5.1 and 5.3).
//
// Angles are `atan2` over three points, computed in PIXEL space: normalised coordinates are
// squashed by the picture's aspect ratio, which bends every angle that is not horizontal or
// vertical. An angle needs all three of its points visible; a point the model cannot see makes the
// angle "not measurable", never a confident number (plan section 5.4).
//
// The path is the wrists. On a barbell the hands do not move on the bar, so the midpoint of the two
// wrists is the bar; on dumbbells each wrist is its own path. No bar or plate is ever detected.

import {
  isVisible,
  pointPx,
  type FrameSize,
  type LandmarkFrame,
  type LandmarkName,
  type PixelPoint,
} from '@trainingai/shared/workout/rep-check/landmarks'
import type { PathMode } from '@trainingai/shared/workout/rep-check/profile'
import { MIN_VISIBILITY } from '@trainingai/shared/workout/rep-check/signal'

export type JointName =
  | 'left_elbow'
  | 'right_elbow'
  | 'left_hip'
  | 'right_hip'
  | 'left_knee'
  | 'right_knee'

/** The three points of each angle, with the joint itself in the middle. */
export const JOINT_POINTS: Record<JointName, readonly [LandmarkName, LandmarkName, LandmarkName]> = {
  left_elbow: ['left_shoulder', 'left_elbow', 'left_wrist'],
  right_elbow: ['right_shoulder', 'right_elbow', 'right_wrist'],
  left_hip: ['left_shoulder', 'left_hip', 'left_knee'],
  right_hip: ['right_shoulder', 'right_hip', 'right_knee'],
  left_knee: ['left_hip', 'left_knee', 'left_ankle'],
  right_knee: ['right_hip', 'right_knee', 'right_ankle'],
}

/** A joint is reported for a rep only if it was measurable in at least this share of the rep's
 *  frames. Below that it is "not measurable". */
export const MIN_JOINT_COVERAGE = 0.6

/** The angle at `b` between the lines to `a` and `c`, in degrees, 0 to 180. Null when a point sits
 *  on the joint, which has no direction. */
export function angleDeg(a: PixelPoint, b: PixelPoint, c: PixelPoint): number | null {
  const ux = a.x - b.x
  const uy = a.y - b.y
  const vx = c.x - b.x
  const vy = c.y - b.y
  if ((ux === 0 && uy === 0) || (vx === 0 && vy === 0)) return null
  const cross = ux * vy - uy * vx
  const dot = ux * vx + uy * vy
  return Math.abs((Math.atan2(cross, dot) * 180) / Math.PI)
}

export function jointAnglesAt(
  frame: LandmarkFrame,
  size: FrameSize,
  minVisibility = MIN_VISIBILITY,
): Record<JointName, number | null> {
  const out = {} as Record<JointName, number | null>
  for (const joint of Object.keys(JOINT_POINTS) as JointName[]) {
    const [a, b, c] = JOINT_POINTS[joint].map(n => frame.points[n])
    out[joint] =
      isVisible(a, minVisibility) && isVisible(b, minVisibility) && isVisible(c, minVisibility)
        ? angleDeg(pointPx(a, size), pointPx(b, size), pointPx(c, size))
        : null
  }
  return out
}

export interface JointSummary {
  minDeg: number
  maxDeg: number
  /** The angle in the frame nearest the top of the rep, or null if that frame could not measure it. */
  atPeakDeg: number | null
  /** Share of the rep's frames in which the joint was measurable. */
  coverage: number
}

export interface RepWindow {
  startMs: number
  endMs: number
  peakMs: number
}

/** Each joint over one rep. A joint seen in too few frames is null: not measurable. */
export function repJointAngles(
  frames: readonly LandmarkFrame[],
  size: FrameSize,
  window: RepWindow,
  minVisibility = MIN_VISIBILITY,
): Record<JointName, JointSummary | null> {
  const inRep = frames.filter(f => f.tMs >= window.startMs && f.tMs <= window.endMs)
  const nearestPeak = inRep.reduce<LandmarkFrame | null>(
    (best, f) =>
      best == null || Math.abs(f.tMs - window.peakMs) < Math.abs(best.tMs - window.peakMs) ? f : best,
    null,
  )
  const series = inRep.map(f => ({ f, angles: jointAnglesAt(f, size, minVisibility) }))
  const peakAngles = series.find(s => s.f === nearestPeak)?.angles

  const out = {} as Record<JointName, JointSummary | null>
  for (const joint of Object.keys(JOINT_POINTS) as JointName[]) {
    const values = series.map(s => s.angles[joint]).filter((v): v is number => v != null)
    const coverage = inRep.length === 0 ? 0 : values.length / inRep.length
    out[joint] =
      values.length === 0 || coverage < MIN_JOINT_COVERAGE
        ? null
        : {
            minDeg: Math.min(...values),
            maxDeg: Math.max(...values),
            atPeakDeg: peakAngles?.[joint] ?? null,
            coverage,
          }
  }
  return out
}

/**
 * The knee angle at the deepest bend of one rep: the smallest angle of the knee the camera saw in more of
 * the rep (side-on, the far knee is often hidden behind the near one). Null when neither knee was measurable.
 */
export function deepestKneeDeg(joints: Record<JointName, JointSummary | null>): number | null {
  const { left_knee: left, right_knee: right } = joints
  if (left == null || right == null) return (left ?? right)?.minDeg ?? null
  return right.coverage > left.coverage ? right.minDeg : left.minDeg
}

export interface PathPoint {
  tMs: number
  /** Pixels in the picture, y down as in the picture. */
  x: number
  y: number
}

export interface WristPath {
  points: PathPoint[]
  /** Side to side extent of the path in pixels: how far it strayed from a straight vertical line. */
  widthPx: number
  /** Length along the path in pixels. */
  lengthPx: number
  coverage: number
}

function pathOf(points: PathPoint[], frameCount: number): WristPath | null {
  const coverage = frameCount === 0 ? 0 : points.length / frameCount
  if (points.length < 2 || coverage < MIN_JOINT_COVERAGE) return null
  const xs = points.map(p => p.x)
  let lengthPx = 0
  for (let i = 1; i < points.length; i++) {
    lengthPx += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  }
  return { points, widthPx: Math.max(...xs) - Math.min(...xs), lengthPx, coverage }
}

export interface RepPaths {
  mode: PathMode
  midpoint: WristPath | null
  left: WristPath | null
  right: WristPath | null
  /** The single number the drift score reads: the midpoint path's width, the mean of the two
   *  wrists' widths for dumbbells, null when there is no path to read. */
  driftPx: number | null
}

export function repPaths(
  frames: readonly LandmarkFrame[],
  size: FrameSize,
  window: Pick<RepWindow, 'startMs' | 'endMs'>,
  mode: PathMode,
  minVisibility = MIN_VISIBILITY,
): RepPaths {
  const none: RepPaths = { mode, midpoint: null, left: null, right: null, driftPx: null }
  if (mode === 'none') return none
  const inRep = frames.filter(f => f.tMs >= window.startMs && f.tMs <= window.endMs)
  const mid: PathPoint[] = []
  const left: PathPoint[] = []
  const right: PathPoint[] = []
  for (const f of inRep) {
    const l = f.points.left_wrist
    const r = f.points.right_wrist
    const lOk = isVisible(l, minVisibility)
    const rOk = isVisible(r, minVisibility)
    if (lOk) left.push({ tMs: f.tMs, ...pointPx(l, size) })
    if (rOk) right.push({ tMs: f.tMs, ...pointPx(r, size) })
    if (lOk && rOk) {
      const pl = pointPx(l, size)
      const pr = pointPx(r, size)
      mid.push({ tMs: f.tMs, x: (pl.x + pr.x) / 2, y: (pl.y + pr.y) / 2 })
    }
  }
  if (mode === 'wrist_midpoint') {
    const midpoint = pathOf(mid, inRep.length)
    return { ...none, midpoint, driftPx: midpoint?.widthPx ?? null }
  }
  const l = pathOf(left, inRep.length)
  const r = pathOf(right, inRep.length)
  return { ...none, left: l, right: r, driftPx: l && r ? (l.widthPx + r.widthPx) / 2 : null }
}
