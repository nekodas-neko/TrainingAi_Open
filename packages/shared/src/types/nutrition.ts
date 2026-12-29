export interface MealType {
  id: string
  userId: string
  name: string
  emoji: string
  sortOrder: number
  timeStartHour: number
  timeEndHour: number
  remindersEnabled: boolean
  required: boolean
  createdAt: Date
}

export interface FoodItem {
  id: string
  userId: string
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
  source: 'ai' | 'barcode' | 'manual' | 'text'
  barcode?: string
  region: string
  /** BF-35. A capped base64 thumbnail, not a URL — `food_items` is read local-first and a URL
   *  renders nothing offline. Absent is the normal case; BF-32's placeholder tile covers it. */
  imageDataUri?: string | null
  createdAt: Date
}

export interface FoodLog {
  id: string
  userId: string
  date: string
  mealTypeId: string
  foodItemId: string
  quantityMultiplier: number
  loggedAt: Date
  /** BF-39. The saved meal this row came from, when it came from one. WHAT was eaten. */
  savedMealId?: string | null
  /** BF-39. One id per logging OCCASION. Two servings of the same meal on one day share
   *  `savedMealId` and differ here, which is why the diary groups on this and not on that. */
  mealGroupId?: string | null
  /**
   * BF-97. The group's own name, for a group that has no saved meal to be named from — a scanned
   * dish. Denormalised onto every row of the group, because a group IS the rows sharing a
   * `mealGroupId` and there is no group table to join to offline.
   *
   * Null on a saved-meal group, which takes its name from `savedMealId`, and on every row logged
   * before this column existed.
   */
  mealGroupName?: string | null
}

export interface FoodLogWithItem extends FoodLog {
  /**
   * #3486. `deletedAt` is when the server retired the food (merged into a keeper, #2417). A day list
   * still returns logs that point at a retired food, and a device hydrating them must not re-create
   * it. Only the day list sets it; absent elsewhere. A string once it has crossed JSON.
   */
  foodItem: FoodItem & { deletedAt?: Date | string | null }
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  sugarG?: number
  sodiumMg?: number
  satFatG?: number
}

export interface SavedMealItem {
  id: string
  savedMealId: string
  foodItemId: string
  quantityMultiplier: number
  foodItem: FoodItem
}

export interface SavedMeal {
  id: string
  userId: string
  name: string
  /** Portions the recipe makes. `totals` is the WHOLE recipe; divide by this for one portion. */
  servings: number
  /** A small WebP thumbnail as a base64 data URI, or null. Capped — see `nutrition/meal-image.ts`. */
  imageDataUri: string | null
  createdAt: Date
  /**
   * When this meal was last EATEN — `max(food_logs.logged_at)` for it, or null if never.
   *
   * Derived on read, never stored: a "last used" column needs a write on every log and an un-write
   * on every delete, and it is wrong forever the first time either is missed (CLAUDE.md, Stored
   * Counters). Absent from a payload that predates BF-39, so treat `undefined` as unknown rather
   * than as never-used.
   */
  lastUsedAt?: Date | null
  /**
   * Meal types this meal is eligible for (BF-11e), so a planner does not put pancakes at dinner.
   *
   * Soft-deleted meal types are filtered out on read, not deleted from the join table — restoring a
   * type restores its tags. An empty array therefore means "no tags", never "tags we could not
   * resolve". On a WRITE, `undefined` means "not mentioned, leave the stored tags alone" and `[]`
   * means "clear them" — the same distinction `imageDataUri` draws, and load-bearing for the same
   * reason: a save from a surface that has no tag picker must not wipe tags set elsewhere.
   */
  mealTypeIds: string[]
  items: SavedMealItem[]
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number }
}

/** A targets write: a number sets the column, `null` clears it, `undefined` leaves it alone. */
export type NutritionTargetsInput = {
  calories?: number | null
  proteinG?: number | null
  carbsG?: number | null
  fatG?: number | null
  fiberG?: number | null
}

export interface NutritionTargets {
  id?: string
  userId: string
  calories?: number
  proteinG?: number
  carbsG?: number
  fatG?: number
  fiberG?: number
  updatedAt?: Date
}

export interface NutritionIngredient {
  name: string
  weightG: number
  caloriesPer100g: number
  proteinPer100g: number
  carbsPer100g: number
  fatPer100g: number
  /**
   * #3749. True when no saved food or bundled reference matched this ingredient's name, so its
   * per-100 g values are the model's own estimate. Absent means the values came from code (or the
   * ingredient never passed through the resolver: a saved meal, a hand-built one). Optional so an
   * older client parses a response that carries it, and the plan-save schema strips it.
   */
  estimated?: boolean
  /**
   * #5270. True when the figures were copied from a saved food that keeps its stated calories (a
   * barcode, a name search, or typed by hand) — or, on a scanned drink, were checked on the server
   * with its alcohol (#5267) — so logging them must not repair the calories from the macros. Set by
   * code only, never by a model. Stored with a plan meal's ingredients.
   */
  statedEnergy?: boolean
  // Client-only stable identity for editable-list rendering (never sent to/from the
  // server) — a refine/new scan replaces the whole array, and keying by index carries
  // stale input/focus state into the wrong row when the ingredient count changes.
  clientId?: string
}

