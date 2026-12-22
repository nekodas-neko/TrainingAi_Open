// Speed, and the one rule about units: metres only from a length the caller measured.
//
// Pixels become metres only through a known length in the picture, a standard 45 cm plate seen
// face-on measured in pixels. Without one there is no scale and the metre figure is null: speeds
// are only ever shown relative to the lifter's own best rep (the scale cancels in a ratio). This
// module never supplies a default, a typical body size or a guess.

import type { KnownLength } from '@trainingai/shared/workout/rep-check/landmarks'
import type { SignalSample } from '@trainingai/shared/workout/rep-check/signal'

/** A reference shorter than this is a mis-measure, not a plate. */
const MIN_REFERENCE_PX = 10

/** Metres per pixel from a measured reference, or null when there is none or it is not usable. */
export function metersPerPixel(known: KnownLength | null | undefined): number | null {
  if (known == null) return null
  const { lengthPx, lengthM } = known
  if (!Number.isFinite(lengthPx) || !Number.isFinite(lengthM)) return null
  if (lengthPx < MIN_REFERENCE_PX || lengthM <= 0) return null
  return lengthM / lengthPx
}

export function toMeters(px: number | null, mPerPx: number | null): number | null {
  return px == null || mPerPx == null ? null : px * mPerPx
}

export interface UpSpeeds {
  /** Range over the time from leaving the bottom to the top. Pixels per second. */
  meanPxPerS: number
  /** The fastest rise between two neighbouring samples. Pixels per second. */
  peakPxPerS: number
}

/** How fast the hands rose on the way up. Null when the rise took no measurable time. */
export function upSpeeds(
  samples: readonly SignalSample[],
  startMs: number,
  peakMs: number,
  rangePx: number,
): UpSpeeds | null {
  const riseMs = peakMs - startMs
  if (!(riseMs > 0)) return null
  let peak = 0
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]
    const b = samples[i]
    if (a.segment !== b.segment || a.tMs < startMs || b.tMs > peakMs) continue
    const dt = (b.tMs - a.tMs) / 1000
    if (dt > 0) peak = Math.max(peak, (b.value - a.value) / dt)
  }
  return { meanPxPerS: rangePx / (riseMs / 1000), peakPxPerS: peak }
}
