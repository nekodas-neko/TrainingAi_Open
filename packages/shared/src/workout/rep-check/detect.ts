// Rep detection as signal processing (plan section 5.2): peaks and troughs of the smoothed driving
// signal, found with a hysteresis band, then kept only if they are big enough and slow enough to be
// a rep. A rep is trough, peak, trough: a rise and a return.
//
// The rule that matters most: this never invents a rep. A rise that never returns is reported as an
// incomplete tail; a rep that crosses a stretch nobody could read is reported as unreadable and
// given no numbers; anything too small or too fast is dropped and named.

import { median } from '@trainingai/shared/stats'
import type { DrivingSignal, SignalSample, UnreadStretch } from '@trainingai/shared/workout/rep-check/signal'

/** The smallest rise that counts, as a fraction of the picture's height. The hysteresis band. */
export const MIN_RANGE_FRAC_OF_HEIGHT = 0.06
/** The minimum rise is also at least this many times the clip's own jitter (`DrivingSignal.noisePx`),
 *  so a still clip's wobble stays under the band at any camera noise. Found on made-up tracks: 3 invents reps
 *  in still clips, 8 loses reps of a slow lift with an 8% range at 1% jitter; 5 does neither (tests cover both). */
export const NOISE_BAND_FACTOR = 5
/** The shortest a full rep can take. Anything quicker is jitter or a bounce, not a rep. */
export const MIN_REP_MS = 600
/** A clip that ends on a descent counts the last rep only if it came back this far. */
export const END_RETURN_FRACTION = 0.85
/** A clip's first sample is a real bottom only if the hands are still this long, within this share
 *  of the minimum range. */
export const START_REST_MS = 150
export const START_REST_FRACTION = 0.25

export interface TurningPoint {
  kind: 'peak' | 'trough'
  /** Position in `DrivingSignal.samples`. */
  sampleIndex: number
  tMs: number
  value: number
}

export interface DetectedRep {
  startTrough: TurningPoint
  peak: TurningPoint
  endTrough: TurningPoint
  /** Rise from the higher of the two troughs to the peak, in pixels: the shorter leg, so a rep
   *  is only credited with the range it travelled both ways. */
  rangePx: number
  /** False when a stretch nobody could read lies inside the rep. */
  readable: boolean
  /** When the hands leave the bottom: the start of the movement. */
  startMs: number
  /** When the hands are back at the bottom: the end of the movement. */
  endMs: number
  /** When the hands first reached the bottom before this rep, or null when the clip began there
   *  and so nothing says how long they had been waiting. */
  bottomStartMs: number | null
}

export type SkipReason = 'too_fast'

export interface SkippedCycle {
  fromMs: number
  toMs: number
  reason: SkipReason
}

export interface DetectionOptions {
  /** Minimum rise in pixels (the floor: a noisy clip raises it, see `NOISE_BAND_FACTOR`). */
  minRangePx: number
  minRepMs?: number
}

/** The bottom and top bands are this fraction of the clip's typical rep range wide. */
export const BAND_FRACTION = 0.1

export interface Detection {
  /** Width in pixels of the bottom and top bands used to time the reps. */
  bandPx: number
  reps: DetectedRep[]
  turning: TurningPoint[]
  skipped: SkippedCycle[]
  /** The clip ends part-way through a rep (a rise with no return, or a descent cut short). */
  /** `no_return`: a rise the clip ended before it came back. `partial_return`: the hands came most of
   *  the way down but not back to the bottom, so the rep has no real end. Neither is counted. */
  incompleteTail: { fromMs: number; toMs: number; kind: 'no_return' | 'partial_return' } | null
}

/** True when the signal holds still for the first moments of the clip, so its first sample is a
 *  real bottom and not a point caught part-way up. */
function startsAtRest(samples: readonly SignalSample[], threshold: number): boolean {
  const t0 = samples[0].tMs
  const window = samples.filter(x => x.tMs - t0 <= START_REST_MS)
  return window.length >= 2 && window.every(x => Math.abs(x.value - samples[0].value) <= START_REST_FRACTION * threshold)
}

