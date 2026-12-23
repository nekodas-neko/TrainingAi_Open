// The driving signal for rep detection: how high the hands (or hips, or shoulders) are in the
// picture, frame by frame, smoothed, with unreadable stretches kept honest.
//
// Pure and deterministic. Time is each frame's `tMs`; there is no clock read here.

import { median } from '@trainingai/shared/stats'
import {
  isVisible,
  pointPx,
  type FrameSize,
  type LandmarkFrame,
  type LandmarkName,
} from '@trainingai/shared/workout/rep-check/landmarks'

export type Driver = 'wrists' | 'hips' | 'shoulders'

const DRIVER_POINTS: Record<Driver, readonly [LandmarkName, LandmarkName]> = {
  wrists: ['left_wrist', 'right_wrist'],
  hips: ['left_hip', 'right_hip'],
  shoulders: ['left_shoulder', 'right_shoulder'],
}

/** A landmark below this visibility is not trusted. MediaPipe's own presence threshold default. */
export const MIN_VISIBILITY = 0.5
/** An unreadable stretch up to this long is bridged by a straight line; longer is left unread.
 *  At about 15 frames per second this is six frames. */
export const MAX_BRIDGE_MS = 400
/** Half-width of the smoothing window. About three frames at 15 fps: enough to flatten pixel jitter,
 *  not enough to round a lockout away. */
export const SMOOTH_HALF_WINDOW_MS = 120

/** Hands this share of the torso's length below the shoulders are hanging on straight arms. A squat,
 *  a bench press or a press from the shoulders keeps them far higher at the top of a rep; the lockout
 *  of a deadlift leaves them a whole arm down. */
export const HANGING_TORSO_FRACTION = 0.7

export interface UnreadStretch {
  fromMs: number
  toMs: number
}

export interface SignalSample {
  /** Index of the frame in the cleaned track. */
  index: number
  tMs: number
  /** Height in pixels, up positive. Smoothed. */
  value: number
  /** Which unbroken stretch of readable frames this sample belongs to. */
  segment: number
  /** How far the hands are above where they hang on straight arms, in this frame. Null when the wrists do
   *  not drive the signal, or the shoulders or hips cannot be seen here. */
  aboveHangPx: number | null
}

export interface DrivingSignal {
  /** The clip's frame-to-frame jitter in pixels (one standard deviation, robust to the real reps).
   *  Rep detection widens its minimum rise to a multiple of this, so a still clip's wobble is
   *  never read as reps. */
  noisePx: number
  /** Wrist heights below this are arms hanging by the sides. Null when the wrists do not drive the
   *  signal, or the shoulders and hips were never seen. */
  hangingBelowPx: number | null
  samples: SignalSample[]
  /** Stretches of the clip with no readable driving points that were too long to bridge. */
  unread: UnreadStretch[]
}

export interface SignalOptions {
  driver?: Driver
  minVisibility?: number
  maxBridgeMs?: number
  smoothHalfWindowMs?: number
}

/** Height in pixels (up positive) of the driver's two points, or null when either is unreadable. */
export function driverHeightPx(
  frame: LandmarkFrame,
  size: FrameSize,
  driver: Driver,
  minVisibility: number,
): number | null {
  const [a, b] = DRIVER_POINTS[driver]
  const pa = frame.points[a]
  const pb = frame.points[b]
  if (!isVisible(pa, minVisibility) || !isVisible(pb, minVisibility)) return null
  const ya = pointPx(pa, size).y
  const yb = pointPx(pb, size).y
  return size.heightPx - (ya + yb) / 2
}

/**
 * Jitter of the raw driving signal, in pixels. Second differences of three consecutive readable
 * frames cancel a smooth movement (a rep changes slowly from frame to frame) and keep the noise;
 * their median absolute value ignores the few frames where a rep really does turn. For independent
 * noise of spread s the second difference has spread s * sqrt(6).
 */
