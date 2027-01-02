import { clamp } from '@trainingai/shared/stats'
import { KCAL_PER_ALCOHOL_G, KCAL_PER_G, macroKcal } from './atwater'
import type { NutritionIngredient } from '@trainingai/shared/types/nutrition'

/**
 * One serving's worth of a recipe's ingredients.
 *
 * A recipe is *n* servings; a meal is one. Dividing the **weights** and leaving the per-100g
 * densities alone is the whole operation — the densities describe the food, not the portion.
 *
 * Shared because two callers do it: `/api/nutrition/scan` divides when a page states its
 * `recipeYield`, and the meal picker divides when it does not and the user says how many it makes
 * (Q-409). Silently importing a whole tray as one meal is a 4x calorie error that looks entirely
 * plausible, so the two must agree by construction rather than by both being written correctly.
 *
 * A yield of 1 or less returns the input untouched.
 */
export function perServing(ingredients: NutritionIngredient[], servings: number): NutritionIngredient[] {
  if (!(servings > 1)) return ingredients
  return ingredients.map(i => ({ ...i, weightG: Math.round((i.weightG / servings) * 10) / 10 }))
}

/**
 * #5275. What 100 g of a saved food's own figures count as: what a plan's log keeps for it, so the
 * whole calories stated, and the macros' sum only when there are none. No refusal past pure fat: the
 * log has none, and a figure the person typed is theirs.
 */
function statedKcalPer100g(ing: NutritionIngredient): number {
  return normaliseHandEnteredNutrition({
    calories: Math.round(pos(ing.caloriesPer100g)),
    proteinG: ing.proteinPer100g,
    carbsG: ing.carbsPer100g,
    fatG: ing.fatPer100g,
  }).calories!
}

// Deterministic totals from the per-ingredient breakdown. The model no longer
// self-verifies its arithmetic — we do the sums. A `statedEnergy` ingredient's calories are a saved
// food's own and count as stated (#5275). The rest, taken together, prefer the model's per-100g
// figures (they can encode fibre/alcohol nuance) but fall back to Atwater when they disagree with
// their own macros by more than 40%.
export function sumIngredients(ingredients: NutritionIngredient[]): {
  servingSizeG: number
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
} {
  let servingSizeG = 0, proteinG = 0, carbsG = 0, fatG = 0
  let statedKcal = 0, checkedProteinG = 0, checkedCarbsG = 0, checkedFatG = 0, calFromPer100 = 0
  for (const ing of ingredients) {
    const w = Math.max(0, Number(ing.weightG) || 0)
    servingSizeG += w
    const protein = Math.max(0, Number(ing.proteinPer100g) || 0) * w / 100
    const carbs = Math.max(0, Number(ing.carbsPer100g) || 0) * w / 100
    const fat = Math.max(0, Number(ing.fatPer100g) || 0) * w / 100
    proteinG += protein
    carbsG   += carbs
    fatG     += fat
    if (ing.statedEnergy) {
      statedKcal += statedKcalPer100g(ing) * w / 100
    } else {
      checkedProteinG += protein
      checkedCarbsG   += carbs
      checkedFatG     += fat
      calFromPer100   += Math.max(0, Number(ing.caloriesPer100g) || 0) * w / 100
    }
  }
  const atwater = macroKcal({ proteinG: checkedProteinG, carbsG: checkedCarbsG, fatG: checkedFatG })
  const checkedKcal = calFromPer100 > 0 && Math.abs(calFromPer100 - atwater) / Math.max(atwater, 1) <= 0.4
    ? calFromPer100
    : atwater
  const calories = statedKcal + checkedKcal
  return {
    // #5354. A meal under 0.5 g is 1 g, never 0: a save reads 0 as missing and stores 100 g.
    servingSizeG: servingSizeG > 0 ? Math.max(1, Math.round(servingSizeG)) : 0,
    calories: Math.round(calories),
    proteinG: Math.round(proteinG * 10) / 10,
    carbsG: Math.round(carbsG * 10) / 10,
    fatG: Math.round(fatG * 10) / 10,
  }
}