function turningPoints(
  samples: readonly SignalSample[],
  threshold: number,
): { turning: TurningPoint[]; dir: 1 | -1 | 0; ext: number } {
  const turning: TurningPoint[] = []
  if (samples.length === 0) return { turning, dir: 0, ext: 0 }
  const tp = (kind: TurningPoint['kind'], i: number): TurningPoint => ({
    kind,
    sampleIndex: i,
    tMs: samples[i].tMs,
    value: samples[i].value,
  })

  let dir: 1 | -1 | 0 = 0
  let ext = 0
  let lo = 0
  let hi = 0
  for (let i = 1; i < samples.length; i++) {
    const v = samples[i].value
    if (dir === 0) {
      if (v < samples[lo].value) lo = i
      if (v > samples[hi].value) hi = i
      if (v - samples[lo].value >= threshold) {
        // A clip that opens already rising has no known bottom: its first sample is not one. The
        // rise is dropped (no trough), so the cut-off rep is never counted.
        if (lo !== 0 || startsAtRest(samples, threshold)) turning.push(tp('trough', lo))
        dir = 1
        ext = i
      } else if (samples[hi].value - v >= threshold) {
        turning.push(tp('peak', hi))
        dir = -1
        ext = i
      }
    } else if (dir === 1) {
      if (v > samples[ext].value) ext = i
      else if (samples[ext].value - v >= threshold) {
        turning.push(tp('peak', ext))
        dir = -1
        ext = i
      }
    } else {
      if (v < samples[ext].value) ext = i
      else if (v - samples[ext].value >= threshold) {
        turning.push(tp('trough', ext))
        dir = 1
        ext = i
      }
    }
  }
  return { turning, dir, ext }
}

function overlapsUnread(fromMs: number, toMs: number, unread: readonly UnreadStretch[]): boolean {
  return unread.some(u => u.fromMs < toMs && u.toMs > fromMs)
}

