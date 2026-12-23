// Rep detection as signal processing (plan section 5.2): peaks and troughs of the smoothed driving
// signal, found with a hysteresis band, then kept only if they are big enough and slow enough to be
// a rep. A rep is a movement and its return: trough, peak, trough for a lift that starts at the
// bottom (a press from the shoulders, a deadlift), or peak, trough, peak for one that starts at the
// top (a squat, a bench press). Which one is decided once per clip from the signal (`chooseReading`),
// never from a lift's name.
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
/** A rep's two ends are at the same height when they differ by no more than this share of its range. */
export const MATCHED_ENDS_FRACTION = 0.35
/** The hands rest clearly longer at one end than the other only when the pause there is this many
 *  times as long, and longer by at least this much. */
export const CLEAR_REST_RATIO = 2
export const CLEAR_REST_MS = 300
/** A pause at the bottom this much longer than the pause at the top says reps rest at the bottom. */
export const REST_MARGIN_MS = 150

export interface TurningPoint {
  kind: 'peak' | 'trough'
  /** Position in `DrivingSignal.samples`. */
  sampleIndex: number
  tMs: number
  value: number
}

/** Where a clip's reps start and end. */
export type RepStart = 'bottom' | 'top'

export interface DetectedRep {
  startsAt: RepStart
  /** The turning point the rep starts at: a trough or a peak, as `startsAt` says. */
  from: TurningPoint
  /** The bottom the hands rise from. */
  bottom: TurningPoint
  /** The top that rise reaches. */
  peak: TurningPoint
  /** The turning point the rep ends at, the same kind as `from`. */
  to: TurningPoint
  /** Travel from the bottom to the top (between the two outer turns, the shorter leg), in pixels,
   *  so a rep is only credited with the range it travelled both ways. */
  rangePx: number
  /** False when a stretch nobody could read lies inside the rep. */
  readable: boolean
  /** When the hands leave where the rep starts: the start of the movement. */
  startMs: number
  /** When the hands are back there: the end of the movement. */
  endMs: number
  /** When the hands leave the bottom on the way up, when that way up is over, and how far they
   *  travelled between the two: what speed is measured from. */
  riseStartMs: number
  riseEndMs: number
  risePx: number
  /** When the hands reached the bottom they rise from, or null when the clip began there and so
   *  nothing says how long they had been waiting. */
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
): { turning: TurningPoint[]; dir: 1 | -1 | 0; ext: number; openingPeak: TurningPoint | null } {
  const turning: TurningPoint[] = []
  /** A first peak found with no rise into it: the clip itself may have opened on the way down. */
  let openingPeak: TurningPoint | null = null
  if (samples.length === 0) return { turning, dir: 0, ext: 0, openingPeak }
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
        openingPeak = tp('peak', hi)
        turning.push(openingPeak)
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
  return { turning, dir, ext, openingPeak }
}

function overlapsUnread(fromMs: number, toMs: number, unread: readonly UnreadStretch[]): boolean {
  return unread.some(u => u.fromMs < toMs && u.toMs > fromMs)
}

export function detectReps(signal: DrivingSignal, options: DetectionOptions): Detection {
  const { samples } = signal
  const none: Detection = { bandPx: 0, reps: [], turning: [], skipped: [], incompleteTail: null }
  if (!(options.minRangePx > 0)) return none
  const threshold = Math.max(options.minRangePx, NOISE_BAND_FACTOR * signal.noisePx)
  const minRepMs = options.minRepMs ?? MIN_REP_MS
  if (!(threshold > 0)) return none
  const found = turningPoints(samples, threshold)
  const read = (startsAt: RepStart) => readReps(signal, found, threshold, minRepMs, startsAt)
  return chooseReading(signal, found.turning, read('bottom'), read('top'))
}

