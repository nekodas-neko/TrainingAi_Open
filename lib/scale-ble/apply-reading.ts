import type { WorkoutRepository } from '@/lib/data/repository'
import { toAestDay } from '@trainingai/shared/date-utils'
import type { ScaleComposition, ScaleCompositionInput } from './composition'
import { chooseDayReading, dayReadingFromSample } from './day-reading'

/**
 * Writes a confirmed weigh-in to `body_metrics`.
 *
 * Two routes reach this: the direct ingest (`/api/scale-ble/samples`) and the confirm of a reading
 * the anomaly gate staged as pending (`/api/scale-ble/pending/[id]/confirm`). They carried
 * byte-identical copies of this block and had both drifted the same way (Q-25), so it lives here
 * once — the pattern this project keeps paying for.
 *
 * **Keyed on the reading's own local day, never on today.** Both copies used `todayInTz`, so a
 * weigh-in captured before midnight and pushed after it landed on the wrong day. On the confirm
 * path that was near-guaranteed rather than occasional: a pending reading is confirmed whenever the
 * owner next opens the app, which can be days after it was staged.
 *
 * **The day's LOWEST confirmed reading sets the trend** (Q-69, owner request). It used to be the
 * first, on the fasted-morning-weigh-in convention — but a first reading taken with clothes on was
 * then stuck as the day's value with no correction path short of a manual edit. Clothes only ever
 * add weight, so a later nude reading naturally comes in lower and should replace it.
 *
 * Averaging same-day readings was considered and rejected: it launders a clothed reading into the
 * trend instead of replacing it, and blending readings taken at different food/water states makes
 * the trend noisier rather than more accurate.
 *
 * **Composition is chosen separately from weight** (#5237): the lightest reading can be the one
 * taken without foot contact. The day is worked out afresh from all of its confirmed readings
 * (`chooseDayReading`), so the order they arrive in does not matter. A day no new reading reaches
 * is left as it is stored.
 *
 * `trendUpdated` says whether THIS reading set a new lowest weight, not whether anything was
 * written — see the note on `isAdditionalReadingForDay` in `app/api/scale-ble/samples/route.ts`.
 *
 * Every reading archives to `scale_raw_samples` either way. A `manual` weight or composition for
 * the day is untouched by any of this: the rank merge (`lib/data/health-source.ts` mergeSet,
 * manual(5) > scale_ble(4)) keeps owning it.
 */
export async function applyScaleReadingToBodyMetrics(
  repo: WorkoutRepository,
  userId: string,
  args: {
    measuredAt: Date
    tz: string
    weightKg: number
    composition: ScaleComposition | null
    /** For an archived reading confirmed from the pending list, which holds no composition. */
    profile: Pick<ScaleCompositionInput, 'heightCm' | 'ageYears' | 'sex'> | null
  },
): Promise<{ readingDay: string; trendUpdated: boolean }> {
  const { measuredAt, tz, weightKg, composition, profile } = args
  const readingDay = toAestDay(measuredAt, tz)
  const [existing, samples] = await Promise.all([
    repo.getConfirmedScaleTrendForDate(userId, readingDay),
    repo.listConfirmedScaleSamplesForDate(userId, readingDay, tz),
  ])
  // This reading is counted whether or not the archive lists it: a re-sent one keeps whatever
  // status its first copy was given.
  const day = chooseDayReading([
    { measuredAt, weightKg, composition },
    // The stored weight stays a candidate, so a new reading never raises the day, even when the
    // one that set it falls outside the day's window after a time-zone move.
    ...(existing ? [{ measuredAt, weightKg: existing.weightKg, composition: null }] : []),
    ...samples.flatMap(sample => dayReadingFromSample(sample, profile) ?? []),
  ])!

  await repo.upsertBodyMetrics(userId, [{
    date: readingDay,
    weightKg: day.weightKg,
    bodyFatPct: day.composition?.bodyFatPct,
    skeletalMusclePct: day.composition?.skeletalMusclePct,
    fatFreeMassKg: day.composition?.fatFreeMassKg,
    subcutaneousFatPct: day.composition?.subcutaneousFatPct,
    visceralFatIndex: day.composition?.visceralFatIndex,
    bodyWaterPct: day.composition?.bodyWaterPct,
    muscleMassKg: day.composition?.muscleMassKg,
    boneMassKg: day.composition?.boneMassKg,
    proteinPct: day.composition?.proteinPct,
    bmrKcal: day.composition?.bmrKcal,
    metabolicAge: day.composition?.metabolicAge,
  }], 'scale_ble')

  return { readingDay, trendUpdated: existing === null || weightKg < existing.weightKg }
}
