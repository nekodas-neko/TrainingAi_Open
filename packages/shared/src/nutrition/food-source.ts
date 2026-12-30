import type { NutritionIngredient, ScanOrigin } from '@trainingai/shared/types/nutrition'
import {
  sanitiseFoodItemNutrition, sanitiseNutrition, sourceEveryServerKeeps, sumIngredients, type RawNutrition,
} from './scan-totals'
import { QUANTITY_MULTIPLIER_MIN, splitLoggableIngredients } from './quantity-bounds'
import { roundTo } from '../stats'

// Pure, so the native app can import it: `log-food.ts` reaches the web local store and cannot be
// loaded there. `log-food.ts` re-exports all of it, so web callers are unchanged.

/**
 * How the food was identified → the `source` a `food_items` row records.
 *
 * `'search'` maps to `'ai'` only because the column has no value for an Open Food Facts text
 * lookup, and adding one is a migration. That is a wrong label this change does not fix, not a
 * chosen one — BF-70's follow-up. `'barcode'` is the value BF-70 exists to start writing: it was
 * essentially never stored, which is why BF-38 measured 3 of 221 rows carrying it.
 */
export function scanOriginToSource(origin: ScanOrigin | undefined): NewFoodEntry['source'] {
  if (origin === 'barcode') return 'barcode'
  if (origin === 'photo' || origin === 'text' || origin === 'url' || origin === 'search') return 'ai'
  // OR-205. No origin means no scan: a hand-typed entry. This used to fall back to
  // `confidence ? 'ai' : 'manual'`, which let the model's self-reported confidence decide a stored
  // value, and the photo scan route set no origin, so that fallback was the path for every AI scan.
  return 'manual'
}

/**
 * #2925. The `source` a scanned entry is stored under, after the user has had the form in front of
 * them. `sanitiseFoodItemNutrition` repairs anything that is not 'manual', and that repair reads a
 * number as a model's invention. A calorie or macro figure the person changed is theirs, so any
 * edit away from what the scan returned makes the entry hand-entered; an untouched scan keeps its
 * origin and its repair.
 */
export function sourceAfterEdit(
  scanned: NewFoodEntry['source'],
  scan: { calories: number; proteinG: number; carbsG: number; fatG: number; servingSizeG: number } | null,
  form: { calories: number; proteinG: number; carbsG: number; fatG: number; servingSizeG: number },
): NewFoodEntry['source'] {
  if (scanned === 'manual' || !scan) return scanned
  const same = scan.calories === form.calories && scan.proteinG === form.proteinG
    && scan.carbsG === form.carbsG && scan.fatG === form.fatG && scan.servingSizeG === form.servingSizeG
  return same ? scanned : 'manual'
}

/**
 * #2925. The `source` for a food picked off a name search. A hit that carries calories but no macros
 * (Open Food Facts often has the energy and nothing else) is stored with its macros defaulted to 0,
 * and the repair on a server from before #5261 reads "calories with no macros behind them" as a model hallucination and
 * zeroes the calories. The numbers came from a database, not a model, so that hit is stored as
 * 'manual', which keeps them: the column has no value for "database, partial", and a kept figure
 * matters more than telling this row apart. A hit with its macros stays 'text', whose stated energy is kept.
 */
export function lookupHitSource(food: {
  calories: number
  proteinG?: number | null
  carbsG?: number | null
  fatG?: number | null
}): NewFoodEntry['source'] {
  const noMacros = !(food.proteinG ?? 0) && !(food.carbsG ?? 0) && !(food.fatG ?? 0)
  return food.calories > 0 && noMacros ? 'manual' : 'text'
}

type CheckedFigures = Pick<RawNutrition, 'servingSizeG' | 'calories' | 'proteinG' | 'carbsG' | 'fatG'>

/**
 * #5267. Whether a food stored 'ai' would total differently under `sumIngredients`, which measures
 * the 40% limit against the macros, not the stated figure as the save does: a food between 1.4 and
 * 1.67 times its macros passes one and is cut by the other. A plan no longer totals that way
 * (`planMealTotals`, #5294); the answer is kept so that what is stored does not change.
 */
function cutInASavedMeal(food: CheckedFigures): boolean {
  const serving = Number(food.servingSizeG)
  if (!(serving > 0)) return false
  // As `savedMealToIngredients` states it: per 100 g, to one decimal.
  const per100 = (v: number | undefined) => roundTo(Math.max(0, Number(v) || 0) * 100 / serving, 1)
  return sumIngredients([{
    name: '',
    weightG: serving,
    caloriesPer100g: per100(food.calories),
    proteinPer100g: per100(food.proteinG),
    carbsPer100g: per100(food.carbsG),
    fatPer100g: per100(food.fatG),
  }]).calories !== Math.round(Number(food.calories) || 0)
}

