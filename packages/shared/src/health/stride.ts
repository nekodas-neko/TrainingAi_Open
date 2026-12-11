// Leaf module. Stride length as a share of height: the one constant behind every "steps from a
// distance" and "distance from steps" figure (the treadmill's step estimate and the Activity complete
// screen's distance estimate).
export const STRIDE_PER_HEIGHT = 0.415

/** Stride length in metres for a height in cm, or null when the height is missing or not positive. */
export function strideLengthM(heightCm: number | null | undefined): number | null {
  if (heightCm == null || !Number.isFinite(heightCm) || heightCm <= 0) return null
  return (heightCm / 100) * STRIDE_PER_HEIGHT
}