/** The reps of the clip read as starting at the bottom or at the top. */
function readReps(
  signal: DrivingSignal,
  found: ReturnType<typeof turningPoints>,
  threshold: number,
  minRepMs: number,
  startsAt: RepStart,
): Detection {
  const { samples, unread } = signal
  const { dir, ext, openingPeak } = found
  const outer: TurningPoint['kind'] = startsAt === 'bottom' ? 'trough' : 'peak'
  const inner: TurningPoint['kind'] = startsAt === 'bottom' ? 'peak' : 'trough'
  /** 1 when a rep's ends are below its middle, -1 when above. */
  const sign = startsAt === 'bottom' ? 1 : -1
  const turning = found.turning.slice()
  let incompleteTail: Detection['incompleteTail'] = null
  /** The end of the last rep made up from the clip's last samples. */
  let closedByClipEnd: TurningPoint | null = null

  // End of the clip. A movement out with no return is a partial rep. A return that has come most of
  // the way back closes the last rep; one cut short does not.
  const last = turning[turning.length - 1]
  if (last && samples.length > 0) {
    const endMs = samples[samples.length - 1].tMs
    if (last.kind === outer && dir === sign) {
      // Left the end of a rep and never turned back.
      incompleteTail = { fromMs: last.tMs, toMs: endMs, kind: 'no_return' }
    } else if (last.kind === inner && dir === -sign) {
      const prev = turning[turning.length - 2]
      const out = prev ? sign * (last.value - prev.value) : 0
      const closing: TurningPoint = {
        kind: outer,
        sampleIndex: ext,
        tMs: samples[ext].tMs,
        value: samples[ext].value,
      }
      if (prev && prev.kind === outer && sign * (last.value - closing.value) >= END_RETURN_FRACTION * out) {
        turning.push(closing)
        closedByClipEnd = closing
      } else {
        incompleteTail = { fromMs: (prev ?? last).tMs, toMs: endMs, kind: 'no_return' }
      }
    }
  }

  // Candidate reps: an end, the middle and the next end.
  interface Candidate {
    a: TurningPoint
    b: TurningPoint
    c: TurningPoint
  }
  const candidates: Candidate[] = []
  for (let k = 0; k + 2 < turning.length; k++) {
    const [a, b, c] = [turning[k], turning[k + 1], turning[k + 2]]
    if (a.kind !== outer || b.kind !== inner || c.kind !== outer) continue
    candidates.push({ a, b, c })
    k += 1 // the end turn starts the next rep, and is looked at again on the next pass
  }

  const rangeOf = ({ a, b, c }: Candidate) => Math.min(sign * (b.value - a.value), sign * (b.value - c.value))
  const ranges = candidates.map(rangeOf)
  const typical = median(ranges)
  const smallest = ranges.length > 0 ? Math.min(...ranges) : 0
  const bandPx = typical == null ? 0 : Math.min(BAND_FRACTION * typical, 0.25 * smallest)

  // A last rep closed only by the clip's end must really have come back (within the band of where it
  // started). Short of that the hands were still moving: the rep has no end, so it is reported as
  // partial and left out, never counted with a cut range.
  if (closedByClipEnd) {
    const cut = candidates[candidates.length - 1]
    if (cut && cut.c === closedByClipEnd && sign * (cut.c.value - cut.a.value) > bandPx) {
      candidates.pop()
      incompleteTail = { fromMs: cut.a.tMs, toMs: samples[samples.length - 1].tMs, kind: 'partial_return' }
    }
  }
  // The same at the other end: a first top with no rise into it is real only if the clip opened on a
  // rest and the hands were as high there as where they came back to.
  const first = candidates[0]
  if (first && first.a === openingPeak) {
    const midway = first.a.sampleIndex === 0 && !startsAtRest(samples, threshold)
    if (midway || first.c.value - first.a.value > bandPx) candidates.shift()
  }

  const reps: DetectedRep[] = []
  const skipped: SkippedCycle[] = []
  for (const candidate of candidates) {
    const { a, b, c } = candidate
    const startMs = leaveLevel(samples, a, b, bandPx)
    const endMs = reachLevel(samples, b, c, bandPx)
    const readable = !overlapsUnread(a.tMs, c.tMs, unread)
    // A rep over an unread stretch is reported as unreadable, never dropped as too fast: the jump
    // across the gap says nothing about its pace.
    if (readable && endMs - startMs < minRepMs) {
      skipped.push({ fromMs: a.tMs, toMs: c.tMs, reason: 'too_fast' })
      continue
    }
    const shared = { startsAt, from: a, to: c, rangePx: rangeOf(candidate), readable, startMs, endMs }
    reps.push(
      startsAt === 'bottom'
        ? {
            ...shared,
            bottom: a,
            peak: b,
            riseStartMs: startMs,
            riseEndMs: b.tMs,
            risePx: b.value - (a.value + bandPx),
            bottomStartMs: arriveAtBottom(samples, a, bandPx),
          }
        : {
            ...shared,
            bottom: b,
            peak: c,
            riseStartMs: leaveLevel(samples, b, c, bandPx),
            // Not the peak's own time: that is wherever the noise put it in the rest at the top.
            riseEndMs: endMs,
            risePx: c.value - bandPx - (b.value + bandPx),
            bottomStartMs: reachLevel(samples, a, b, bandPx),
          },
    )
  }

  return { bandPx, reps, turning, skipped, incompleteTail }
}

/** Reps whose two ends are at about the same height, as a lift's are. */
function matchedReps(detection: Detection): number {
  return detection.reps.filter(r => Math.abs(r.to.value - r.from.value) <= MATCHED_ENDS_FRACTION * r.rangePx).length
}

