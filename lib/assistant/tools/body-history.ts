import { z } from 'zod'
import { correctBodyFatPct } from '@trainingai/shared/health/body-fat-calibration'
import type { BodyMetrics } from '@trainingai/shared/types/body'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, MAX_DETAIL_DAYS, MAX_SUMMARY_DAYS, type ToolContext } from '../tool'
import { byPeriod, meanRecords } from '../group'

/** The body columns of one day; the same table holds food, steps and heart figures, which belong to other areas. */
const DAY_FIELDS = {
  weight_kg: (m: BodyMetrics) => m.weightKg,
  estimated_fat_free_mass_kg: (m: BodyMetrics) => m.fatFreeMassKg,
  estimated_muscle_mass_kg: (m: BodyMetrics) => m.muscleMassKg,
  estimated_skeletal_muscle_pct: (m: BodyMetrics) => m.skeletalMusclePct,
  estimated_bone_mass_kg: (m: BodyMetrics) => m.boneMassKg,
  estimated_body_water_pct: (m: BodyMetrics) => m.bodyWaterPct,
  estimated_protein_pct: (m: BodyMetrics) => m.proteinPct,
  estimated_subcutaneous_fat_pct: (m: BodyMetrics) => m.subcutaneousFatPct,
  estimated_visceral_fat_index: (m: BodyMetrics) => m.visceralFatIndex,
  estimated_bmr_kcal: (m: BodyMetrics) => m.bmrKcal,
  estimated_metabolic_age_years: (m: BodyMetrics) => m.metabolicAge,
  waist_cm: (m: BodyMetrics) => m.waistCm,
  chest_cm: (m: BodyMetrics) => m.chestCm,
  arm_cm: (m: BodyMetrics) => m.armCm,
  thigh_cm: (m: BodyMetrics) => m.thighCm,
  hip_cm: (m: BodyMetrics) => m.hipCm,
  neck_cm: (m: BodyMetrics) => m.neckCm,
}

async function measurements(ctx: ToolContext, from: string, to: string) {
  const [rows, calibration] = await Promise.all([
    ctx.repo.listBodyMetrics(ctx.userId, from, to),
    ctx.repo.getBodyFatCalibration(ctx.userId),
  ])
  return rows.flatMap(m => {
    const values = Object.fromEntries(Object.entries(DAY_FIELDS).map(([k, pick]) => [k, pick(m) ?? null]))
    if (m.bodyFatPct === undefined && Object.values(values).every(v => v === null)) return []
    // The figure the app shows: the scale's reading corrected to the DEXA scan where that applies.
    const corrected = correctBodyFatPct(m.bodyFatPct ?? null, m.bodyFatSource ?? null, calibration)
    return [{
      date: m.date,
      ...values,
      estimated_body_fat_pct: corrected?.pct ?? null,
      estimated_body_fat_pct_as_read: m.bodyFatPct ?? null,
      body_fat_corrected_to_dexa: corrected?.corrected ?? false,
    }]
  }).sort((a, b) => b.date.localeCompare(a.date))
}