/**
 * The most alcohol believed of 100 g of anything. The strongest spirits sold (about 75% by volume)
 * are near 70 g per 100 g by weight.
 */
export const MAX_ALCOHOL_PER_100G = 70

/** An ingredient as the food scan's model fills it (`ScanIngredientSchema`). */
export type ScannedIngredient = NutritionIngredient & { alcoholPer100g?: number }

/** The model's alcohol figure, capped: never more than the strongest spirit, nor than the macros leave room for. */
function cappedAlcoholPer100g(ing: ScannedIngredient): number {
  const room = 100 - pos(ing.proteinPer100g) - pos(ing.carbsPer100g) - pos(ing.fatPer100g)
  return clamp(pos(ing.alcoholPer100g), 0, clamp(room, 0, MAX_ALCOHOL_PER_100G))
}

/**
 * #5267. The model's alcohol figure used up: it comes back on no ingredient. An ingredient's alcohol
 * counts only when the model's own calories support it — stated, and within the 40% limit of its
 * macros plus 7 kcal per gram, both ways the limit is applied (`sumIngredients` measures against the
 * figure from the food, `sanitiseNutrition` against the stated one). That ingredient is marked
 * `statedEnergy`, so no later total or log cuts it back to its macros. Any other alcohol counts as
 * none. So code never writes more calories than the model said: an invented alcohol figure cannot
 * add any.
 */
export function settleAlcohol(ingredients: ScannedIngredient[]): NutritionIngredient[] {
  return ingredients.map(scanned => {
    const { alcoholPer100g: _used, ...ing } = scanned
    const alcohol = cappedAlcoholPer100g(scanned)
    if (!(alcohol > 0)) return ing
    const expected = macroKcal({
      proteinG: pos(ing.proteinPer100g), carbsG: pos(ing.carbsPer100g), fatG: pos(ing.fatPer100g),
    }) + KCAL_PER_ALCOHOL_G * alcohol
    const stated = pos(ing.caloriesPer100g)
    const supported = stated > 0 && Math.abs(stated - expected) <= ATWATER_DEVIATION_LIMIT * Math.min(stated, expected)
    return supported ? { ...ing, statedEnergy: true } : ing
  })
}

/**
 * #5267. A scanned meal's totals, repaired. The food in it is pooled and repaired exactly as a meal
 * without a drink is; the drinks (`settleAlcohol`) are added beside it with their calories as checked.
 */
export function sanitiseScanMeal(fields: RawNutrition, ingredients: NutritionIngredient[]): RawNutrition {
  const totals = sumIngredients(ingredients)
  const drinks = ingredients.filter(i => i.statedEnergy)
  if (drinks.length === 0) return sanitiseNutrition({ ...fields, ...totals })
  const rest = ingredients.filter(i => !i.statedEnergy)
  const drink = sumIngredients(drinks)
  const food = rest.length > 0 ? sanitiseNutrition({ ...sumIngredients(rest), confidence: fields.confidence }) : null
  return sanitiseNutrition({
    ...fields,
    servingSizeG: totals.servingSizeG,
    calories: drink.calories + pos(food?.calories),
    proteinG: drink.proteinG + pos(food?.proteinG),
    carbsG: drink.carbsG + pos(food?.carbsG),
    fatG: drink.fatG + pos(food?.fatG),
    confidence: food ? food.confidence : fields.confidence,
  }, { statedEnergy: true })
}

export interface RawNutrition {
  name?: string
  brand?: string
  servingSizeG?: number
  calories?: number
  proteinG?: number
  carbsG?: number
  fatG?: number
  fiberG?: number
  sugarG?: number
  sodiumMg?: number
  satFatG?: number
  confidence?: string
  notes?: string
  ingredients?: NutritionIngredient[]
  // NO `imageDataUri` here, deliberately (BF-70). `sanitiseNutrition` spreads its input, so it
  // would carry one — but every caller builds its argument from numeric fields alone, so
  // `s.imageDataUri` was `undefined` on every call. Declaring the field is what made that read
  // TYPECHECK, and `create-food-item.ts` did exactly that: `imageDataUri: s.imageDataUri ?? null`,
  // silently null, for as long as the barcode thumbnail feature had existed. The picture travels on
  // `NutritionScanResult` and is passed explicitly. `scripts/check-sanitiser-no-image-field.js`
  // keeps it off — a `@ts-expect-error` in a test cannot, because `tsconfig.json` excludes
  // `**/__tests__/**` from tsc entirely.
}

