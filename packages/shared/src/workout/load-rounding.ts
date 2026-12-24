/**
 * Plate rounding and the starting weight of a set, for both apps.
 *
 * These lived in `components/workout/utils.ts` and were copied into the native app's
 * `logging/targets.ts` (issue 2995, the #2888 pattern). The copies matched; this keeps them from
 * drifting. `components/workout/utils.ts` re-exports everything here.
 */

import { kgToLbs, lbsToKg } from './units'

// Barbell plates come in pairs, so the smallest real change on a bar is two
// plates — 2.5 kg with a 1.25 kg pair. Other equipment (dumbbells, cable
// stacks, machines) keeps the finer 1.25 kg default.
const BARBELL_WEIGHT_STEP_KG = 2.5
const DEFAULT_WEIGHT_STEP_KG = 1.25

export function weightStepFor(equipment?: string[] | null): number {
  return equipment?.includes('barbell') ? BARBELL_WEIGHT_STEP_KG : DEFAULT_WEIGHT_STEP_KG
}

/** The bar range every plate-rounded weight is clamped to. */
export const MIN_BAR_KG = 5
export const MAX_BAR_KG = 250

export function mroundStep(value: number, step: number): number {
  return Math.max(MIN_BAR_KG, Math.min(MAX_BAR_KG, Math.round(value / step) * step))
}

export function mroundStepUp(value: number, step: number): number {
  return Math.max(MIN_BAR_KG, Math.min(MAX_BAR_KG, Math.ceil(value / step) * step))
}

/** #5040: a CUT load on its plate step: the step at or below it, so the cut always shows on the bar. */
export function mroundStepDown(value: number, step: number): number {
  return Math.max(MIN_BAR_KG, Math.min(MAX_BAR_KG, Math.floor(value / step + 1e-9) * step))
}

/** The empty barbell. */
const EMPTY_BARBELL_KG = 20

/** #5040: a suggested cut on its plate step, rounded down, except that rounding down never takes a
 *  barbell under the empty bar: there the nearest step stands, as before. */
export function mroundCut(value: number, equipment?: string[] | null): number {
  const step = weightStepFor(equipment)
  const down = mroundStepDown(value, step)
  return equipment?.includes('barbell') && down < EMPTY_BARBELL_KG ? mroundStep(value, step) : down
}

/** #2762: true when `mroundStepUp` would cut this prescription down to MAX_BAR_KG, so the screen
 *  can say the bar is capped instead of showing 250 as if it were the real figure. */
export function barIsCapped(value: number | null | undefined): boolean {
  return value != null && value > MAX_BAR_KG
}

/** The bar a style percentage prescribes, rounded up so following it never drags the 1RM down;
 *  `null` with no strength basis yet. */
export function prescribedBar(
  basis: number | null | undefined,
  pct: number,
  equipment?: string[] | null,
): number | null {
  return basis ? mroundStepUp((basis * pct) / 100, weightStepFor(equipment)) : null
}

/** The highest percentage (to 0.1) that prices `bar` or less from `basis`: a stored figure for a bar
 *  that must never read back as the plate above it. */
export function pctAtOrUnderBar(bar: number, basis: number, equipment?: string[] | null): number {
  let tenths = Math.floor((bar / basis) * 1000 + 1e-9)
  while (tenths > 0 && prescribedBar(basis, tenths / 10, equipment)! > bar) tenths -= 1
  return tenths / 10
}

export interface InitialWeightInputs {
  exerciseType?: string | null
  equipment?: string[] | null
  target80?: number | null
  estimated1rm?: number | null
  latestWeight?: number | null
}

/** The weight a set opens on: the prescribed bar, else the saved target, else 80% of the 1RM,
 *  else the last load, else 60 kg. Bodyweight opens on 0 (no added load). */
export function initialSetWeight(ex: InitialWeightInputs | undefined, bar: number | null): number {
  if (ex?.exerciseType === 'bodyweight') return 0
  if (bar != null) return bar
  const step = weightStepFor(ex?.equipment)
  // #2762: up, like the card's "Target weight" and every other prescription, so the field opens
  // on the bar the lifter is shown.
  if (ex?.target80 != null) return mroundStepUp(ex.target80, step)
  // Fallback for old logs that predate the target_80 column: derive from 1RM or last weight
  if (ex?.estimated1rm) return mroundStepUp(ex.estimated1rm * 0.8, step)
  if (ex?.latestWeight != null) return mroundStep(ex.latestWeight, step)
  return 60
}

/** The real dumbbell step in pounds (#4072): a lift logged in lb is planned in these. */
export const LB_PLAN_STEP = 2.5

/**
 * A planned or suggested weight as a lift logged in `unit` should be shown and filled in (#4072).
 * Pounds: converted, rounded UP to the next 2.5 lb (like `mroundStepUp` in kg, so following the plan
 * never drags the 1RM down), with the exact kg it stands for. Kilograms: the weight unchanged.
 * `value` is in `unit`. No bar clamp: a 5 lb dumbbell is 2.27 kg, which `mroundStepUp` would raise to 5.
 */
export function plannedLoad(kg: number, unit: 'kg' | 'lb'): { value: number; kg: number } {
  if (unit === 'kg' || !Number.isFinite(kg)) {
    return { value: kg, kg }
  }
  // The epsilon keeps an exact step (22.5 lb stored as 10.2058 kg, converted back) from reading as
  // a hair over and jumping to the next one.
  const value = Math.ceil(kgToLbs(kg) / LB_PLAN_STEP - 1e-9) * LB_PLAN_STEP
  return { value, kg: lbsToKg(value) }
}

/**
 * A suggested DROP as a lift logged in `unit` should be shown (#4230). Pounds: rounded DOWN to the
 * next lower 2.5 lb (never below one step), so a real cut always shows (22.5 lb less 5% is 21.4 lb, which reads 20 lb, not
 * 22.5 lb again). Kilograms: unchanged. Planned and increased weights keep `plannedLoad`'s round-up.
 */
export function droppedLoad(kg: number, unit: 'kg' | 'lb'): { value: number; kg: number } {
  if (unit === 'kg' || !Number.isFinite(kg)) {
    return { value: kg, kg }
  }
  // Never below one step: a drop never reaches 0 lb.
  const value = Math.max(LB_PLAN_STEP, Math.floor(kgToLbs(kg) / LB_PLAN_STEP + 1e-9) * LB_PLAN_STEP)
  return { value, kg: lbsToKg(value) }
}