/** How a scan result was produced. `photo`/`text`/`url` are the model; the other two are Open Food Facts. */
export type ScanOrigin = 'barcode' | 'search' | 'photo' | 'text' | 'url'

export interface NutritionScanResult {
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
  confidence: 'high' | 'medium' | 'low'
  notes?: string
  ingredients?: NutritionIngredient[]
  /** BF-35. Set by the barcode/search routes when Open Food Facts had a thumbnail and it fetched
   *  cleanly. Always optional: a picture must never be able to fail a nutrition lookup. */
  imageDataUri?: string | null
  /**
   * BF-70. Which route identified this food, so a caller can record HOW rather than guess.
   *
   * The two signals already here cannot answer it. `confidence` is `'high'` from
   * `offProductToNutrition` for **both** OFF routes and is set by the photo scan too, so it means
   * "came from a scan" and nothing more — which is why every barcode-scanned food was stored as
   * `'ai'`. And `notes` is model-authored prose on the photo path, so keying behaviour off it
   * would be gating on LLM output.
   *
   * OR-205: `/api/nutrition/scan` sets `'photo'`, `'text'` or `'url'` by which input it read. It set
   * nothing before, so every model scan reached `scanOriginToSource`'s confidence fallback, and the
   * model's self-reported confidence decided the stored `source`.
   *
   * #5267: left off a scanned drink whose calories the model repair would cut, so it stores 'manual'.
   */
  origin?: ScanOrigin
  /**
   * LB-158. The code that identified this product, echoed by `/api/nutrition/barcode`. Same
   * reason as `origin` above: the caller builds a `food_items` row several steps later, and the
   * code is not recoverable from anything else on this object. `food_items.barcode` has existed
   * since the column was added and held nothing — 341 rows, zero codes, 42 of them scanned.
   */
  barcode?: string
}

// ── Meal Plan (Q-186) ──────────────────────────────────────────────────────────

/** 'all' when one set of macros covers every day; otherwise a 'training'/'rest' pair. */
export type MealPlanDayType = 'all' | 'training' | 'rest'

export type DietaryCategory = 'allergen' | 'diet_pattern' | 'dislike'
export type DietarySeverity = 'avoid' | 'allergy'

export interface DietaryRestriction {
  id: string
  code: string
  label: string
  category: DietaryCategory
  /** Also matched by search, so "milk" finds Dairy and "shellfish" finds Crustacean. */
  synonyms: string[]
  sortOrder: number
}

export interface UserDietaryRestriction {
  restrictionId: string
  code: string
  label: string
  category: DietaryCategory
  severity: DietarySeverity
  /** The catalogue's other names for it ("almond" for Tree nuts); the allergy filter matches these too. */
  synonyms: string[]
  /** Names the allergy filter matches only as a whole word ("oat" for Wheat, never "goat"), #4653. */
  wholeWords: string[]
}

export interface MealPlanMeal {
  id: string
  variantId: string
  mealTypeId: string | null
  savedMealId: string | null
  position: number
  name: string
  notes: string | null
  targetCalories: number
  targetProteinG: number
  targetCarbsG: number
  targetFatG: number
  /** What the meal is actually made of, snapshotted at save time (Q-192). Empty for older plans. */
  ingredients: NutritionIngredient[]
  /** 'HH:MM' local, from the training-time split. Null on plans saved before this was stored. */
  suggestedTime: string | null
}

export interface MealPlanVariant {
  id: string
  mealPlanId: string
  dayType: MealPlanDayType
  targetCalories: number
  targetProteinG: number
  targetCarbsG: number
  targetFatG: number
  meals: MealPlanMeal[]
}

export interface MealPlan {
  id: string
  userId: string
  name: string
  isActive: boolean
  mealsPerDay: number
  targetCalories: number
  targetProteinG: number
  targetCarbsG: number
  targetFatG: number
  /** 'HH:MM' local, or null when the user has no usual training time. */
  trainingTime: string | null
  stores: string[]
  excludedFoods: string[]
  /** The restriction set as it stood at generation time, so an old plan explains itself. */
  restrictionsSnapshot: { code: string; label: string; severity: DietarySeverity }[]
  /** Optional free-text hint, secondary to the structured picker — never a guaranteed filter. */
  avoidNote: string | null
  generatedAt: Date
  lastReviewedAt: Date | null
  createdAt: Date
  updatedAt: Date
  variants: MealPlanVariant[]
}