function pos(v: unknown): number { return Math.max(0, Number(v) || 0) }
const tenth = (g: number): number => Math.round(g * 10) / 10

/**
 * How far a stated calorie figure may sit from its own macros before it is not to be trusted.
 *
 * `sanitiseNutrition` *rewrites* calories past this; `macroCalorieDisagreement` only *reports*.
 * They share the number on purpose — a second threshold somewhere else would mean a row the UI
 * calls fine and the sanitiser silently rewrites, or the reverse.
 */
export const ATWATER_DEVIATION_LIMIT = 0.4

/**
 * Where a disagreement becomes worth telling the user about.
 *
 * Deliberately tighter than the rewrite limit: between the two the numbers stand as given but the
 * row should not look verified. Below it is ordinary rounding — food labels round, and Atwater
 * factors are approximations — so warning there would train people to ignore the warning.
 */
export const MACRO_MISMATCH_VISIBLE_LIMIT = 0.15

/**
 * How far a row's macros are from its own stated calories, as a fraction, or null when there is
 * nothing to compare.
 *
 * Open Food Facts is filled in field by field by different contributors, so a product can state
 * 96 kcal beside 5P/3C/10F — 122 kcal by Atwater, 27% out. That is under the sanitiser's rewrite
 * threshold, so the row lands as-is and the user picks it off a list believing both numbers.
 */
export function macroCalorieDisagreement(
  r: { calories?: number; proteinG?: number; carbsG?: number; fatG?: number },
): number | null {
  const calories = pos(r.calories)
  if (!(calories > 0)) return null
  const fromMacros = pos(r.proteinG) * KCAL_PER_G.protein + pos(r.carbsG) * KCAL_PER_G.carbs + pos(r.fatG) * KCAL_PER_G.fat
  if (!(fromMacros > 0)) return null
  return Math.abs(calories - fromMacros) / calories
}

/**
 * What the "calories don't match the macros" warning shows, or null when there is nothing to warn
 * about: the Atwater figure the macros come to, once the disagreement is past
 * `MACRO_MISMATCH_VISIBLE_LIMIT`. One answer for the current app's warning and TrainingAi Preview's
 * (#3725), so the two cannot disagree about which rows look unverified.
 */
export function macroCalorieWarning(
  r: { calories?: number; proteinG?: number; carbsG?: number; fatG?: number },
): { fromMacros: number } | null {
  const off = macroCalorieDisagreement(r)
  if (off == null || off <= MACRO_MISMATCH_VISIBLE_LIMIT) return null
  return {
    fromMacros: Math.round(
      pos(r.proteinG) * KCAL_PER_G.protein + pos(r.carbsG) * KCAL_PER_G.carbs + pos(r.fatG) * KCAL_PER_G.fat,
    ),
  }
}

