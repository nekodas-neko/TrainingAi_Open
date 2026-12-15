import { foodItemIdentityKey, type FoodItemIdentityFields } from './food-item-identity'

/**
 * Where a nutrient comes from (#4782): the foods that gave the most grams of protein, and of fibre, over a run of
 * days, each with its share of the total. Foods merge by `foodItemIdentityKey`, the one rule for "is this the same
 * food", so two saved copies of a food read as one; a different serving or brand stays its own food. A food's grams
 * are its per-serving grams times the summed `quantity_multiplier` of its live logs. A food with no stored fibre
 * adds nothing to fibre and is counted, so the screen can say how many logs had no fibre value. Ties go to the
 * name, so the order is stable. Nothing here advises; nothing reads it back.
 */
export const FOOD_SOURCES_TOP = 10;

export interface FoodSourceRow extends FoodItemIdentityFields {
  fiberG: number | null
  /** Sum of `quantity_multiplier` over the live logs of this food item in the window. */
  quantity: number
  /** How many live logs that is. */
  logs: number
}

export interface FoodSource { name: string; brand: string | null; grams: number; sharePct: number; logs: number }

export interface FoodSourcesResult {
  /** Local days in the window that have a live food log. */
  days: number
  protein: { totalG: number; top: FoodSource[] }
  fibre: { totalG: number; top: FoodSource[]; logsWithoutFibre: number }
}

const round1 = (n: number) => Math.round(n * 10) / 10
const finite = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)

type Merged = { name: string; brand: string | null; protein: number; fibre: number; logs: number; fibreKnown: boolean }

export function foodSources(rows: readonly FoodSourceRow[], days: number): FoodSourcesResult {
  const byKey = new Map<string, Merged>()
  let logsWithoutFibre = 0
  for (const row of rows) {
    const key = foodItemIdentityKey(row)
    const merged = byKey.get(key) ?? { name: row.name.trim(), brand: row.brand?.trim() || null, protein: 0, fibre: 0, logs: 0, fibreKnown: false }
    merged.protein += finite(row.proteinG) * finite(row.quantity)
    merged.logs += row.logs
    if (row.fiberG !== null && row.fiberG !== undefined && Number.isFinite(row.fiberG)) {
      merged.fibre += row.fiberG * finite(row.quantity)
      merged.fibreKnown = true
    } else {
      logsWithoutFibre += row.logs
    }
    byKey.set(key, merged)
  }
  const foods = [...byKey.values()]
  const rank = (pick: (m: Merged) => number, include: (m: Merged) => boolean) => {
    const eligible = foods.filter((m) => include(m) && pick(m) > 0)
    const totalG = eligible.reduce((sum, m) => sum + pick(m), 0)
    const top = eligible
      .sort((a, b) => pick(b) - pick(a) || a.name.localeCompare(b.name))
      .slice(0, FOOD_SOURCES_TOP)
      .map((m): FoodSource => ({ name: m.name, brand: m.brand, grams: round1(pick(m)), sharePct: totalG > 0 ? (pick(m) / totalG) * 100 : 0, logs: m.logs }))
    return { totalG: round1(totalG), top }
  }
  return {
    days,
    protein: rank((m) => m.protein, () => true),
    fibre: { ...rank((m) => m.fibre, (m) => m.fibreKnown), logsWithoutFibre },
  }
}