/** The typical pause at the tops and at the bottoms between the clip's ends, or null with none. */
function pauses(samples: readonly SignalSample[], turning: readonly TurningPoint[]) {
  const swing = median(turning.slice(1).map((t, i) => Math.abs(t.value - turning[i].value))) ?? 0
  const band = BAND_FRACTION * swing
  const still = (at: TurningPoint, i: number) =>
    samples[i] != null &&
    samples[i].segment === samples[at.sampleIndex].segment &&
    Math.abs(samples[i].value - at.value) <= band
  const pauseMs = (at: TurningPoint) => {
    let from = at.sampleIndex
    let to = at.sampleIndex
    while (still(at, from - 1)) from -= 1
    while (still(at, to + 1)) to += 1
    return samples[to].tMs - samples[from].tMs
  }
  const between = turning.slice(1, -1)
  return {
    top: median(between.filter(t => t.kind === 'peak').map(pauseMs)),
    bottom: median(between.filter(t => t.kind === 'trough').map(pauseMs)),
  }
}

/**
 * Whether the clip's reps run from the bottom or from the top.
 *
 * Hands that hang by the sides even at the top of a rep are a pull from the floor, which starts at
 * the bottom: reaching down to the bar and standing up after would otherwise read as one more rep.
 *
 * Otherwise wrist height cannot say which a single movement and return is, so two things are asked.
 * First, which reading gives more reps that end at the height they began: a set read from the wrong
 * end loses one, and reaching up to the bar or letting go of it does not end where it began. Second,
 * where the hands pause between reps: a lifter waits where a rep starts. Reading from the top needs
 * more matched reps and no longer pause at the bottom, or as many and a clearly longer pause at the
 * top. Anything weaker keeps the bottom reading.
 */
function chooseReading(
  { samples, hangingBelowPx }: DrivingSignal,
  turning: readonly TurningPoint[],
  fromBottom: Detection,
  fromTop: Detection,
): Detection {
  const up = matchedReps(fromBottom)
  const down = matchedReps(fromTop)
  if (down === 0 || down < up) return fromBottom
  const topHeight = median(fromTop.reps.map(r => r.peak.value))
  if (hangingBelowPx != null && topHeight != null && topHeight < hangingBelowPx) return fromBottom
  // Arms straight down at the bottoms between reps: a curl, a row or a pull from the floor, which start
  // there. Picking the weight up and setting it down would otherwise add one more matched rep read from the
  // top. The first turn may be the pick-up itself, so it does not count. No squat or bench press hangs there.
  const atBottoms = median(turning.slice(1).flatMap(t => (t.kind === 'trough' ? samples[t.sampleIndex].aboveHangPx ?? [] : [])))
  if (atBottoms != null && atBottoms < 0) return fromBottom
  const { top, bottom } = pauses(samples, turning)
  const both = top != null && bottom != null
  if (down > up) return both && bottom - top > REST_MARGIN_MS ? fromBottom : fromTop
  const restsAtTop = both && top >= CLEAR_REST_RATIO * bottom && top - bottom >= CLEAR_REST_MS
  // A tie may move where the reps are cut, never take one away.
  return restsAtTop && fromTop.reps.length >= fromBottom.reps.length ? fromTop : fromBottom
}

/** Time the signal crosses `level` between two samples, by a straight line. */
function crossingMs(from: SignalSample, to: SignalSample, level: number): number {
  const span = to.value - from.value
  if (span === 0) return to.tMs
  const u = (level - from.value) / span
  return from.tMs + (to.tMs - from.tMs) * Math.min(1, Math.max(0, u))
}

/** First time after the turn at `from` that the signal has left its band, heading for `to`. */
function leaveLevel(
  samples: readonly SignalSample[],
  from: TurningPoint,
  to: TurningPoint,
  band: number,
): number {
  const sign = to.value > from.value ? 1 : -1
  const level = from.value + sign * band
  for (let i = from.sampleIndex + 1; i <= to.sampleIndex; i++) {
    if (sign * (samples[i].value - level) > 0) return crossingMs(samples[i - 1], samples[i], level)
  }
  return to.tMs
}

/** First time after the turn at `from` that the signal is inside the band of the turn at `to`. */
function reachLevel(
  samples: readonly SignalSample[],
  from: TurningPoint,
  to: TurningPoint,
  band: number,
): number {
  const sign = from.value > to.value ? 1 : -1
  const level = to.value + sign * band
  for (let i = to.sampleIndex; i > from.sampleIndex; i--) {
    if (sign * (samples[i].value - level) > 0) return crossingMs(samples[i + 1], samples[i], level)
  }
  return to.tMs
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
