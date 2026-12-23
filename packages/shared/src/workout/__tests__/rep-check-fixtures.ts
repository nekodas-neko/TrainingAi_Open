// Made-up landmark tracks for the rep check tests. Everything here is invented: a stick figure whose
// wrists follow a synthetic bar path, with seeded noise. Not a test file itself (no `.test.`).
import {
  LANDMARK_NAMES,
  type FrameSize,
  type LandmarkFrame,
  type LandmarkName,
  type LandmarkTrack,
} from '@trainingai/shared/workout/rep-check/landmarks'

export const FRAME: FrameSize = { widthPx: 1080, heightPx: 1920 }

/** Small deterministic PRNG so noisy fixtures are the same on every run. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const smooth = (u: number) => {
  const c = Math.min(1, Math.max(0, u))
  return c * c * (3 - 2 * c)
}

export type FixtureShape = 'press' | 'sine'

/** 0 at the rack / rest, 1 at the top. A press has a small dip below rest, a drive, a held top,
 *  a slower lowering, then rest. `sine` is a plain up and back. */
export function shapeAt(shape: FixtureShape, phase: number): number {
  if (shape === 'sine') return (1 - Math.cos(2 * Math.PI * phase)) / 2
  if (phase < 0.1) return -0.06 * Math.sin((Math.PI * phase) / 0.1)
  if (phase < 0.3) return smooth((phase - 0.1) / 0.2)
  if (phase < 0.45) return 1
  if (phase < 0.85) return 1 - smooth((phase - 0.45) / 0.4)
  return 0
}

export interface RepSpec {
  periodMs: number
  /** Travel of the wrists as a fraction of frame height. */
  rangeFrac: number
  /** Sideways bulge of the path as a fraction of frame width (0 = straight up and down). */
  driftFrac?: number
}

export interface TrackSpec {
  shape?: FixtureShape
  fps?: number
  leadMs?: number
  tailMs?: number
  reps: RepSpec[]
  /** Stop this far (0..1) through one extra rep after the listed ones, so the clip ends mid-rep. */
  partialRep?: RepSpec & { fraction: number }
  /** Wrist noise, in fractions of the frame. */
  noise?: number
  seed?: number
  /** Time ranges (ms) where the wrists drop out of sight. */
  hiddenWrists?: Array<[number, number]>
  /** Time ranges (ms) where the knees drop out of sight. */
  hiddenKnees?: Array<[number, number]>
  /** Height of the wrists at rest, as a fraction of frame height from the bottom. */
  restHeight?: number
}

function inRanges(t: number, ranges: Array<[number, number]> | undefined): boolean {
  return !!ranges?.some(([a, b]) => t >= a && t <= b)
}

/** One stretch of a drawn path: over `ms`, the wrists move to `to` (height above rest, as a share of
 *  the frame) from wherever the stretch before left them. The same `to` twice is a hold. */
export type Stretch = [ms: number, to: number]

export interface PathSpec extends Pick<TrackSpec, 'fps' | 'noise' | 'seed' | 'hiddenWrists' | 'restHeight'> {
  from: number
  stretches: Stretch[]
}

export function buildPathTrack(spec: PathSpec): LandmarkTrack {
  const total = spec.stretches.reduce((sum, [ms]) => sum + ms, 0)
  return drawFrames(spec, total, t => {
    let start = 0
    let level = spec.from
    for (const [ms, to] of spec.stretches) {
      if (t < start + ms) return { lift: level + (to - level) * smooth((t - start) / ms), bulge: 0 }
      start += ms
      level = to
    }
    return { lift: level, bulge: 0 }
  })
}

export function buildTrack(spec: TrackSpec): LandmarkTrack {
  const shape = spec.shape ?? 'press'
  const fps = spec.fps ?? 15
  const lead = spec.leadMs ?? 800
  const tail = spec.tailMs ?? 800
  const windows: Array<RepSpec & { start: number; end: number }> = []
  let cursor = lead
  for (const r of spec.reps) {
    windows.push({ ...r, start: cursor, end: cursor + r.periodMs })
    cursor += r.periodMs
  }
  let endMs = cursor + tail
  if (spec.partialRep) {
    const p = spec.partialRep
    windows.push({ ...p, start: cursor, end: cursor + p.periodMs })
    endMs = cursor + p.periodMs * p.fraction
  }

  return drawFrames(spec, endMs, t => {
    let lift = 0
    let bulge = 0
    for (const w of windows) {
      if (t >= w.start && t < w.end) {
        const phase = (t - w.start) / w.periodMs
        lift = shapeAt(shape, phase) * w.rangeFrac
        bulge = (w.driftFrac ?? 0) * Math.sin(Math.PI * phase)
      }
    }
    return { lift, bulge }
  })
}

function drawFrames(
  spec: Pick<TrackSpec, 'fps' | 'noise' | 'seed' | 'hiddenWrists' | 'hiddenKnees' | 'restHeight'>,
  endMs: number,
  at: (t: number) => { lift: number; bulge: number },
): LandmarkTrack {
  const fps = spec.fps ?? 15
  const noise = spec.noise ?? 0
  const rand = seededRandom(spec.seed ?? 1)
  const rest = spec.restHeight ?? 0.55
  const gauss = () => (rand() + rand() + rand() - 1.5) * 2 // roughly unit spread

  const frames: LandmarkFrame[] = []
  const count = Math.floor((endMs / 1000) * fps)
  for (let i = 0; i <= count; i++) {
    const t = Math.round((i * 1000) / fps)
    const { lift, bulge } = at(t)
    const wristY = 1 - (rest + lift) + gauss() * noise
    const wristXL = 0.42 + bulge + gauss() * noise
    const wristXR = 0.58 + bulge + gauss() * noise
    const wristsHidden = inRanges(t, spec.hiddenWrists)
    const kneesHidden = inRanges(t, spec.hiddenKnees)

    const base: Record<string, [number, number]> = {
      nose: [0.5, 0.2],
      left_shoulder: [0.4, 0.3],
      right_shoulder: [0.6, 0.3],
      left_elbow: [0.4, (0.3 + wristY) / 2],
      right_elbow: [0.6, (0.3 + wristY) / 2],
      left_wrist: [wristXL, wristY],
      right_wrist: [wristXR, wristY + gauss() * noise],
      left_hip: [0.43, 0.55],
      right_hip: [0.57, 0.55],
      left_knee: [0.43, 0.72],
      right_knee: [0.57, 0.72],
      left_ankle: [0.43, 0.9],
      right_ankle: [0.57, 0.9],
    }
    const points = {} as LandmarkFrame['points']
    for (const name of LANDMARK_NAMES as readonly LandmarkName[]) {
      const [x, y] = base[name] ?? [0.5, 0.5]
      const hidden =
        (wristsHidden && (name === 'left_wrist' || name === 'right_wrist')) ||
        (kneesHidden && (name === 'left_knee' || name === 'right_knee'))
      points[name] = { x, y, visibility: hidden ? 0.05 : 0.98 }
    }
    frames.push({ tMs: t, points })
  }
  return frames
}

/** Three evenly paced, evenly sized press reps. The reference clean set. */
export const CLEAN_PRESS: TrackSpec = {
  shape: 'press',
  reps: [
    { periodMs: 3000, rangeFrac: 0.3 },
    { periodMs: 3000, rangeFrac: 0.3 },
    { periodMs: 3000, rangeFrac: 0.3 },
  ],
}
