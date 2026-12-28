// The body-fat calibration, built from rows already read (moved out of the Postgres adapter for
// #2690, so a replay script can build the same calibration from production rows without a second
// copy of the restating rule). Pure: no I/O.

import { ageFromDob } from '@trainingai/shared/date-utils'
import {
  deriveBodyFatCalibration, pairScansWithReadings, type BodyFatCalibration,
} from '@trainingai/shared/health/body-fat-calibration'
import { recomputeStoredBodyFatPctAtHeight } from '@/lib/scale-ble/composition'

export interface CalibrationReading {
  date: string
  bodyFatPct: number
  /** `source_map.body_fat_pct`. */
  source: string | null
  weightKg: number | null
  bmrKcal: number | null
  fatFreeMassKg?: number | null
}

/** Below this, the recovered weight and the day's differ only by the stored figures' rounding (up to 0.224 kg). */
const SAME_WEIGHT_KG = 0.3

/**
 * The weight a scale reading's composition was measured at. A day keeps its lowest weight, and its
 * composition can come from a heavier reading (#5237); fat-free mass and body fat give that
 * reading's weight back.
 */
function compositionWeightKg(r: CalibrationReading): number | null {
  if (r.source !== 'scale_ble' || r.weightKg == null || r.fatFreeMassKg == null || r.bodyFatPct >= 100) return r.weightKg
  const measured = r.fatFreeMassKg / (1 - r.bodyFatPct / 100)
  return Math.abs(measured - r.weightKg) > SAME_WEIGHT_KG ? measured : r.weightKg
}

export function buildBodyFatCalibration(input: {
  scans: { scannedOn: string; pctFat: number }[]
  readings: CalibrationReading[]
  profile: { heightCm: number | null; dateOfBirth: string | null; sex: string | null } | null
  source: string
}): BodyFatCalibration | null {
  const { profile } = input
  // RV-165. **Composition is computed once, at ingest, from the profile of that moment — so the
  // stored value is only comparable to a DEXA scan if the profile has not moved since.** The
  // owner's height was corrected from 160 to 158 to match a DEXA printout, and the 08-27 pair
  // that sets the whole offset is still a 160 cm number. Fitted against it the offset came out
  // +3.2 where the corrected reading gives +2.3, so every body-fat value the app has shown since
  // has been about a point high.
  //
  // Re-deriving needs nothing that is not already stored: `bmr_kcal` has no impedance term and is
  // linear in height, so it gives back the height used; impedance then follows from the stored
  // body-fat value.
  //
  // **A reading that cannot be re-derived is KEPT AS STORED, not dropped.** Without a BMR there is
  // no evidence the reading is stale — only an inability to check — and dropping it throws away a
  // pair over a question that was never answered. Keeping it is exactly today's behaviour, so this
  // can substitute a better value but never produce a worse calibration than the one it replaces.
  // Dropping was tried first and collapsed the calibration to null for every reading without a
  // stored BMR, which `body-fat-correction-consumers` caught.
  const restated = input.readings.map(r => {
    const stored = r.bodyFatPct
    // Without a profile there is nothing to restate to; the readings stand as stored, which is
    // exactly today's behaviour.
    if (profile?.heightCm == null || !profile.sex) return r
    // Age AT THE READING, not today — a birthday between the weigh-in and now would otherwise
    // shift the recovered height by 5/6.25 = 0.8 cm and quietly poison the inversion.
    const ageYears = ageFromDob(profile.dateOfBirth ?? null, new Date(`${r.date}T12:00:00Z`))
    if (ageYears == null) return r
    const atCurrent = recomputeStoredBodyFatPctAtHeight({
      storedBodyFatPct: stored,
      storedBmrKcal: r.bmrKcal,
      weightKg: compositionWeightKg(r) as number,
      ageYears,
      sex: profile.sex,
      heightCm: profile.heightCm,
    })
    return { ...r, bodyFatPct: atCurrent ?? stored }
  })

  const pairs = pairScansWithReadings(
    input.scans,
    restated.map(r => ({ date: r.date, bodyFatPct: r.bodyFatPct, source: r.source })),
    input.source,
  )
  return deriveBodyFatCalibration(pairs, input.source)
}