export const bodyHistoryTool = defineTool({
  name: 'body_history',
  area: 'body',
  description: [
    'Body measurements over time. section "measurements" (default): weight, scale body composition (estimates) and tape,',
    'by day or as weekly or monthly means (body fat corrected to a DEXA scan and not corrected are averaged apart). "dexa": DEXA scans, which are measured. "blood": blood panels.',
    '"metabolic": measured resting metabolic rate. Newest first.',
  ].join(' '),
  input: z.object({
    section: z.enum(['measurements', 'dexa', 'blood', 'metabolic']).optional(),
    group: z.enum(['day', 'week', 'month']).optional().describe('For measurements. Use week or month for long ranges.'),
    ...rangeInput,
    ...pageInput,
  }).strict(),
  async run(ctx, args) {
    const section = args.section ?? 'measurements'
    if (section === 'measurements') {
      const group = args.group ?? 'day'
      const { from, to } = resolveRange(ctx, args, group === 'day'
        ? { defaultDays: 90, maxDays: MAX_DETAIL_DAYS }
        : { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
      const days = await measurements(ctx, from, to)
      // A corrected reading and one that is not are two different instruments' figures, so a period
      // gives each its own mean. One never stands in for the other.
      const split = days.map(d => ({
        ...d,
        estimated_body_fat_pct_corrected_to_dexa: d.body_fat_corrected_to_dexa ? d.estimated_body_fat_pct : null,
        estimated_body_fat_pct_uncorrected: d.body_fat_corrected_to_dexa ? null : d.estimated_body_fat_pct,
      }))
      const inPeriod = new Map(group === 'day' ? [] : byPeriod(split, x => x.date, group))
      const records = group === 'day' ? days : meanRecords(split, group, [
        ...Object.keys(DAY_FIELDS) as (keyof typeof split[number] & string)[],
        'estimated_body_fat_pct_corrected_to_dexa', 'estimated_body_fat_pct_uncorrected',
      ]).map(r => {
        const of = inPeriod.get(r.period_start as string)!
        return {
          ...r,
          body_fat_days_corrected_to_dexa: of.filter(x => x.estimated_body_fat_pct_corrected_to_dexa !== null).length,
          body_fat_days_uncorrected: of.filter(x => x.estimated_body_fat_pct_uncorrected !== null).length,
        }
      })
      const { items, page } = paginate(records, args, 200, 100)
      return { data: { from, to, group, records: items, page }, rows: items.length }
    }

    const { from, to } = resolveRange(ctx, args, { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const inRange = (date: string) => date >= from && date <= to
    if (section === 'dexa') {
      const scans = (await ctx.repo.listDexaScans(ctx.userId)).filter(d => inRange(d.scannedOn)).map(d => ({
        date: d.scannedOn,
        weight_kg: d.weightKg,
        height_cm: d.heightCm,
        fat_pct: d.pctFat,
        fat_g: d.fatG,
        lean_g: d.leanG,
        lean_plus_bone_g: d.leanPlusBmcG,
        total_mass_g: d.totalMassG,
        bone_mineral_content_g: d.totalBmcG,
        bone_mineral_density_g_per_cm2: d.totalBmd,
        t_score: d.tScore,
        z_score: d.zScore,
        visceral_fat_mass_g: d.vatMassG,
        visceral_fat_area_cm2: d.vatAreaCm2,
        android_fat_pct: d.androidPctFat,
        gynoid_fat_pct: d.gynoidPctFat,
        android_gynoid_ratio: d.androidGynoidRatio,
        appendicular_lean_kg_per_m2: d.appendicularLeanHeight2,
        regions: (d.regions ?? []).map(r => ({
          region: r.region, bone_mineral_density_g_per_cm2: r.bmd, bone_mineral_content_g: r.bmcG, area_cm2: r.areaCm2,
        })),
      }))
      const { items, page } = paginate(scans, args, 50, 20)
      return { data: { from, to, scans: items, page }, rows: items.length }
    }
    if (section === 'blood') {
      // The lab's name is left out: it can name a place or a person.
      const panels = (await ctx.repo.listBloodPanels(ctx.userId, 500)).filter(p => inRange(p.collectedOn)).map(p => ({
        date: p.collectedOn,
        date_is_precise_to: p.datePrecision,
        results: p.analytes.map(a => ({
          analyte: a.label, value: a.valueNum, value_is: a.valueOperator ?? 'exact', unit: a.unit,
          reference_low: a.refLow, reference_high: a.refHigh, lab_flag: a.flagText,
        })),
      }))
      const { items, page } = paginate(panels, args, 40, 10)
      return { data: { from, to, panels: items, page }, rows: items.length }
    }
    const tests = (await ctx.repo.listMeasuredRmr(ctx.userId)).filter(r => inRange(r.measuredOn)).map(r => ({
      date: r.measuredOn,
      resting_metabolic_rate_kcal_per_day: r.rmrKcal,
      weight_kg: r.weightKgAtTest,
      fat_free_mass_kg: r.ffmKgAtTest,
      method: r.method,
    }))
    const { items, page } = paginate(tests, args, 100)
    return { data: { from, to, tests: items, page }, rows: items.length }
  },
})