/** `statedEnergy` marks figures read from the food database, whose calories are the label's (#5261). */
export function sanitiseNutrition(r: RawNutrition, { statedEnergy = false } = {}): RawNutrition {
  let protein  = pos(r.proteinG)
  let carbs    = pos(r.carbsG)
  let fat      = pos(r.fatG)
  let calories = pos(r.calories)
  let serving  = pos(r.servingSizeG)
  const fiber  = pos(r.fiberG)
  const sugar  = pos(r.sugarG)
  let satFat   = pos(r.satFatG)
  const sodium = pos(r.sodiumMg)

  // Serving size sanity. Rounded before the caps below, as it is stored: capped against the
  // unrounded serving, a 58.1 g serving kept 58.1 g of fat while the serving became 58 g, and a second
  // pass (the server repairs a pushed scan again) cut the fat to 58 g, so Preview's read-back of the
  // food never matched (#3638).
  serving = Math.round(clamp(serving || 100, 1, 2000))

  // Macro density caps per serving (extremely generous upper bounds)
  const maxFatG    = serving * 1.0   // fat can't exceed serving weight
  const maxProtein = serving * 1.0
  const maxCarbs   = serving * 1.0

  protein = clamp(protein, 0, maxProtein)
  carbs   = clamp(carbs,   0, maxCarbs)
  fat     = clamp(fat,     0, maxFatG)

  // Saturated fat can't exceed total fat
  satFat = clamp(satFat, 0, fat)

  // Expected calories from macros (Atwater factors)
  const calFromMacros = protein * KCAL_PER_G.protein + carbs * KCAL_PER_G.carbs + fat * KCAL_PER_G.fat

  // A model can invent either figure, so calories more than 40% off the macros give way to them.
  // A database label cannot be judged that way: alcohol, sugar alcohols and macros nobody filled in
  // are ordinary. Its energy gives way only when it is also past pure fat (900 kcal per 100 g;
  // the half gram is what rounding the serving above can take off). Both, so that a figure the
  // model repair keeps is never changed here: an older app has already saved that one.
  // A database food is judged on the figures as they will be stored, so that a second pass (the
  // server repairs an upload again) reaches the same answer.
  const stated = statedEnergy ? Math.min(Math.round(calories), 3000) : calories
  const fromMacros = statedEnergy
    ? macroKcal({ proteinG: tenth(protein), carbsG: tenth(carbs), fatG: tenth(fat) })
    : calFromMacros
  const deviation = stated > 0 ? Math.abs(stated - fromMacros) / stated : 1
  const distrusted = deviation > ATWATER_DEVIATION_LIMIT
    && (!statedEnergy || stated > KCAL_PER_G.fat * (serving + 0.5))
  // Unreliable or missing calories give way to the macros.
  calories = distrusted || stated === 0 ? Math.round(fromMacros) : stated

  // Calorie cap (single item unlikely to exceed 3000 kcal). Before the fat check, which reads it:
  // applied after, a second pass found fat above the capped calories and cut it (#3638).
  calories = clamp(calories, 0, 3000)

  // If fat alone (×9) exceeds total calories by >20%, fat was hallucinated — recalculate.
  // Not for a database label: the calories warning shows the mismatch and no model made the fat up.
  if (!statedEnergy && fat * KCAL_PER_G.fat > calories * 1.2 && protein * KCAL_PER_G.protein + carbs * KCAL_PER_G.carbs < calories) {
    // To 0.1 g, as it is stored. To a whole gram, a food of a few kcal came out further off its calories
    // than it went in, and the server's second pass then changed them (#5332).
    fat = Math.max(0, tenth((calories - protein * KCAL_PER_G.protein - carbs * KCAL_PER_G.carbs) / KCAL_PER_G.fat))
    satFat = clamp(satFat, 0, fat)
  }

  // Downgrade confidence if we had to make corrections
  const corrected = (
    fat !== pos(r.fatG) ||
    protein !== pos(r.proteinG) ||
    carbs !== pos(r.carbsG) ||
    distrusted
  )
  const confidence = corrected
    ? (r.confidence === 'high' ? 'medium' : 'low')
    : r.confidence

  return {
    ...r,
    servingSizeG: serving,
    calories:     Math.round(calories),
    proteinG:     Math.round(protein  * 10) / 10,
    carbsG:       Math.round(carbs    * 10) / 10,
    fatG:         Math.round(fat      * 10) / 10,
    fiberG:       Math.round(fiber    * 10) / 10,
    sugarG:       Math.round(sugar    * 10) / 10,
    satFatG:      Math.round(satFat   * 10) / 10,
    sodiumMg:     Math.round(sodium),
    confidence,
  }
}