export function jitterPx(raw: ReadonlyArray<number | null>): number {
  const d2: number[] = []
  for (let i = 1; i + 1 < raw.length; i++) {
    const a = raw[i - 1]
    const b = raw[i]
    const c = raw[i + 1]
    if (a == null || b == null || c == null) continue
    d2.push(Math.abs(a - 2 * b + c))
  }
  const m = median(d2)
  return m == null ? 0 : (1.4826 * m) / Math.sqrt(6)
}

function hangingHeightPx(frames: readonly LandmarkFrame[], size: FrameSize, minVisibility: number): number | null {
  const heights = frames.flatMap(f => {
    const shoulders = driverHeightPx(f, size, 'shoulders', minVisibility)
    const hips = driverHeightPx(f, size, 'hips', minVisibility)
    if (shoulders == null || hips == null) return []
    // The torso's length in the picture, not its height: bent over, it lies nearly level.
    const [s1, s2, h1, h2] = [...DRIVER_POINTS.shoulders, ...DRIVER_POINTS.hips].map(n => pointPx(f.points[n]!, size))
    const torso = Math.hypot((s1.x + s2.x - h1.x - h2.x) / 2, (s1.y + s2.y - h1.y - h2.y) / 2)
    return [shoulders - HANGING_TORSO_FRACTION * torso]
  })
  return median(heights) ?? null
}

export function buildDrivingSignal(
  frames: readonly LandmarkFrame[],
  size: FrameSize,
  options: SignalOptions = {},
): DrivingSignal {
  const driver = options.driver ?? 'wrists'
  const minVis = options.minVisibility ?? MIN_VISIBILITY
  const maxBridge = options.maxBridgeMs ?? MAX_BRIDGE_MS
  const half = options.smoothHalfWindowMs ?? SMOOTH_HALF_WINDOW_MS

  const raw = frames.map(f => driverHeightPx(f, size, driver, minVis))
  const value: Array<number | null> = raw.slice()
  const segment: number[] = frames.map(() => -1)
  const unread: UnreadStretch[] = []

  const validIdx: number[] = []
  raw.forEach((v, i) => {
    if (v != null) validIdx.push(i)
  })

  let seg = 0
  for (let n = 0; n < validIdx.length; n++) {
    const b = validIdx[n]
    if (n > 0) {
      const a = validIdx[n - 1]
      const gapMs = frames[b].tMs - frames[a].tMs
      if (gapMs <= maxBridge) {
        // Short drop-out: a straight line between the two readable frames. It stays inside one
        // segment, so smoothing and rep detection see no break.
        const va = raw[a] as number
        const vb = raw[b] as number
        for (let i = a + 1; i < b; i++) {
          const u = (frames[i].tMs - frames[a].tMs) / gapMs
          value[i] = va + (vb - va) * u
          segment[i] = seg
        }
      } else {
        unread.push({ fromMs: frames[a].tMs, toMs: frames[b].tMs })
        seg += 1
      }
    }
    segment[b] = seg
  }

  const samples: SignalSample[] = []
  for (let i = 0; i < frames.length; i++) {
    const v = value[i]
    if (v == null) continue
    // Boxcar over the same segment, by time rather than by count, so uneven frame spacing is fair.
    let sum = 0
    let n = 0
    for (let j = i; j >= 0 && frames[i].tMs - frames[j].tMs <= half; j--) {
      const vj = value[j]
      if (vj != null && segment[j] === segment[i]) {
        sum += vj
        n += 1
      }
    }
    for (let j = i + 1; j < frames.length && frames[j].tMs - frames[i].tMs <= half; j++) {
      const vj = value[j]
      if (vj != null && segment[j] === segment[i]) {
        sum += vj
        n += 1
      }
    }
    const hang = driver === 'wrists' ? hangingHeightPx([frames[i]], size, minVis) : null
    const height = sum / n
    samples.push({ index: i, tMs: frames[i].tMs, value: height, segment: segment[i], aboveHangPx: hang == null ? null : height - hang })
  }

  const hangingBelowPx = driver === 'wrists' ? hangingHeightPx(frames, size, minVis) : null
  return { noisePx: jitterPx(raw), hangingBelowPx, samples, unread }
}