/**
 * #5270. The `source` a plan ingredient is logged and saved under. A model's ingredient is 'ai' and
 * takes the model repair. One copied from a saved food keeps its calories: where the repair would
 * change them it goes as 'manual', which every server keeps as sent (the column has no better
 * value, and the servers before #5261 cut a 'barcode' food too). The web logs whole calories per
 * 100 g and the phone repairs the unrounded figure, so either one being cut counts.
 */
export function planIngredientSource(ing: NutritionIngredient): 'ai' | 'manual' {
  if (!ing.statedEnergy) return 'ai'
  const per100g = {
    servingSizeG: 100,
    calories: Math.round(ing.caloriesPer100g),
    proteinG: ing.proteinPer100g,
    carbsG: ing.carbsPer100g,
    fatG: ing.fatPer100g,
  }
  const unrounded = sanitiseNutrition({ ...per100g, calories: ing.caloriesPer100g })
  return sourceEveryServerKeeps(per100g, 'barcode') === 'manual' || unrounded.calories !== per100g.calories
    || cutInASavedMeal(per100g)
    ? 'manual'
    : 'ai'
}

/**
 * A plan ingredient as something loggable.
 *
 * The serving size is **100 g and the quantity carries the weight**, rather than a serving of
 * exactly this portion. That is the difference between the library gaining "Cooked quinoa" — a
 * thing you can log again at any weight — and gaining "Cooked quinoa (236 g)", which is useful
 * once and clutter forever.
 *
 * Exported because copying a planned meal into the saved-meal library (Q-398) has to mint the same
 * food items with the same numbers — a second conversion would drift the first time either side
 * rounded differently.
 */
export function ingredientToEntry(ing: NutritionIngredient): NewFoodEntry {
  return {
    name: ing.name,
    servingSizeG: 100,
    calories: Math.round(ing.caloriesPer100g),
    proteinG: ing.proteinPer100g,
    carbsG: ing.carbsPer100g,
    fatG: ing.fatPer100g,
    source: planIngredientSource(ing),
    quantityMultiplier: Math.round((ing.weightG / 100) * 100) / 100,
  }
}

/**
 * #5294. What a plan meal will count as when it is logged: each ingredient as its own food under
 * `ingredientToEntry` and `sanitiseFoodItemNutrition`, each log row rounded as the diary rounds it,
 * and the rows added. Everything that shows or plans with a plan meal's total reads this. A scan or a
 * food logged as one reads `sumIngredients`. `servingSizeG` is the whole meal, including any
 * ingredient too small to log.
 */
export function planMealTotals(ingredients: NutritionIngredient[]): {
  servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number
} {
  const totals = loggedEntriesTotals(splitLoggableIngredients(ingredients).kept.map(ingredientToEntry))
  const servingSizeG = ingredients.reduce((sum, i) => sum + Math.max(0, Number(i.weightG) || 0), 0)
  return { servingSizeG: Math.round(servingSizeG), ...totals }
}

/**
 * #5294, #5331. What these entries will count as once saved: each repaired as the save repairs it
 * (`sanitiseFoodItemNutrition`), each log row rounded as the diary rounds it, and the rows added.
 */
export function loggedEntriesTotals(entries: NewFoodEntry[]): {
  calories: number; proteinG: number; carbsG: number; fatG: number
} {
  let calories = 0, proteinG = 0, carbsG = 0, fatG = 0
  for (const entry of entries) {
    const food = sanitiseFoodItemNutrition(entry, entry.source)
    const q = entry.quantityMultiplier
    calories += Math.round((food.calories ?? 0) * q)
    proteinG = r1(proteinG + r1((food.proteinG ?? 0) * q))
    carbsG = r1(carbsG + r1((food.carbsG ?? 0) * q))
    fatG = r1(fatG + r1((food.fatG ?? 0) * q))
  }
  return { calories, proteinG, carbsG, fatG }
}

/**
 * #5331. Whether a scanned or described meal is logged as one food per ingredient rather than as one
 * food. Every save path and every review that totals before logging asks here.
 */
export function logsOneFoodPerIngredient(ingredients: readonly unknown[] | undefined): boolean {
  return (ingredients?.length ?? 0) > 1
}

/**
 * #5267. The `source` an untouched scan result is stored under. 'ai' takes the model repair. A food
 * with a drink in it whose calories that repair, or a saved meal's total, would cut to its macros goes
 * as 'manual', which every server keeps as sent: there is no alcohol column for a later check to read.
 * Its figures were checked on the server, which is what `statedEnergy` on an ingredient says.
 */
