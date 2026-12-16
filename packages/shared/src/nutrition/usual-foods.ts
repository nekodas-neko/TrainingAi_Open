import { foodItemIdentityKey, type FoodItemIdentityFields } from './food-item-identity'
import { median } from '../stats'

/**
 * The foods a person usually eats and how much of each (#4821, Foods for the gap): for each food, the median of the
 * quantities they logged it at over a run of days, and how many times they logged it. Foods merge by
 * `foodItemIdentityKey`, the one rule for "is this the same food", so two saved copies of a food read as one; a
 * different serving or brand stays its own food. The median is `median` from `stats.ts`. A food's usual grams are its
 * per-serving grams times the usual quantity, and its usual protein is its per-serving protein times it. Most-logged
 * first, ties by name, so the order is stable. A saved meal is one line: the median of the protein of each time it was
 * eaten. Nothing here advises; nothing reads it back.
 */
export const USUAL_FOODS_LIMIT = 60

export interface UsualFoodRow extends FoodItemIdentityFields {
  /** Every live `quantity_multiplier` this food item was logged at in the window. */
  quantities: number[]
}
export interface UsualFood {
  name: string
  brand: string | null
  servingSizeG: number
  /** Median logged quantity, in servings. */
  usualQuantity: number
  usualGrams: number
  usualProteinG: number
  logs: number
}
export interface UsualMealRow { name: string; /** The protein of each time it was eaten. */ proteins: number[] }
export interface UsualMeal { name: string; usualProteinG: number; logs: number }

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100
const finitePositive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

export function usualFoods(rows: readonly UsualFoodRow[], limit = USUAL_FOODS_LIMIT): UsualFood[] {
  const byKey = new Map<string, { row: UsualFoodRow; quantities: number[] }>()
  for (const row of rows) {
    const key = foodItemIdentityKey(row)
    const held = byKey.get(key)
    const quantities = row.quantities.filter(finitePositive)
    if (held) held.quantities.push(...quantities)
    else byKey.set(key, { row, quantities: [...quantities] })
  }
  const out: UsualFood[] = []
  for (const { row, quantities } of byKey.values()) {
    const usual = median(quantities)
    if (usual === null) continue
    out.push({
      name: row.name.trim(),
      brand: row.brand?.trim() || null,
      servingSizeG: row.servingSizeG,
      usualQuantity: round2(usual),
      usualGrams: Math.round(row.servingSizeG * usual),
      usualProteinG: round1((Number.isFinite(row.proteinG) ? row.proteinG : 0) * usual),
      logs: quantities.length,
    })
  }
  return out.sort((a, b) => b.logs - a.logs || a.name.localeCompare(b.name)).slice(0, limit)
}

export function usualMeals(rows: readonly UsualMealRow[], limit = USUAL_FOODS_LIMIT): UsualMeal[] {
  const out: UsualMeal[] = []
  for (const row of rows) {
    const proteins = row.proteins.filter(finitePositive)
    const usual = median(proteins)
    if (usual === null) continue
    out.push({ name: row.name.trim(), usualProteinG: round1(usual), logs: proteins.length })
  }
  return out.sort((a, b) => b.logs - a.logs || a.name.localeCompare(b.name)).slice(0, limit)
}
