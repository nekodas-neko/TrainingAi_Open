// What a day's weigh-ins add up to (#5237). Pure: no I/O.

import { computeBodyComposition, hasValidImpedance, type CompositionProfile, type ScaleComposition, type ScaleCompositionInput } from './composition'

export interface DayReading {
  measuredAt: Date
  weightKg: number
  composition: ScaleComposition | null
}

const COMPOSITION_FIELDS = [
  'bodyFatPct', 'skeletalMusclePct', 'fatFreeMassKg', 'subcutaneousFatPct', 'visceralFatIndex',
  'bodyWaterPct', 'muscleMassKg', 'boneMassKg', 'proteinPct', 'bmrKcal', 'metabolicAge',
] as const satisfies readonly (keyof ScaleComposition)[]

/** The floor the ingest route puts on a weight, for archive rows older than the route's own. */
const MIN_DAY_WEIGHT_KG = 20

/**
 * An archived raw reading as a candidate for its day, or null when it holds no usable weight.
 *
 * Composition is taken as archived. A reading confirmed from the pending list was archived without
 * it, so it is worked out here from that reading's own weight and impedance. A reading with no foot
 * contact has none, whatever the archive holds.
 */
export function dayReadingFromSample(
  sample: { measuredAt: Date; decoded: Record<string, unknown> | null },
  profile: Pick<ScaleCompositionInput, keyof CompositionProfile & keyof ScaleCompositionInput> | null,
): DayReading | null {
  const d = sample.decoded ?? {}
  const weightKg = typeof d.weightKg === 'number' && d.weightKg >= MIN_DAY_WEIGHT_KG ? d.weightKg : null
  if (weightKg == null) return null
  const ohms = typeof d.impedanceOhmsA === 'number' && typeof d.impedanceOhmsB === 'number'
    ? (d.impedanceOhmsA + d.impedanceOhmsB) / 2
    : null
  let composition: ScaleComposition | null = null
  if (ohms != null && hasValidImpedance(ohms)) {
    if (COMPOSITION_FIELDS.every(f => typeof d[f] === 'number')) {
      composition = Object.fromEntries(COMPOSITION_FIELDS.map(f => [f, d[f]])) as unknown as ScaleComposition
    } else if (profile) {
      composition = computeBodyComposition({ weightKg, impedanceOhms: ohms, ...profile })
    }
  }
  return { measuredAt: sample.measuredAt, weightKg, composition }
}

/** Lightest first; equal weights by time, then by content, so the order given never decides. */
function compareReadings(a: DayReading, b: DayReading): number {
  return a.weightKg - b.weightKg
    || a.measuredAt.getTime() - b.measuredAt.getTime()
    || JSON.stringify(a.composition).localeCompare(JSON.stringify(b.composition))
}

/**
 * The day's weight is its lowest reading. Its composition comes from the lightest reading that has
 * one, which may be a different reading, and is always one reading's figures taken whole: the
 * kilogram figures belong to the weight they were measured at.
 */
export function chooseDayReading(
  readings: readonly DayReading[],
): { weightKg: number; composition: ScaleComposition | null } | null {
  const sorted = [...readings].sort(compareReadings)
  if (sorted.length === 0) return null
  return {
    weightKg: sorted[0].weightKg,
    composition: sorted.find(r => r.composition != null)?.composition ?? null,
  }
}