export function scannedFoodSource(food: CheckedFigures, ingredients?: NutritionIngredient[]): 'ai' | 'manual' {
  if (!ingredients?.some(i => i.statedEnergy)) return 'ai'
  return sanitiseNutrition(food).calories !== food.calories || cutInASavedMeal(food) ? 'manual' : 'ai'
}

/**
 * #5270. A meal's ingredients as the one-meal rewrite route takes them. The model's reply never
 * carries `statedEnergy`, and a server from before it refuses an ingredient key it does not know.
 */
export function withoutStatedEnergy<T extends NutritionIngredient>(ingredients: T[]): T[] {
  return ingredients.map(ing => {
    const { statedEnergy: _drop, ...rest } = ing
    return rest as T
  })
}

/**
 * A single food entry to log. When `foodItemId` is present the item already
 * exists (e.g. picked from the library) and is not recreated; otherwise a new
 * food item is created from these fields.
 */
export interface NewFoodEntry {
  foodItemId?: string
  name: string
  brand?: string
  servingSizeG: number
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  sugarG?: number
  sodiumMg?: number
  satFatG?: number
  source: 'ai' | 'manual' | 'barcode' | 'text'
  quantityMultiplier: number
  /** BF-35's thumbnail, when the entry came from a lookup that carried one (BF-70). */
  imageDataUri?: string | null
  /** LB-158's product code, when the entry came from a barcode scan. */
  barcode?: string
}

function r1(n: number) { return Math.round(n * 10) / 10 }

/** One ingredient as a food whose serving is what was weighed. */
function weighedEntry(ing: NutritionIngredient, quantity: number, source: NewFoodEntry['source']) {
  const scale = ing.weightG / 100
  return {
    name: ing.name,
    servingSizeG: Math.round(ing.weightG),
    calories: Math.round(ing.caloriesPer100g * scale),
    proteinG: r1(ing.proteinPer100g * scale),
    carbsG: r1(ing.carbsPer100g * scale),
    fatG: r1(ing.fatPer100g * scale),
    source,
    quantityMultiplier: quantity,
  }
}

/**
 * #5352. Under 0.5 g that serving would be 0 g, which is stored as 100 g. Such a pinch is saved as a
 * 10 g food of which a part is logged. 10 g and not 1 g because calories are a whole number: per gram
 * they would read 0 for most foods.
 */
const PINCH_SERVING_G = 10

function pinchEntry(ing: NutritionIngredient, quantity: number, source: NewFoodEntry['source']) {
  const logged = roundTo((ing.weightG * quantity) / PINCH_SERVING_G, 4)
  return {
    ...weighedEntry({ ...ing, weightG: PINCH_SERVING_G }, quantity, source),
    // Below 0.1 g of food there is no smaller quantity the write accepts.
    quantityMultiplier: Math.max(QUANTITY_MULTIPLIER_MIN, logged),
  }
}

/** Split a multi-ingredient meal into one entry per component with its own macros. */
export function ingredientsToEntries(
  ings: NutritionIngredient[],
  quantity: number,
  source: NewFoodEntry['source'] = 'ai',
): NewFoodEntry[] {
  return ings.map(ing => {
    const pinch = ing.weightG > 0 && Math.round(ing.weightG) === 0
    const entry = (pinch ? pinchEntry : weighedEntry)(ing, quantity, source)
    return source === 'ai' ? { ...entry, source: scannedFoodSource(entry, [ing]) } : entry
  })
}

// Totals that equal the sum of the individually-logged per-ingredient entries
// (see ingredientsToEntries) — the single shared source for a multi-ingredient
// preview, so it never drifts from what actually gets logged (One Formula, One
// Place). Not the same as scan-totals.ts's sumIngredients, which uses a
// sum-then-Atwater-cross-check and is the authority only for the single-item
// scan sanitisation path, not this per-ingredient preview/log path.
export function sumIngredientEntries(ings: NutritionIngredient[], quantity = 1): {
  servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number
} {
  // The weighed figures, not the entries: a pinch's entry is a 10 g food of which a part is logged.
  return ings.map(ing => weighedEntry(ing, quantity, 'ai')).reduce(
    (acc, e) => ({
      servingSizeG: acc.servingSizeG + e.servingSizeG,
      calories: acc.calories + e.calories,
      proteinG: r1(acc.proteinG + e.proteinG),
      carbsG:   r1(acc.carbsG   + e.carbsG),
      fatG:     r1(acc.fatG     + e.fatG),
    }),
    { servingSizeG: 0, calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
  )
}