export function detectReps(signal: DrivingSignal, options: DetectionOptions): Detection {
  const { samples, unread } = signal
  if (!(options.minRangePx > 0)) return { bandPx: 0, reps: [], turning: [], skipped: [], incompleteTail: null }
  const threshold = Math.max(options.minRangePx, NOISE_BAND_FACTOR * signal.noisePx)
  const minRepMs = options.minRepMs ?? MIN_REP_MS
  if (!(threshold > 0)) return { bandPx: 0, reps: [], turning: [], skipped: [], incompleteTail: null }
  const { turning: found, dir, ext } = turningPoints(samples, threshold)
  const turning = found.slice()
  let incompleteTail: Detection['incompleteTail'] = null
  /** The trough made up from the clip's last samples, when the last rep is closed by the clip's end. */
  let closedByClipEnd: TurningPoint | null = null

  // End of the clip. A rise with no return is a partial rep. A descent that has come most of the
  // way back closes the last rep; one cut short does not.
  const last = turning[turning.length - 1]
  if (last && samples.length > 0) {
    const endMs = samples[samples.length - 1].tMs
    if (last.kind === 'trough' && dir === 1) {
      incompleteTail = { fromMs: last.tMs, toMs: endMs, kind: 'no_return' }
    } else if (last.kind === 'peak' && dir === -1) {
      const prev = turning[turning.length - 2]
      const rise = prev ? last.value - prev.value : 0
      const closing: TurningPoint = {
        kind: 'trough',
        sampleIndex: ext,
        tMs: samples[ext].tMs,
        value: samples[ext].value,
      }
      if (prev && prev.kind === 'trough' && last.value - closing.value >= END_RETURN_FRACTION * rise) {
        turning.push(closing)
        closedByClipEnd = closing
      } else {
        incompleteTail = { fromMs: (prev ?? last).tMs, toMs: endMs, kind: 'no_return' }
      }
    }
  }

  // Candidate reps: a trough, a peak and the next trough.
  interface Candidate {
    a: TurningPoint
    b: TurningPoint
    c: TurningPoint
  }
  const candidates: Candidate[] = []
  for (let k = 0; k + 2 < turning.length; k++) {
    const [a, b, c] = [turning[k], turning[k + 1], turning[k + 2]]
    if (a.kind !== 'trough' || b.kind !== 'peak' || c.kind !== 'trough') continue
    candidates.push({ a, b, c })
    k += 1 // the end trough starts the next rep, and is looked at again on the next pass
  }

  const ranges = candidates.map(({ a, b, c }) => b.value - Math.max(a.value, c.value))
  const typical = median(ranges)
  const smallest = ranges.length > 0 ? Math.min(...ranges) : 0
  const bandPx = typical == null ? 0 : Math.min(BAND_FRACTION * typical, 0.25 * smallest)

  // A last rep closed only by the clip's end must really have come back to the bottom (within the
  // band of where it started). Short of that the hands were still coming down: the rep has no end,
  // so it is reported as partial and left out, never counted with a cut range.
  if (closedByClipEnd) {
    const cut = candidates[candidates.length - 1]
    if (cut && cut.c === closedByClipEnd && closedByClipEnd.value - cut.a.value > bandPx) {
      candidates.pop()
      incompleteTail = { fromMs: cut.a.tMs, toMs: samples[samples.length - 1].tMs, kind: 'partial_return' }
    }
  }

  const reps: DetectedRep[] = []
  const skipped: SkippedCycle[] = []
  for (const { a, b, c } of candidates) {
    const startMs = leaveBottom(samples, a, b, bandPx)
    const endMs = reachBottom(samples, b, c, bandPx)
    const readable = !overlapsUnread(a.tMs, c.tMs, unread)
    // A rep over an unread stretch is reported as unreadable, never dropped as too fast: the jump
    // across the gap says nothing about its pace.
    if (readable && endMs - startMs < minRepMs) {
      skipped.push({ fromMs: a.tMs, toMs: c.tMs, reason: 'too_fast' })
      continue
    }
    reps.push({
      startTrough: a,
      peak: b,
      endTrough: c,
      rangePx: b.value - Math.max(a.value, c.value),
      readable,
      startMs,
      endMs,
      bottomStartMs: arriveAtBottom(samples, a, bandPx),
    })
  }

  return { bandPx, reps, turning, skipped, incompleteTail }
}

/** Time the signal crosses `level` between two samples, by a straight line. */
function crossingMs(from: SignalSample, to: SignalSample, level: number): number {
  const span = to.value - from.value
  if (span === 0) return to.tMs
  const u = (level - from.value) / span
  return from.tMs + (to.tMs - from.tMs) * Math.min(1, Math.max(0, u))
}

/** First time after the start trough that the signal is above the bottom band. */
function leaveBottom(
  samples: readonly SignalSample[],
  trough: TurningPoint,
  peak: TurningPoint,
  band: number,
): number {
  const level = trough.value + band
  for (let i = trough.sampleIndex + 1; i <= peak.sampleIndex; i++) {
    if (samples[i].value > level) return crossingMs(samples[i - 1], samples[i], level)
  }
  return peak.tMs
}

/** First time after the peak that the signal is back inside the bottom band of the end trough. */
function reachBottom(
  samples: readonly SignalSample[],
  peak: TurningPoint,
  trough: TurningPoint,
  band: number,
): number {
  const level = trough.value + band
  for (let i = trough.sampleIndex; i > peak.sampleIndex; i--) {
    if (samples[i].value > level) return crossingMs(samples[i + 1], samples[i], level)
  }
  return trough.tMs
}

/** When the signal last came down into the bottom band before this trough, or null when it was
 *  already there at the start of its readable stretch. */
function arriveAtBottom(
  samples: readonly SignalSample[],
  trough: TurningPoint,
  band: number,
): number | null {
  const level = trough.value + band
  const segment = samples[trough.sampleIndex].segment
  for (let i = trough.sampleIndex - 1; i >= 0 && samples[i].segment === segment; i--) {
    if (samples[i].value > level) return crossingMs(samples[i], samples[i + 1], level)
  }
  return null
}