/**
 * #2876. A food the user typed in, kept as typed. Only the shape is normalised: negatives and junk
 * become 0, a missing serving becomes the routes' 100 g default, calories round to the integer column
 * and grams to 0.1 (the precision `food-item-identity.ts` compares at). The schema has already rejected the impossible (`FoodItemFieldsSchema`).
 *
 * `sanitiseNutrition` is the wrong tool here. It repairs a SCAN, where the model can invent either
 * figure, so it reads untouched macro fields as "0 g" and a 50 kcal entry with them as a 100%
 * deviation, then trusts the macros: the food was saved at 0 kcal. A person who knows the calories
 * but not the macros is the common case for a hand-entered food.
 *
 * The one gap filled is the opposite case: calories left at 0 with macros typed. A food with 20 g
 * of protein is not 0 kcal, and a 0 there is the field's default, not a measurement. So calories come
 * from the macros (Atwater) only when the user gave none.
 */
export function normaliseHandEnteredNutrition(r: RawNutrition): RawNutrition {
  const protein = pos(r.proteinG)
  const carbs   = pos(r.carbsG)
  const fat     = pos(r.fatG)
  const typed   = pos(r.calories)
  const calories = typed > 0
    ? typed
    : protein * KCAL_PER_G.protein + carbs * KCAL_PER_G.carbs + fat * KCAL_PER_G.fat
  return {
    ...r,
    // To 0.1 g, not the scan's whole grams: the column is a double, and 100.5 g typed is 100.5 g.
    servingSizeG: Math.round((pos(r.servingSizeG) || 100) * 10) / 10,
    calories:     Math.round(calories),
    proteinG:     Math.round(protein * 10) / 10,
    carbsG:       Math.round(carbs   * 10) / 10,
    fatG:         Math.round(fat     * 10) / 10,
    fiberG:       Math.round(pos(r.fiberG)  * 10) / 10,
    sugarG:       Math.round(pos(r.sugarG)  * 10) / 10,
    satFatG:      Math.round(pos(r.satFatG) * 10) / 10,
    sodiumMg:     Math.round(pos(r.sodiumMg)),
  }
}

/**
 * #2876. The one choice every food-item write makes: a hand-entered food keeps its values
 * (`normaliseHandEnteredNutrition`); anything a scan, lookup or model produced gets
 * `sanitiseNutrition`, which keeps the stated energy of a database food (`isDatabaseSource`). `source` is the `food_items.source` value, and an
 * absent one means hand-entered, matching the routes' `source ?? 'manual'` default and
 * `scanOriginToSource`. Called by the web route, the offline push branch, the device's
 * `createFoodItem` and the native app, so the two rules cannot be applied differently on the way in.
 */
export function sanitiseFoodItemNutrition(
  r: RawNutrition,
  // `string`, not the column's union: the native app's models type it loosely, and anything that is
  // not 'manual' is treated as a scan — the repair is the safe default for an unknown origin.
  source: string | null | undefined,
): RawNutrition {
  if (source == null || source === 'manual') return normaliseHandEnteredNutrition(r)
  return sanitiseNutrition(r, { statedEnergy: isDatabaseSource(source) })
}

/**
 * A barcode scan or a name search. `'text'` is the column's word for a search hit; a photo or a
 * description is `'ai'`, and must stay so or it loses the model repair.
 */
function isDatabaseSource(source: string): boolean {
  return source === 'barcode' || source === 'text'
}

/**
 * #5261. The `source` to upload an already repaired food under, for an app that can meet a server
 * from before the database rule. That server would cut a beer's calories to its macros' sum, the
 * app's read-back would never match, and the food would sit in Sync health. Such a food goes up as
 * 'manual', which both servers keep as sent (the choice `lookupHitSource` already makes).
 */
export function sourceEveryServerKeeps<S extends string>(r: RawNutrition, source: S): S | 'manual' {
  if (!isDatabaseSource(source)) return source
  const old = sanitiseNutrition(r)
  const kept = (['servingSizeG', 'calories', 'proteinG', 'carbsG', 'fatG'] as const)
    .every(key => old[key] === r[key])
  return kept ? source : 'manual'
}
