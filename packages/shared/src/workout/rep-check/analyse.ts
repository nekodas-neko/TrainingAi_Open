// The rep check: one landmark track in, one analysis out.
//
// Pure and deterministic: no model call, no clock, no I/O. Time comes from each frame's `tMs`.
// Nothing here reads or changes a score, plan or existing screen.

import {
  cleanTrack,
  type FrameSize,
  type KnownLength,
  type LandmarkTrack,
} from '@trainingai/shared/workout/rep-check/landmarks'
import { profileFor, type RepCheckProfile, type RepShape } from '@trainingai/shared/workout/rep-check/profile'
import {
  buildDrivingSignal,
  MIN_VISIBILITY,
  type Driver,
  type UnreadStretch,
} from '@trainingai/shared/workout/rep-check/signal'
import {
  detectReps,
  MIN_RANGE_FRAC_OF_HEIGHT,
  type Detection,
  type SkippedCycle,
} from '@trainingai/shared/workout/rep-check/detect'
import { repPhases, type RepPhase } from '@trainingai/shared/workout/rep-check/phases'
import {
  repJointAngles,
  repPaths,
  type JointName,
  type JointSummary,
  type RepPaths,
} from '@trainingai/shared/workout/rep-check/angles'
import {
  scoreAgainstBest,
  type RepMeasure,
  type RepScore,
} from '@trainingai/shared/workout/rep-check/scores'
import { metersPerPixel, toMeters, upSpeeds } from '@trainingai/shared/workout/rep-check/scale'

export interface RepCheckOptions {
  /** The picture's size in pixels. Angles and distances need it. */
  frame: FrameSize
  /** The logged equipment tags of the exercise (`exercise_library.equipment`). */
  equipment: readonly string[]
  /** The movement the phases are named for. Defaults to the generic up and down. */
  shape?: RepShape
  /** What drives rep detection. Defaults to the wrists, which hold the load on every lift. */
  driver?: Driver
  /** A length the caller measured in the picture. Without it no figure is given in metres. */
  knownLength?: KnownLength | null
  /** Smallest rise that counts, as a share of the picture height. */
  minRangeFrac?: number
  minVisibility?: number
}

export interface SpeedFigure {
  pxPerS: number
  /** This rep over the best rep's: 1 is the same, 0.9 is 10% slower. Null with nothing to compare. */
  relativeToBest: number | null
  /** Only with a known length; otherwise null. */
  metersPerS: number | null
}

export interface RepAnalysis {
  /** 1-based position among the detected reps. */
  number: number
  /** False when a stretch nobody could read lies inside the rep: it carries no numbers. */
  readable: boolean
  startMs: number
  endMs: number
  durationMs: number
  phases: RepPhase[] | null
  rangePx: number | null
  rangeM: number | null
  joints: Record<JointName, JointSummary | null> | null
  paths: RepPaths | null
  driftM: number | null
  speed: { meanUp: SpeedFigure; peakUp: SpeedFigure } | null
  score: RepScore | null
}

export interface RepCheckResult {
  profile: RepCheckProfile
  frameCount: number
  durationMs: number
  reps: RepAnalysis[]
  readableRepCount: number
  unreadableRepCount: number
  /** Index into `reps` of the best rep, or null with fewer than two readable reps. */
  bestRepIndex: number | null
  compared: boolean
  unread: UnreadStretch[]
  skipped: SkippedCycle[]
  /** The smoothed height of what drove detection, frame by frame, for drawing the clip. Pixels, up positive;
   *  a new `segment` starts after a stretch nobody could read. */
  heights: { tMs: number; heightPx: number; segment: number }[]
  /** The clip ends part-way through a rep. It is not counted. */
  incompleteTail: Detection['incompleteTail']
  noClearReps: boolean
  /** Metres per pixel, or null when no known length was given. */
  metersPerPixel: number | null
}

export function analyseRepClip(track: LandmarkTrack, options: RepCheckOptions): RepCheckResult {
  const { frame: size } = options
  const profile = profileFor(options.equipment, options.shape)
  const minVisibility = options.minVisibility ?? MIN_VISIBILITY
  const mPerPx = metersPerPixel(options.knownLength)

  const frames = cleanTrack(track)
  const signal = buildDrivingSignal(frames, size, { driver: options.driver, minVisibility })
  const detection = detectReps(signal, {
    minRangePx: (options.minRangeFrac ?? MIN_RANGE_FRAC_OF_HEIGHT) * size.heightPx,
  })

  // First pass: what each rep measured, so the best rep can be chosen across the clip.
  const measured = detection.reps.map(rep => {
    if (!rep.readable) return null
    const paths = repPaths(frames, size, rep, profile.path, minVisibility)
    const measure: RepMeasure = {
      rangePx: rep.rangePx,
      durationMs: rep.endMs - rep.startMs,
      driftPx: paths.driftPx,
    }
    return { rep, paths, measure, speeds: upSpeeds(signal.samples, rep.startMs, rep.peak.tMs, rep.peak.value - (rep.startTrough.value + detection.bandPx)) }
  })
  const relative = scoreAgainstBest(measured.map(m => m?.measure ?? null))
  const bestSpeeds = relative.bestIndex == null ? null : measured[relative.bestIndex]?.speeds ?? null

  const figure = (value: number, best: number | undefined): SpeedFigure => ({
    pxPerS: value,
    relativeToBest: relative.compared && best != null && best > 0 ? value / best : null,
    metersPerS: toMeters(value, mPerPx),
  })

  const reps: RepAnalysis[] = detection.reps.map((rep, i) => {
    const m = measured[i]
    const base = {
      number: i + 1,
      startMs: rep.startMs,
      endMs: rep.endMs,
      durationMs: rep.endMs - rep.startMs,
    }
    if (m == null) {
      return {
        ...base,
        readable: false,
        phases: null,
        rangePx: null,
        rangeM: null,
        joints: null,
        paths: null,
        driftM: null,
        speed: null,
        score: null,
      }
    }
    return {
      ...base,
      readable: true,
      phases: repPhases(rep, signal.samples, detection.bandPx, profile.shape),
      rangePx: rep.rangePx,
      rangeM: toMeters(rep.rangePx, mPerPx),
      joints: repJointAngles(frames, size, { startMs: rep.startMs, endMs: rep.endMs, peakMs: rep.peak.tMs }, minVisibility),
      paths: m.paths,
      driftM: toMeters(m.paths.driftPx, mPerPx),
      speed: m.speeds
        ? {
            meanUp: figure(m.speeds.meanPxPerS, bestSpeeds?.meanPxPerS),
            peakUp: figure(m.speeds.peakPxPerS, bestSpeeds?.peakPxPerS),
          }
        : null,
      score: relative.scores[i],
    }
  })

  const readableRepCount = reps.filter(r => r.readable).length
  return {
    profile,
    frameCount: frames.length,
    durationMs: frames.length > 0 ? frames[frames.length - 1].tMs - frames[0].tMs : 0,
    reps,
    readableRepCount,
    unreadableRepCount: reps.length - readableRepCount,
    bestRepIndex: relative.bestIndex,
    compared: relative.compared,
    unread: signal.unread,
    skipped: detection.skipped,
    heights: signal.samples.map(s => ({ tMs: s.tMs, heightPx: s.value, segment: s.segment })),
    incompleteTail: detection.incompleteTail,
    noClearReps: reps.length === 0,
    metersPerPixel: mPerPx,
  }
}
