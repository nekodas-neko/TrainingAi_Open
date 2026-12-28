import { eq, and, inArray, gt, gte, lte, asc, desc, sql, isNull, or } from 'drizzle-orm'
import { NotFoundError, UserFacingError, SavedMealDeletedError, FoodLogDeletedError } from '@trainingai/shared/errors'
import { resolveEatenAt } from '@trainingai/shared/nutrition/eaten-at'
import { findDuplicateFoodItem, identityCalories, text as foldText } from '@trainingai/shared/nutrition/food-item-identity'
import { lookAlikeFactor, lookAlikeKey } from '@trainingai/shared/nutrition/food-merge'
import { quantityMultiplierInRange } from '@trainingai/shared/nutrition/quantity-bounds'
import { wholeCalorieTarget } from '@trainingai/shared/validation/goal-bounds'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import type { DayNutrientRow, SlotDayRow } from '@trainingai/shared/nutrition/nutrient-days'
import { summariseSupplementDay } from '@trainingai/shared/nutrition/supplement-day-totals'
import type { SupplementDayLog, SupplementDayContributionRow, SupplementLogReadbackRow } from '@trainingai/shared/types/supplement'
import { randomUUID } from 'node:crypto'
import type { getDb } from '../client'
import * as s from '../schema'
import { lockAccountRow } from '@/lib/coach/lock-wait'
import type {
  MealType, FoodItem, FoodLog, FoodLogWithItem,
  SavedMeal, SavedMealItem, NutritionTargets, NutritionTargetsInput,
} from '@trainingai/shared/types/nutrition'

type Db = ReturnType<typeof getDb>

// ── Row Mappers ────────────────────────────────────────────────────────────────

export function rowToMealType(r: typeof s.mealTypes.$inferSelect): MealType {
  return {
    id: r.id, userId: r.userId, name: r.name, emoji: r.emoji,
    sortOrder: r.sortOrder, timeStartHour: r.timeStartHour,
    timeEndHour: r.timeEndHour, remindersEnabled: r.remindersEnabled,
    required: r.required,
    createdAt: r.createdAt,
  }
}

export function rowToFoodItem(r: typeof s.foodItems.$inferSelect): FoodItem {
  return {
    id: r.id, userId: r.userId, name: r.name,
    brand: r.brand ?? undefined,
    servingSizeG: r.servingSizeG, calories: r.calories,
    proteinG: r.proteinG, carbsG: r.carbsG, fatG: r.fatG,
    fiberG: r.fiberG ?? undefined, sugarG: r.sugarG ?? undefined,
    sodiumMg: r.sodiumMg ?? undefined, satFatG: r.satFatG ?? undefined,
    source: r.source as FoodItem['source'],
    barcode: r.barcode ?? undefined, region: r.region,
    imageDataUri: r.imageDataUri ?? null,
    createdAt: r.createdAt,
  }
}

export function rowToFoodLog(r: typeof s.foodLogs.$inferSelect): FoodLog {
  return {
    id: r.id, userId: r.userId, date: r.date,
    mealTypeId: r.mealTypeId, foodItemId: r.foodItemId,
    savedMealId: r.savedMealId ?? null, mealGroupId: r.mealGroupId ?? null,
    mealGroupName: r.mealGroupName ?? null,
    quantityMultiplier: r.quantityMultiplier, loggedAt: r.loggedAt,
  }
}

export function computeLogMacros(
  // Only the nutrient fields are read, so a caller can pass a narrow row (#4951: the weekly summary
  // selects just these columns, never the food's photo).
  item: Pick<FoodItem, 'calories' | 'proteinG' | 'carbsG' | 'fatG'> &
    Partial<Pick<FoodItem, 'fiberG' | 'sugarG' | 'sodiumMg' | 'satFatG'>>,
  qty: number,
): Pick<FoodLogWithItem, 'calories' | 'proteinG' | 'carbsG' | 'fatG' | 'fiberG' | 'sugarG' | 'sodiumMg' | 'satFatG'> {
  const r = (n: number) => Math.round(n * 10) / 10
  return {
    calories: Math.round(item.calories * qty),
    proteinG: r(item.proteinG * qty),
    carbsG:   r(item.carbsG * qty),
    fatG:     r(item.fatG * qty),
    fiberG:   item.fiberG != null ? r(item.fiberG * qty) : undefined,
    sugarG:   item.sugarG != null ? r(item.sugarG * qty) : undefined,
    sodiumMg: item.sodiumMg != null ? r(item.sodiumMg * qty) : undefined,
    satFatG:  item.satFatG != null ? r(item.satFatG * qty) : undefined,
  }
}

// ── Meal Types ─────────────────────────────────────────────────────────────────

export async function listMealTypes(db: Db, userId: string): Promise<MealType[]> {
  const rows = await db.select().from(s.mealTypes)
    .where(and(eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))
    // created_at breaks a sort_order tie, so plan-meal type derivation (LA-172) picks the same type
    // here as the backfill migration does.
    .orderBy(asc(s.mealTypes.sortOrder), asc(s.mealTypes.createdAt))
  return rows.map(rowToMealType)
}

export async function createMealType(db: Db, userId: string, data: Omit<MealType, 'id' | 'userId' | 'createdAt'>): Promise<MealType> {
  const [r] = await db.insert(s.mealTypes).values({ userId, ...data }).returning()
  return rowToMealType(r)
}

export async function updateMealType(db: Db, id: string, userId: string, data: Partial<Omit<MealType, 'id' | 'userId' | 'createdAt'>>): Promise<MealType> {
  // Every field of the PUT schema is optional, so `{}` parses — and Drizzle's `.set({})` throws
  // "No values to set", which the route answered as a 500 on an otherwise valid request. Found by
  // Q-482's probe, which sends `{}`; every sibling PATCH route already handled this, so it is the
  // one route, not a class. Guarded here rather than at the route so a second caller cannot repeat it.
  if (Object.keys(data).length === 0) throw new UserFacingError('No fields to update', 400)
  // RV-33: column by column, the way its ~20 siblings already do. Passing `data` into `.set()`
  // wholesale was safe only because its one caller validates with a `.strict()` Zod schema — the
  // guarantee lived at the route, so a second caller would inherit nothing, and `userId`/`createdAt`
  // are settable column keys whatever the TypeScript `Omit<>` says (it is compile-time only).
  const patch: Partial<typeof s.mealTypes.$inferInsert> = {}
  if (data.name !== undefined)             patch.name = data.name
  if (data.emoji !== undefined)            patch.emoji = data.emoji
  if (data.sortOrder !== undefined)        patch.sortOrder = data.sortOrder
  if (data.timeStartHour !== undefined)    patch.timeStartHour = data.timeStartHour
  if (data.timeEndHour !== undefined)      patch.timeEndHour = data.timeEndHour
  if (data.remindersEnabled !== undefined) patch.remindersEnabled = data.remindersEnabled
  if (data.required !== undefined)         patch.required = data.required
  // A body of only unknown keys reaches the same "No values to set" throw the guard above exists to
  // prevent, so it gets the same refusal rather than a 500.
  if (Object.keys(patch).length === 0) throw new UserFacingError('No fields to update', 400)
  const [r] = await db.update(s.mealTypes)
    .set(patch)
    .where(and(eq(s.mealTypes.id, id), eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))
    .returning()
  if (!r) throw new NotFoundError('Meal type')
  return rowToMealType(r)
}

/**
 * Soft-delete. A meal type with **live** food logs still refuses to go — that guard is deliberate,
 * and unchanged.
 *
 * What changed (Q-179) is what happens once those logs are deleted. The probe counted soft-deleted
 * logs too, so deleting your last food log left the meal type citing a log you could no longer see
 * — undeletable from then on, permanently, with nothing the user could do about it. Filtering the
 * probe alone is not the fix either: `food_logs.meal_type_id` is ON DELETE RESTRICT, so the hard
 * DELETE then fails on the foreign key and the clean domain error becomes a 500. Both directions
 * are pinned by test, because the one-directional version passed.
 *
 * Soft-deleting sidesteps the RESTRICT entirely: the soft-deleted logs keep pointing at a row that
 * still exists, so their sync tombstones survive and no unsynced device can resurrect them.
 */
export async function countLiveFoodLogsForMealType(db: Db, userId: string, mealTypeId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(s.foodLogs)
    .where(and(
      eq(s.foodLogs.mealTypeId, mealTypeId),
      eq(s.foodLogs.userId, userId),
      isNull(s.foodLogs.deletedAt),
    ))
  return row?.n ?? 0
}

/**
 * Thrown when a delete is refused because logs point at the meal type. Carries the count, so the
 * caller can say *"Afternoon Meal has 34 entries"* rather than *"reassign them first"* — a 409 that
 * names a number and offers the fix is a different product from one that names a number and stops
 * (Q-412).
 */
export class MealTypeHasLogsError extends Error {
  constructor(readonly logCount: number) {
    super('MEAL_TYPE_HAS_LOGS')
    this.name = 'MealTypeHasLogsError'
  }
}

/**
 * Move every live log off `fromId` and onto `toId`, then soft-delete `fromId` — **one transaction**,
 * because a reassign that succeeds and a delete that then fails leaves the user halfway with no way
 * back (Q-412).
 *
 * **The moved rows are re-stamped through `resolveEatenAt` against the NEW window**, per Q-413. A
 * 3 pm snack reassigned to Lunch would otherwise keep a 15:00 stamp sitting outside Lunch's 12–15h
 * window — the exact inconsistency the move was meant to tidy. This is done in TypeScript rather
 * than a second SQL copy of the midpoint arithmetic: the SQL in migration 203 is a one-off
 * historical correction, and every *live* path goes through the one implementation.
 *
 * One UPDATE regardless of how many rows moved, and it is scoped to `user_id` like every other
 * write here.
 */
export async function reassignAndDeleteMealType(
  db: Db, userId: string, fromId: string, toId: string,
): Promise<{ moved: number }> {
  if (fromId === toId) throw new UserFacingError('Pick a different meal type to move the entries to')

  const [target] = await db.select({
    timeStartHour: s.mealTypes.timeStartHour,
    timeEndHour:   s.mealTypes.timeEndHour,
  }).from(s.mealTypes)
    .where(and(eq(s.mealTypes.id, toId), eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))
    .limit(1)
  if (!target) throw new NotFoundError('Meal type')

  const [{ timezone } = { timezone: DEFAULT_TZ }] = await db
    .select({ timezone: s.users.timezone }).from(s.users).where(eq(s.users.id, userId)).limit(1)
  const tz = timezone ?? DEFAULT_TZ
  const window = { timeStartHour: target.timeStartHour, timeEndHour: target.timeEndHour }

  return db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    const rows = await tx.select({ id: s.foodLogs.id, date: s.foodLogs.date, loggedAt: s.foodLogs.loggedAt })
      .from(s.foodLogs)
      .where(and(
        eq(s.foodLogs.mealTypeId, fromId),
        eq(s.foodLogs.userId, userId),
        isNull(s.foodLogs.deletedAt),
      ))

    // One statement per row, on purpose: each row resolves against its own `date`, so there is no
    // single timestamp to set. This is a settings action bounded by one meal type's history, not a
    // hot path, and a row-count-shaped optimisation here would trade clarity for nothing measurable.
    // `updated_at` is the sync cursor — bumping it is what carries the move out to every device on
    // the next pull, so it is not incidental.
    for (const r of rows) {
      await tx.update(s.foodLogs)
        .set({
          mealTypeId: toId,
          loggedAt:   resolveEatenAt({ date: r.date, window, at: r.loggedAt, tz }),
          updatedAt:  new Date(),
        })
        .where(and(eq(s.foodLogs.id, r.id), eq(s.foodLogs.userId, userId)))
    }

    if (rows.length) await tx.update(s.mealLoggingStatuses)
      .set({ retired: true, updatedAt: new Date() })
      .where(and(eq(s.mealLoggingStatuses.userId, userId), eq(s.mealLoggingStatuses.mealTypeId, fromId), inArray(s.mealLoggingStatuses.logDate, [...new Set(rows.map(row => row.date))])))

    await tx.update(s.mealTypes)
      .set({ deletedAt: new Date() })
      .where(and(eq(s.mealTypes.id, fromId), eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))

    return { moved: rows.length }
  })
}

// RV-45. The MealTypeHasLogsError above is a different answer and is untouched; this only
// distinguishes "deleted it" from "there was nothing there". Note the predicate already excludes
// rows with a `deletedAt`, so re-deleting an already-deleted meal type now reports false — which is
// the honest answer, and matches what the route is being asked to tell the user.
export async function deleteMealType(db: Db, id: string, userId: string): Promise<boolean> {
  const logCount = await countLiveFoodLogsForMealType(db, userId, id)
  if (logCount > 0) throw new MealTypeHasLogsError(logCount)
  const rows = await db.update(s.mealTypes)
    .set({ deletedAt: new Date() })
    .where(and(eq(s.mealTypes.id, id), eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))
    .returning({ id: s.mealTypes.id })
  return rows.length > 0
}

/**
 * RV-48 — all of the ids or none of them.
 *
 * Every update was already scoped to the owner, so an id that was not theirs simply matched nothing
 * and the transaction committed anyway: the route answered `200 {"ok":true}` for an order that was
 * never applied. Returns false instead, and the pre-check runs inside the transaction so a partly
 * applied order is never committed.
 *
 * All-or-nothing rather than best-effort on purpose. A short list means the client is holding meal
 * types that no longer exist — a row deleted on another device is the realistic way there — and the
 * order it computed from that stale list is not the order the user would have chosen from the real
 * one. Applying the matching part of it commits an arrangement nobody asked for and reports success;
 * refusing tells the client to refetch, which is the only thing that can actually fix it.
 */
export async function reorderMealTypes(db: Db, userId: string, orderedIds: string[]): Promise<boolean> {
  return db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    // Every row is locked in id order before any is written: two saves of different arrangements
    // otherwise take them in opposite orders and deadlock each other (#5124).
    const live = await tx.select({ id: s.mealTypes.id }).from(s.mealTypes)
      .where(and(eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))
      .orderBy(s.mealTypes.id).for('no key update')
    const liveIds = new Set(live.map(r => r.id))
    if (orderedIds.some(id => !liveIds.has(id))) return false

    for (let i = 0; i < orderedIds.length; i++) {
      await tx.update(s.mealTypes)
        .set({ sortOrder: i })
        .where(and(eq(s.mealTypes.id, orderedIds[i]), eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt)))
    }
    return true
  })
}

export async function seedDefaultMealTypes(db: Db, userId: string): Promise<void> {
  // Deliberately counts soft-deleted rows too: this asks "has this user ever been seeded", not
  // "does this user have any live meal types". Filtering on `deleted_at IS NULL` would re-create
  // the six defaults for anyone who had deliberately deleted all of them.
  const existing = await db.select({ id: s.mealTypes.id }).from(s.mealTypes)
    .where(eq(s.mealTypes.userId, userId)).limit(1)
  if (existing.length > 0) return
  const defaults = [
    { name: 'Breakfast',       emoji: '🍳', sortOrder: 0, timeStartHour: 6,  timeEndHour: 10 },
    { name: 'Morning Snack',   emoji: '🍎', sortOrder: 1, timeStartHour: 10, timeEndHour: 12 },
    { name: 'Lunch',           emoji: '🥗', sortOrder: 2, timeStartHour: 12, timeEndHour: 15 },
    { name: 'Afternoon Snack', emoji: '🍪', sortOrder: 3, timeStartHour: 15, timeEndHour: 17 },
    { name: 'Dinner',          emoji: '🍽️', sortOrder: 4, timeStartHour: 17, timeEndHour: 21 },
    { name: 'Evening Snack',   emoji: '🌙', sortOrder: 5, timeStartHour: 21, timeEndHour: 24 },
  ]
  await db.insert(s.mealTypes).values(defaults.map(d => ({ userId, ...d })))
}

// ── Food Items ─────────────────────────────────────────────────────────────────

// `id` is only passed by the offline-sync push path (SYNC-O2), which mints the id
// client-side so it can log-reference it before the server confirms creation.
// ON CONFLICT DO NOTHING makes a re-push of the same mutation idempotent.
//
// `reuseExisting` (BF-38) returns the row the user already has instead of writing a second one.
// **It is off by default, and the default is the offline push path — deliberately.** That path
// mints the id on the device and a `food_logs` mutation is already queued against it; handing back
// a different id would leave that log referencing a row the server never created, and
// `food_logs.food_item_id` is `ON DELETE RESTRICT` against a foreign key that would then not exist.
// The offline path de-duplicates on the device instead, before the id is minted — see
// `packages/shared/src/nutrition/create-food-item.ts`. Interactive server callers, which use
// whatever id comes back, pass true.
export async function createFoodItem(
  db: Db, userId: string,
  data: Omit<FoodItem, 'id' | 'userId' | 'createdAt'> & { id?: string },
  opts: { reuseExisting?: boolean } = {},
): Promise<FoodItem> {
  const { id, ...rest } = data
  if (id) {
    const [inserted] = await db.insert(s.foodItems).values({ id, userId, ...rest })
      .onConflictDoNothing({ target: s.foodItems.id })
      .returning()
    if (inserted) return rowToFoodItem(inserted)
    // The id comes from the CLIENT, so a conflict means either this caller's own row — the
    // idempotent outbox retry this branch exists for — or somebody else's. Scoped on `userId`
    // because the unscoped read handed the second case back to the caller: another user's food
    // item, name and macros included, for the cost of guessing a uuid (RV-177).
    const [existing] = await db.select().from(s.foodItems)
      .where(and(eq(s.foodItems.id, id), eq(s.foodItems.userId, userId)))
    if (!existing) throw new UserFacingError('That food item id is already taken.', 409)
    // Issue 2684. A re-push of the same id is how a device tells us the saved copy of a food gained
    // a picture or a barcode (see `createFoodItem` in packages/shared). The insert above did
    // nothing, so without this the gap never reaches the server and the next pull would hand the
    // phone back the imageless row.
    return fillFoodItemGaps(db, userId, existing, rest)
  }
  if (opts.reuseExisting) {
    // Prefilter on `calories` alone: an integer column, so an exact comparison with no text
    // normalisation in SQL. Any duplicate must share it, and re-implementing the name/whitespace
    // normalisation in SQL would be the same formula in two languages, drifting from the day it
    // was written. `findDuplicateFoodItem` is the only thing that decides.
    const sameCalories = await db.select().from(s.foodItems)
      // #2417: a food merged into its keeper is no longer a candidate, or a fresh scan of it would
      // resolve to the retired row and the merge would have to be done again.
      .where(and(eq(s.foodItems.userId, userId), isNull(s.foodItems.deletedAt),
        eq(s.foodItems.calories, identityCalories(rest.calories))))
      .orderBy(asc(s.foodItems.createdAt))
    const duplicate = findDuplicateFoodItem(rest, sameCalories.map(rowToFoodItem))
    if (duplicate) {
      // Issue 2684. Handing back the saved copy must not throw away the picture and barcode this
      // scan just fetched when the saved copy lacks them.
      const [row] = await db.select().from(s.foodItems)
        .where(and(eq(s.foodItems.id, duplicate.id), eq(s.foodItems.userId, userId)))
      return row ? fillFoodItemGaps(db, userId, row, rest) : duplicate
    }
  }
  const [r] = await db.insert(s.foodItems).values({ userId, ...rest }).returning()
  return rowToFoodItem(r)
}

/**
 * Issue 2684. Fill a saved food's NULL picture and/or barcode from a later write of the same food.
 * Add-only: a value already stored is never overwritten (two products can share a name and
 * macros, and which picture is right is not ours to decide) and nothing is ever nulled. Scoped on
 * `userId`, so another user's row with the same id or name is untouched. The WHERE clause only
 * matches when there is a gap this write can fill, so a replay changes nothing. `barcode` has no
 * unique index, so filling one that another of the user's items carries violates nothing.
 */
async function fillFoodItemGaps(
  db: Db, userId: string, existing: typeof s.foodItems.$inferSelect,
  offered: { imageDataUri?: string | null; barcode?: string | null },
): Promise<FoodItem> {
  const image = offered.imageDataUri || null
  const barcode = offered.barcode?.trim() || null
  const canFillImage = existing.imageDataUri == null && image != null
  const canFillBarcode = existing.barcode == null && barcode != null
  if (!canFillImage && !canFillBarcode) return rowToFoodItem(existing)
  const [updated] = await db.update(s.foodItems).set({
    imageDataUri: sql`COALESCE(${s.foodItems.imageDataUri}, ${image}::text)`,
    barcode: sql`COALESCE(${s.foodItems.barcode}, ${barcode}::text)`,
  }).where(and(
    eq(s.foodItems.id, existing.id),
    eq(s.foodItems.userId, userId),
    or(
      and(isNull(s.foodItems.imageDataUri), sql`${image}::text IS NOT NULL`),
      and(isNull(s.foodItems.barcode), sql`${barcode}::text IS NOT NULL`),
    ),
  )).returning()
  return rowToFoodItem(updated ?? existing)
}

export async function searchFoodItems(db: Db, userId: string, query: string): Promise<FoodItem[]> {
  const rows = await db.select().from(s.foodItems)
    .where(and(
      eq(s.foodItems.userId, userId),
      isNull(s.foodItems.deletedAt),   // #2417: My Foods lists live rows only
      sql`lower(${s.foodItems.name}) like ${'%' + query.toLowerCase().replace(/%/g, '\\%').replace(/_/g, '\\_') + '%'} escape '\\'`,
    ))
    .orderBy(desc(s.foodItems.createdAt))
    .limit(20)
  return rows.map(rowToFoodItem)
}

/**
 * #3651. The user's live food carrying this exact barcode, newest first, as the current app's
 * local `getFoodItemByBarcode` reads it (live rows only, so a food the look-alike merge retired
 * resolves to its keeper, which the merge gave the barcode). TrainingAi Preview caches only part of
 * the library, so a re-scan checks here before Open Food Facts instead of saving a second row.
 * Trimmed, not normalised: a code is what the scanner read.
 */
export async function findFoodItemsByBarcode(db: Db, userId: string, barcode: string): Promise<FoodItem[]> {
  const code = barcode.trim()
  if (!code) return []
  const rows = await db.select().from(s.foodItems)
    .where(and(
      eq(s.foodItems.userId, userId),
      isNull(s.foodItems.deletedAt),
      eq(s.foodItems.barcode, code),
    ))
    .orderBy(desc(s.foodItems.createdAt))
    .limit(1)
  return rows.map(rowToFoodItem)
}

/**
 * #3749. The user's live foods whose name, folded for case and whitespace exactly as `text()` in
 * food-item-identity.ts folds it, is one of `names`. Every source is returned: which origins are
 * trusted is `resolveIngredientDensity`'s decision, made in shared code where it is tested. Scoped on
 * `userId` in the WHERE, so another user's food is never read.
 */
export async function listFoodItemsByNames(db: Db, userId: string, names: readonly string[]): Promise<FoodItem[]> {
  const folded = [...new Set(names.map(foldText).filter(Boolean))].slice(0, 200)
  if (folded.length === 0) return []
  const rows = await db.select().from(s.foodItems)
    .where(and(
      eq(s.foodItems.userId, userId),
      isNull(s.foodItems.deletedAt),
      inArray(sql`regexp_replace(lower(btrim(${s.foodItems.name})), '[[:space:]]+', ' ', 'g')`, folded),
    ))
    .orderBy(desc(s.foodItems.createdAt))
    .limit(500)
  return rows.map(rowToFoodItem)
}

/**
 * One food item by id, for the native client to read back what it uploaded under a client-minted
 * id. Scoped on `userId` in the WHERE, so another user's id and an unknown id are the same empty
 * result — the caller answers both 404 and ownership does not leak. A food merged into its keeper
 * (#2417) IS returned, still carrying its own values: this is a read by id, not a catalog listing,
 * and a log that points at the retired row has to keep rendering from it.
 */
export async function getFoodItemById(db: Db, userId: string, id: string): Promise<FoodItem | null> {
  const [row] = await db.select().from(s.foodItems)
    .where(and(eq(s.foodItems.id, id), eq(s.foodItems.userId, userId)))
    .limit(1)
  return row ? rowToFoodItem(row) : null
}

/** #4429. The pictures of the user's foods by id, retired foods included, as a read by id. */
export async function listFoodItemPhotos(
  db: Db, userId: string, ids: readonly string[],
): Promise<{ id: string; imageDataUri: string | null }[]> {
  if (ids.length === 0) return []
  return db.select({ id: s.foodItems.id, imageDataUri: s.foodItems.imageDataUri }).from(s.foodItems)
    .where(and(eq(s.foodItems.userId, userId), inArray(s.foodItems.id, [...ids])))
}

/**
 * #3476. The ids of the user's live foods that share a look-alike key with any of `retired`: the
 * keepers the look-alike merge (#2417) re-pointed those rows to. The merge fills a keeper's missing
 * barcode and picture in the same transaction that tombstones its extras, but `food_items` has no
 * `updated_at`, so the keeper's new values carry no clock a device can read. The extra's
 * `deleted_at` is that clock, and the keeper is always a live row with the extra's key
 * (`planLookAlikeMerge` picks it from the group), so re-sending the group's live rows carries the
 * fill. More than one live row can share a key (a look-alike created after the merge); re-sending
 * one of those is harmless.
 */
export async function lookAlikeKeeperIds(
  db: Db, userId: string, retired: { name: string; brand: string | null }[],
): Promise<string[]> {
  if (retired.length === 0) return []
  const keys = new Set(retired.map(lookAlikeKey))
  // Names and brands only: the picture bytes are read once, by the caller, for the rows that match.
  const live = await db.select({ id: s.foodItems.id, name: s.foodItems.name, brand: s.foodItems.brand })
    .from(s.foodItems)
    .where(and(eq(s.foodItems.userId, userId), isNull(s.foodItems.deletedAt)))
  return live.filter(f => keys.has(lookAlikeKey(f))).map(f => f.id)
}

/**
 * #3476. What a device that caches the food library needs after a look-alike merge: the foods
 * retired since `since`, to drop, and fresh copies of their keepers, which may have gained a barcode
 * or picture. Empty unless a merge ran. `since` is the device's last answer's `at`.
 */
export async function listRetiredFoodItems(
  db: Db, userId: string, since: Date,
): Promise<{ retired: { id: string; deletedAt: string }[]; keepers: FoodItem[] }> {
  const rows = await db.select({
    id: s.foodItems.id, name: s.foodItems.name, brand: s.foodItems.brand, deletedAt: s.foodItems.deletedAt,
  }).from(s.foodItems)
    .where(and(eq(s.foodItems.userId, userId), gt(s.foodItems.deletedAt, since)))
  if (rows.length === 0) return { retired: [], keepers: [] }
  const keeperIds = await lookAlikeKeeperIds(db, userId, rows)
  const keepers = keeperIds.length
    ? await db.select().from(s.foodItems)
      .where(and(eq(s.foodItems.userId, userId), inArray(s.foodItems.id, keeperIds)))
    : []
  return {
    retired: rows.map(r => ({ id: r.id, deletedAt: r.deletedAt!.toISOString() })),
    keepers: keepers.map(rowToFoodItem),
  }
}

/**
 * #4339 — one supplement's log rows over a date range, tombstones included, for the phone to confirm an
 * edited or deleted past dose without paging the whole sync delta. Owner-scoped: a supplement that is not
 * the caller's or does not exist throws `NotFoundError`; a tombstoned definition is still read, because an
 * offline dose can be uploaded and read back after the definition is deleted. Row shape and date form match
 * what `/api/sync/pull` sends for `supplementLogs`, so one matching rule serves both.
 */
export async function listSupplementLogsInRange(
  db: Db, userId: string, supplementId: string, from: string, to: string,
): Promise<SupplementLogReadbackRow[]> {
  const [sup] = await db.select({ id: s.supplements.id })
    .from(s.supplements)
    .where(and(eq(s.supplements.id, supplementId), eq(s.supplements.userId, userId)))
    .limit(1)
  if (!sup) throw new NotFoundError('Supplement')
  const rows = await db.select({
    id: s.supplementLogs.id, supplementId: s.supplementLogs.supplementId,
    logDate: s.supplementLogs.logDate, source: s.supplementLogs.source,
    amount: s.supplementLogs.amount, unit: s.supplementLogs.unit, doseText: s.supplementLogs.doseText,
    deletedAt: s.supplementLogs.deletedAt,
  }).from(s.supplementLogs)
    .where(and(
      eq(s.supplementLogs.supplementId, supplementId),
      gte(s.supplementLogs.logDate, from),
      lte(s.supplementLogs.logDate, to),
    ))
    .orderBy(asc(s.supplementLogs.logDate), asc(s.supplementLogs.createdAt), asc(s.supplementLogs.id))
  return rows.map(r => ({ ...r, deletedAt: r.deletedAt ? r.deletedAt.toISOString() : null }))
}

/**
 * #4648 — every live dose the user logged in [from, to], one row per supplement per day, whatever state
 * the supplement's definition is in now (active, archived or deleted): a dose taken is a fact of that day
 * and does not leave it when the definition is later retired. Scoped on the log's own `user_id`, so it
 * reads nothing of another account, and bounded by the date range the caller passes.
 */
export async function listSupplementDaysTakenInRange(
  db: Db, userId: string, from: string, to: string,
): Promise<Array<{ supplementId: string; logDate: string }>> {
  return db.selectDistinct({ supplementId: s.supplementLogs.supplementId, logDate: s.supplementLogs.logDate })
    .from(s.supplementLogs)
    .where(and(
      eq(s.supplementLogs.userId, userId),
      gte(s.supplementLogs.logDate, from),
      lte(s.supplementLogs.logDate, to),
      isNull(s.supplementLogs.deletedAt),
    ))
}

/**
 * One supplement's live contributions on one local date (`date` is `YYYY-MM-DD`, already the user's
 * local day — no timezone arithmetic happens here). Throws `NotFoundError` for a supplement that is
 * not the user's or does not exist; a tombstoned definition IS returned, flagged, because an
 * offline dose can be uploaded and read back after the definition is deleted.
 */
export async function getSupplementDayLog(
  db: Db, userId: string, supplementId: string, date: string,
): Promise<SupplementDayLog> {
  const [sup] = await db.select({ id: s.supplements.id, deletedAt: s.supplements.deletedAt })
    .from(s.supplements)
    .where(and(eq(s.supplements.id, supplementId), eq(s.supplements.userId, userId)))
    .limit(1)
  if (!sup) throw new NotFoundError('Supplement')
  const rows = await db.select().from(s.supplementLogs)
    .where(and(
      eq(s.supplementLogs.supplementId, supplementId),
      eq(s.supplementLogs.userId, userId),
      eq(s.supplementLogs.logDate, date),
      isNull(s.supplementLogs.deletedAt),
    ))
    .orderBy(asc(s.supplementLogs.createdAt), asc(s.supplementLogs.id))
  const toRow = (r: typeof rows[number]): SupplementDayContributionRow => ({
    id: r.id, amount: r.amount, unit: r.unit, doseText: r.doseText,
    takenAt: r.takenAt, sourceRef: r.source === 'manual' ? null : r.sourceRef,
  })
  // An absent source reads as manual everywhere else (`summariseSupplementDay`), so the split uses
  // the same test rather than `=== 'meal'`.
  const manualRows = rows.filter(r => (r.source ?? 'manual') === 'manual')
  return {
    supplementId, date,
    supplementDeleted: sup.deletedAt != null,
    // The partial unique index allows one live manual row; take the first if that ever slipped.
    manual: manualRows[0] ? toRow(manualRows[0]) : null,
    foodDerived: rows.filter(r => (r.source ?? 'manual') !== 'manual').map(toRow),
    total: summariseSupplementDay(rows).get(supplementId)?.loggedAmount ?? null,
  }
}

// ── Food Logs ──────────────────────────────────────────────────────────────────

export async function listFoodLogs(db: Db, userId: string, date: string): Promise<FoodLogWithItem[]> {
  const rows = await db.select({
    logId:         s.foodLogs.id,
    logUserId:     s.foodLogs.userId,
    logDate:       s.foodLogs.date,
    logMealTypeId: s.foodLogs.mealTypeId,
    logFoodItemId: s.foodLogs.foodItemId,
    logQty:        s.foodLogs.quantityMultiplier,
    loggedAt:      s.foodLogs.loggedAt,
    savedMealId:   s.foodLogs.savedMealId,
    mealGroupId:   s.foodLogs.mealGroupId,
    mealGroupName: s.foodLogs.mealGroupName,
    item:          s.foodItems,
  })
    .from(s.foodLogs)
    .innerJoin(s.foodItems, eq(s.foodLogs.foodItemId, s.foodItems.id))
    .where(and(eq(s.foodLogs.userId, userId), eq(s.foodLogs.date, date), isNull(s.foodLogs.deletedAt)))
    .orderBy(asc(s.foodLogs.loggedAt))

  return rows.map(({ item, logId, logUserId, logDate, logMealTypeId, logFoodItemId, logQty, loggedAt, savedMealId, mealGroupId, mealGroupName }) => {
    const foodItem = rowToFoodItem(item)
    return {
      id: logId, userId: logUserId, date: logDate,
      mealTypeId: logMealTypeId, foodItemId: logFoodItemId,
      // BF-39. The diary groups on `mealGroupId`; without it here the rows arrive as siblings and
      // the grouping has to be re-derived from nothing.
      savedMealId: savedMealId ?? null, mealGroupId: mealGroupId ?? null,
      // BF-97. A scan's group is named from here rather than from a saved meal it does not have.
      mealGroupName: mealGroupName ?? null,
      quantityMultiplier: logQty, loggedAt,
      // #3486. Lets a second device's hydrate skip a food the server has retired, whether or not
      // that device still remembers the id.
      foodItem: { ...foodItem, deletedAt: item.deletedAt ?? null },
      ...computeLogMacros(foodItem, logQty),
    }
  })
}

// Latest food-log timestamp per day in range — used by the meal-timing trend
// (how close to bed was the last meal) without pulling every logged item.
export async function listLatestMealTimes(db: Db, userId: string, from: string, to: string): Promise<{ date: string; latestLoggedAt: Date }[]> {
  const rows = await db.select({
    date: s.foodLogs.date,
    latestLoggedAt: sql<Date>`max(${s.foodLogs.loggedAt})`,
  })
    .from(s.foodLogs)
    .where(and(eq(s.foodLogs.userId, userId), gte(s.foodLogs.date, from), lte(s.foodLogs.date, to), isNull(s.foodLogs.deletedAt)))
    .groupBy(s.foodLogs.date)
  return rows
}

/**
 * #4738. For each window `{ from, to }` (instants), the latest live food log eaten inside it, or null.
 * Read by the last-meal-to-bedtime trial, which asks per night for the latest meal between 12:00 the
 * evening before and sleep start. It reads `logged_at` itself, not a per-diary-day maximum, so a snack
 * eaten after midnight on the next diary day cannot hide behind a later breakfast on that day.
 * One query for all windows, scoped to the user, capped at 62 windows.
 */
export async function latestMealInWindows(db: Db, userId: string, windows: { from: Date; to: Date }[]): Promise<(Date | null)[]> {
  if (windows.length === 0) return []
  if (windows.length > 62) throw new Error('latestMealInWindows: too many windows')
  const values = sql.join(
    windows.map((w, i) => sql`(${i}::int, ${w.from.toISOString()}::timestamptz, ${w.to.toISOString()}::timestamptz)`),
    sql`, `,
  )
  const res = await db.execute(sql`
    SELECT w.idx AS idx, max(f.logged_at) AS latest
    FROM (VALUES ${values}) AS w(idx, win_from, win_to)
    LEFT JOIN food_logs f
      ON f.user_id = ${userId}::uuid AND f.deleted_at IS NULL
     AND f.logged_at >= w.win_from AND f.logged_at <= w.win_to
    GROUP BY w.idx`)
  const out: (Date | null)[] = windows.map(() => null)
  for (const r of res.rows as { idx: number; latest: Date | string | null }[]) {
    if (r.latest != null) out[Number(r.idx)] = new Date(r.latest)
  }
  return out
}

/**
 * The one rule for "this meal's eaten time may be an estimate" (#4767, #4804, #4833): the eaten time falls on a
 * different local day than the diary `date`, or the row was last written on a later local day than its `date`.
 * A SQL boolean over a `food_logs` row aliased `f`; the eating window, meals around training and foods before
 * sessions all use it, so a day or meal is left out of one only when it is left out of all.
 */
function backfilledSql(tz: string) {
  return sql`(to_char(f.logged_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') <> f.date
    OR to_char(f.updated_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') > f.date)`
}

/**
 * #4767. For each diary day in `from`..`to`, the first and last time food was eaten, the live meals counted
 * and how many of them were backfilled, for the eating-window trial. The day is the log's own `date`, which for
 * a resolved row is also the local day of its eaten time (`resolveEatenAt`), so a snack after midnight is in the
 * day it was eaten on, never the evening before. A meal is called backfilled when its eaten time falls on a
 * different local day than its `date`, or the row was last written on a later local day than its `date`: an
 * entered-later time may be the middle of a meal window, not a real clock time. An edit made on a later day is
 * counted the same way, which leaves a day out rather than trusting a time that may be an estimate. Live rows of
 * this user only; one grouped query.
 */
export async function eatingWindowDays(
  db: Db, userId: string, from: string, to: string, tz: string,
): Promise<{ date: string; firstAt: Date; lastAt: Date; meals: number; backfilled: number }[]> {
  const res = await db.execute(sql`
    SELECT f.date AS date, min(f.logged_at) AS first_at, max(f.logged_at) AS last_at, count(*)::int AS meals,
           count(*) FILTER (
             WHERE ${backfilledSql(tz)}
           )::int AS backfilled
    FROM food_logs f
    WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.date >= ${from} AND f.date <= ${to}
    GROUP BY f.date
    ORDER BY f.date`)
  return (res.rows as { date: string; first_at: Date | string; last_at: Date | string; meals: number; backfilled: number }[]).map(r => ({
    date: r.date,
    firstAt: new Date(r.first_at),
    lastAt: new Date(r.last_at),
    meals: Number(r.meals),
    backfilled: Number(r.backfilled),
  }))
}

/**
 * #4804. For each session span, the food eaten around it, rolled up in the database so no food row leaves it:
 * minutes from the last food at or before the start (within `lookMs`), minutes from the end to the first food at
 * or after it (within `lookMs`), the protein of the food eaten in the `proteinMs` after the end, and how many
 * foods in the whole stretch were backfilled. A food eaten during the session is neither before nor after.
 * The time is `logged_at`, the eaten time `resolveEatenAt` set when the log was written; a log is backfilled by
 * the rule `eatingWindowDays` uses (its eaten time or last write on another local day than its diary day), so the
 * phone can leave such a session out and count it. Live logs of this user only; one query; capped at 62 spans.
 */
export async function foodAroundSessions(
  db: Db, userId: string, spans: { startedAt: Date; endedAt: Date }[], tz: string,
  lookMs: number, proteinMs: number,
): Promise<{ minutesSinceFood: number | null; minutesToFood: number | null; proteinAfterG: number; foodsAfter: number; backfilled: number }[]> {
  if (spans.length === 0) return []
  if (spans.length > 62) throw new Error('foodAroundSessions: too many spans')
  const values = sql.join(
    spans.map((w, i) => sql`(${i}::int, ${w.startedAt.toISOString()}::timestamptz, ${w.endedAt.toISOString()}::timestamptz)`),
    sql`, `,
  )
  const look = `${Math.round(lookMs / 1000)} seconds`
  const protein = `${Math.round(proteinMs / 1000)} seconds`
  const res = await db.execute(sql`
    SELECT w.idx AS idx,
           round(extract(epoch FROM (w.win_start - max(f.logged_at) FILTER (WHERE f.logged_at <= w.win_start))) / 60)::int AS since_min,
           round(extract(epoch FROM (min(f.logged_at) FILTER (WHERE f.logged_at >= w.win_end) - w.win_end)) / 60)::int AS to_min,
           coalesce(sum(i.protein_g * f.quantity_multiplier) FILTER (
             WHERE f.logged_at >= w.win_end AND f.logged_at < w.win_end + ${protein}::interval), 0) AS protein_g,
           (count(*) FILTER (WHERE f.logged_at >= w.win_end AND f.logged_at < w.win_end + ${protein}::interval))::int AS foods_after,
           (count(*) FILTER (
             WHERE ${backfilledSql(tz)}))::int AS backfilled
    FROM (VALUES ${values}) AS w(idx, win_start, win_end)
    LEFT JOIN food_logs f
      ON f.user_id = ${userId}::uuid AND f.deleted_at IS NULL
     AND f.logged_at >= w.win_start - ${look}::interval AND f.logged_at <= w.win_end + ${look}::interval
    LEFT JOIN food_items i ON i.id = f.food_item_id AND i.user_id = f.user_id
    GROUP BY w.idx, w.win_start, w.win_end
    ORDER BY w.idx`)
  type Row = { idx: number; since_min: number | null; to_min: number | null; protein_g: number | string | null; foods_after: number; backfilled: number }
  const out = spans.map(() => ({ minutesSinceFood: null as number | null, minutesToFood: null as number | null, proteinAfterG: 0, foodsAfter: 0, backfilled: 0 }))
  for (const r of res.rows as Row[]) {
    const i = Number(r.idx)
    out[i] = {
      minutesSinceFood: r.since_min == null ? null : Number(r.since_min),
      minutesToFood: r.to_min == null ? null : Number(r.to_min),
      proteinAfterG: Number(r.protein_g ?? 0),
      foodsAfter: Number(r.foods_after),
      backfilled: Number(r.backfilled),
    }
  }
  return out
}

export type PreSessionLogRow = {
  workout: number; minutesBefore: number; quantity: number; backfilled: boolean
  name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number
}

/**
 * #4833. The foods logged `nearMs` to `farMs` before the start of the user's last `count` finished workouts of one
 * program session, one row per log with its food's identity fields: no log id and no food id leaves this query.
 * The workouts are this user's own (`workout_sessions.user_id`), so another account's program session id finds
 * none; live rows only, started on or after `since`. Workout 0 is the newest. The time is `logged_at`, the eaten
 * time `resolveEatenAt` set; `backfilled` is the rule `foodAroundSessions` uses. Workouts with nothing in the
 * window still answer (`workouts`), so the caller can say how many had nothing logged.
 */
export async function foodsBeforeSessions(
  db: Db, userId: string, programSessionId: string, since: Date, count: number, tz: string, nearMs: number, farMs: number,
): Promise<{ workouts: number; logs: PreSessionLogRow[] }> {
  const near = `${Math.round(nearMs / 1000)} seconds`
  const far = `${Math.round(farMs / 1000)} seconds`
  const res = await db.execute(sql`
    WITH w AS (
      SELECT (row_number() OVER (ORDER BY ws.started_at DESC) - 1)::int AS idx, ws.started_at
      FROM workout_sessions ws
      WHERE ws.user_id = ${userId}::uuid AND ws.session_id = ${programSessionId}::uuid
        AND ws.deleted_at IS NULL AND ws.completed_at IS NOT NULL AND ws.completed_at >= ws.started_at
        AND ws.started_at >= ${since.toISOString()}::timestamptz
      ORDER BY ws.started_at DESC
      LIMIT ${count}
    )
    SELECT w.idx AS idx,
           round(extract(epoch FROM (w.started_at - f.logged_at)) / 60)::int AS minutes_before,
           f.quantity_multiplier AS quantity,
           (${backfilledSql(tz)}) AS backfilled,
           i.name, i.brand, i.serving_size_g, i.calories, i.protein_g, i.carbs_g, i.fat_g
    FROM w
    LEFT JOIN food_logs f
      ON f.user_id = ${userId}::uuid AND f.deleted_at IS NULL
     AND f.logged_at >= w.started_at - ${far}::interval AND f.logged_at <= w.started_at - ${near}::interval
    -- A merge-tombstoned food item (deleted_at set) is deliberately not filtered: its logs are still meals eaten, and
    -- foodItemTotals (food-sources) counts them the same way, so the Trials agree on the same food.
    LEFT JOIN food_items i ON i.id = f.food_item_id AND i.user_id = f.user_id
    ORDER BY w.idx, f.logged_at`)
  type Row = {
    idx: number; minutes_before: number | null; quantity: number | string | null; backfilled: boolean | null
    name: string | null; brand: string | null; serving_size_g: number | null; calories: number | null
    protein_g: number | null; carbs_g: number | null; fat_g: number | null
  }
  const rows = res.rows as Row[]
  const workouts = new Set(rows.map(r => Number(r.idx))).size
  const logs = rows.filter(r => r.name !== null && r.minutes_before !== null).map((r): PreSessionLogRow => ({
    workout: Number(r.idx), minutesBefore: Number(r.minutes_before), quantity: Number(r.quantity ?? 0), backfilled: r.backfilled === true,
    name: r.name as string, brand: r.brand, servingSizeG: Number(r.serving_size_g), calories: Number(r.calories),
    proteinG: Number(r.protein_g), carbsG: Number(r.carbs_g), fatG: Number(r.fat_g),
  }))
  return { workouts, logs }
}

/**
 * #4782. For `from`..`to`, one row per food item the user logged: its identity fields, its fibre, the summed
 * quantity multiplier and the count of its live logs, and the number of days with a live log. Live logs of this
 * user only, in one grouped query; the caller merges look-alike items (`foodSources`) and nothing per log leaves.
 */
export async function foodItemTotals(
  db: Db, userId: string, from: string, to: string, onlyDates?: readonly string[],
): Promise<{ days: number; items: { name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number | null; quantity: number; logs: number }[] }> {
  // With `onlyDates` the answer counts those local days alone (the caller passes the days marked complete); none means nothing to count.
  if (onlyDates && onlyDates.length === 0) return { days: 0, items: [] }
  const onDays = onlyDates ? sql`AND f.date IN (${sql.join(onlyDates.map(d => sql`${d}`), sql`, `)})` : sql``
  const res = await db.execute(sql`
    SELECT i.name, i.brand, i.serving_size_g, i.calories, i.protein_g, i.carbs_g, i.fat_g, i.fiber_g,
           sum(f.quantity_multiplier) AS quantity, count(*)::int AS logs
    FROM food_logs f
    JOIN food_items i ON i.id = f.food_item_id AND i.user_id = f.user_id
    WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.date >= ${from} AND f.date <= ${to} ${onDays}
    GROUP BY i.id`)
  const dayRes = await db.execute(sql`
    SELECT count(DISTINCT f.date)::int AS days
    FROM food_logs f
    WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.date >= ${from} AND f.date <= ${to} ${onDays}`)
  type Row = { name: string; brand: string | null; serving_size_g: number; calories: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number | null; quantity: number | string; logs: number }
  return {
    days: Number((dayRes.rows[0] as { days: number } | undefined)?.days ?? 0),
    items: (res.rows as Row[]).map(r => ({
      name: r.name, brand: r.brand, servingSizeG: Number(r.serving_size_g), calories: Number(r.calories),
      proteinG: Number(r.protein_g), carbsG: Number(r.carbs_g), fatG: Number(r.fat_g),
      fiberG: r.fiber_g === null ? null : Number(r.fiber_g),
      quantity: Number(r.quantity), logs: Number(r.logs),
    })),
  }
}

/**
 * #4913. For `from`..`to`, per local day the sums of fibre, sugar, sodium and saturated fat (per-serving value times
 * the log's quantity) with how many live logs had a value, and per day and meal slot the calories. Live logs of this
 * user only; a NULL nutrient stays NULL (a sum over no values is NULL, never 0). Grouped, so no log, time or id leaves.
 */
export async function nutrientDaysAndSlots(
  db: Db, userId: string, from: string, to: string,
): Promise<{ days: DayNutrientRow[]; slots: SlotDayRow[] }> {
  const dayRes = await db.execute(sql`
    SELECT f.date, count(*)::int AS logs,
           sum(i.fiber_g * f.quantity_multiplier) AS fibre_g, count(i.fiber_g)::int AS fibre_logs,
           sum(i.sugar_g * f.quantity_multiplier) AS sugar_g, count(i.sugar_g)::int AS sugar_logs,
           sum(i.sodium_mg * f.quantity_multiplier) AS sodium_mg, count(i.sodium_mg)::int AS sodium_logs,
           sum(i.sat_fat_g * f.quantity_multiplier) AS sat_fat_g, count(i.sat_fat_g)::int AS sat_fat_logs
    FROM food_logs f
    JOIN food_items i ON i.id = f.food_item_id AND i.user_id = f.user_id
    WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.date >= ${from} AND f.date <= ${to}
    GROUP BY f.date ORDER BY f.date`)
  const slotRes = await db.execute(sql`
    SELECT f.date, m.id AS slot_id, m.name, m.sort_order, sum(i.calories * f.quantity_multiplier) AS kcal
    FROM food_logs f
    JOIN food_items i ON i.id = f.food_item_id AND i.user_id = f.user_id
    JOIN meal_types m ON m.id = f.meal_type_id AND m.user_id = f.user_id AND m.deleted_at IS NULL
    WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.date >= ${from} AND f.date <= ${to}
    GROUP BY f.date, m.id, m.name, m.sort_order ORDER BY f.date`)
  type D = { date: string; logs: number; fibre_g: number | string | null; fibre_logs: number; sugar_g: number | string | null; sugar_logs: number
    sodium_mg: number | string | null; sodium_logs: number; sat_fat_g: number | string | null; sat_fat_logs: number }
  type S = { date: string; slot_id: string; name: string; sort_order: number; kcal: number | string }
  const num = (v: number | string | null) => (v === null ? null : Number(v))
  return {
    days: (dayRes.rows as D[]).map(r => ({
      date: r.date, logs: Number(r.logs),
      fibreG: num(r.fibre_g), fibreLogs: Number(r.fibre_logs),
      sugarG: num(r.sugar_g), sugarLogs: Number(r.sugar_logs),
      sodiumMg: num(r.sodium_mg), sodiumLogs: Number(r.sodium_logs),
      satFatG: num(r.sat_fat_g), satFatLogs: Number(r.sat_fat_logs),
    })),
    slots: (slotRes.rows as S[]).map(r => ({ date: r.date, slotId: r.slot_id, name: r.name, sortOrder: Number(r.sort_order), kcal: Number(r.kcal) })),
  }
}

/**
 * #4821. For `from`..`to`, the quantities each food item was logged at on its own, and the protein of each time a saved
 * meal was eaten: the rows the usual-portion Trial takes medians of (`usualFoods`, `usualMeals`). Live logs of this user
 * only; a retired (merged-away) food and a deleted saved meal are left out; a log with a zero or negative quantity is
 * left out. Bounded: at most `LIMIT` of the newest logs are read, so a very long history cannot make it heavy. One row
 * per food item and one per saved meal leave, never a log, a time, a meal type or an id.
 */
export async function usualFoodLogs(
  db: Db, userId: string, from: string, to: string, limit = 5000,
): Promise<{
  foods: { name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number; quantities: number[] }[]
  meals: { name: string; proteins: number[] }[]
}> {
  const foodRes = await db.execute(sql`
    SELECT i.name, i.brand, i.serving_size_g, i.calories, i.protein_g, i.carbs_g, i.fat_g,
           array_agg(l.quantity_multiplier) AS quantities
    FROM (
      SELECT f.food_item_id, f.quantity_multiplier
      FROM food_logs f
      WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.saved_meal_id IS NULL
        AND f.quantity_multiplier > 0 AND f.date >= ${from} AND f.date <= ${to}
      ORDER BY f.date DESC, f.logged_at DESC
      LIMIT ${limit}
    ) l
    JOIN food_items i ON i.id = l.food_item_id AND i.user_id = ${userId}::uuid AND i.deleted_at IS NULL
    GROUP BY i.id`)
  const mealRes = await db.execute(sql`
    SELECT m.name, array_agg(g.protein) AS proteins
    FROM (
      SELECT l.saved_meal_id, sum(i.protein_g * l.quantity_multiplier) AS protein
      FROM (
        SELECT f.saved_meal_id, f.food_item_id, f.quantity_multiplier,
               coalesce(f.meal_group_id::text, f.date || ':' || f.meal_type_id::text) AS grp
        FROM food_logs f
        WHERE f.user_id = ${userId}::uuid AND f.deleted_at IS NULL AND f.saved_meal_id IS NOT NULL
          AND f.quantity_multiplier > 0 AND f.date >= ${from} AND f.date <= ${to}
        ORDER BY f.date DESC, f.logged_at DESC
        LIMIT ${limit}
      ) l
      -- food_items.deleted_at is not filtered: the meal was eaten with that food, so a food since retired or merged away still counts toward its protein (the food query above leaves retired foods out because it lists foods to pick from)
      JOIN food_items i ON i.id = l.food_item_id AND i.user_id = ${userId}::uuid
      GROUP BY l.saved_meal_id, l.grp
    ) g
    JOIN saved_meals m ON m.id = g.saved_meal_id AND m.user_id = ${userId}::uuid AND m.deleted_at IS NULL
    GROUP BY m.id`)
  type FoodRow = { name: string; brand: string | null; serving_size_g: number; calories: number; protein_g: number; carbs_g: number; fat_g: number; quantities: (number | string)[] }
  type MealRow = { name: string; proteins: (number | string)[] }
  return {
    foods: (foodRes.rows as FoodRow[]).map(r => ({
      name: r.name, brand: r.brand, servingSizeG: Number(r.serving_size_g), calories: Number(r.calories),
      proteinG: Number(r.protein_g), carbsG: Number(r.carbs_g), fatG: Number(r.fat_g),
      quantities: r.quantities.map(Number),
    })),
    meals: (mealRes.rows as MealRow[]).map(r => ({ name: r.name, proteins: r.proteins.map(Number) })),
  }
}

/**
 * Resolve when the food was eaten, for a log the caller is about to write (Q-413).
 *
 * **This is the single place both server write paths pass through** — the web route and the offline
 * `pushMutations` branch both land in `createFoodLog`, so the rule cannot drift between them the way
 * this project's write paths repeatedly have. One query, because the window and the timezone are
 * both needed and neither caller holds them: `foodLogRefsValid` has already proved the meal type is
 * the user's by the time this runs.
 *
 * Falls back to the candidate instant if the meal type has somehow gone — a missing window is not a
 * reason to refuse a food log, and the row's `date` is still correct.
 */
async function resolveLogEatenAt(db: Db, userId: string, mealTypeId: string, date: string, at: Date): Promise<Date> {
  const [row] = await db
    .select({
      timeStartHour: s.mealTypes.timeStartHour,
      timeEndHour:   s.mealTypes.timeEndHour,
      timezone:      s.users.timezone,
    })
    .from(s.mealTypes)
    .innerJoin(s.users, eq(s.users.id, userId))
    .where(and(eq(s.mealTypes.id, mealTypeId), eq(s.mealTypes.userId, userId)))
    .limit(1)
  if (!row) return at
  return resolveEatenAt({
    date,
    window: { timeStartHour: row.timeStartHour, timeEndHour: row.timeEndHour },
    at,
    tz: row.timezone ?? DEFAULT_TZ,
  })
}

/**
 * An edit pushed against a food the look-alike merge has since retired (#3670 ①).
 *
 * The conflict arm below keeps the stored `food_item_id`, so once the merge has moved a log to its
 * keeper, an edit from a device that still shows the old food (or one queued offline before the
 * merge) carries a quantity in the OLD food's servings. Written as-is onto the keeper it changes the
 * grams: 2 × a 170 g serving became 2 × 100 g. Convert it with the merge's own factor, exactly as
 * Preview does when it logs a stale copy (#3682), so the grams are what the user typed.
 *
 * Only a retired look-alike of the stored food is converted. When the rescaled quantity would fall
 * outside the push range (the merge itself refuses such a group), the log takes the client's food
 * and quantity instead: the grams still hold, and the retired row still renders.
 */
async function resolveEditAgainstMergedFood(
  db: Db, userId: string, logId: string, foodItemId: string, quantityMultiplier: number,
): Promise<{ foodItemId: string; quantityMultiplier: number; takeClientFood: boolean } | null> {
  const [stored] = await db.select({ foodItemId: s.foodLogs.foodItemId }).from(s.foodLogs)
    .where(and(eq(s.foodLogs.id, logId), eq(s.foodLogs.userId, userId))).limit(1)
  if (!stored || stored.foodItemId === foodItemId) return null
  const foods = await db.select({
    id: s.foodItems.id, name: s.foodItems.name, brand: s.foodItems.brand,
    servingSizeG: s.foodItems.servingSizeG, deletedAt: s.foodItems.deletedAt,
  }).from(s.foodItems)
    .where(and(eq(s.foodItems.userId, userId), inArray(s.foodItems.id, [stored.foodItemId, foodItemId])))
  const sent = foods.find((f) => f.id === foodItemId)
  const keeper = foods.find((f) => f.id === stored.foodItemId)
  if (!sent || !keeper || sent.deletedAt == null || lookAlikeKey(sent) !== lookAlikeKey(keeper)) return null
  const moved = quantityMultiplier * lookAlikeFactor({ servingSizeG: Number(sent.servingSizeG) }, { servingSizeG: Number(keeper.servingSizeG) })
  if (!quantityMultiplierInRange(moved)) return { foodItemId, quantityMultiplier, takeClientFood: true }
  return { foodItemId: keeper.id, quantityMultiplier: moved, takeClientFood: false }
}

export async function createFoodLog(
  db: Db,
  userId: string,
  data: Pick<FoodLog, 'date' | 'mealTypeId' | 'foodItemId' | 'quantityMultiplier'>
    & { id?: string; loggedAt?: Date; savedMealId?: string | null; mealGroupId?: string | null; mealGroupName?: string | null },
): Promise<FoodLog> {
  const { id, loggedAt, ...rest } = data
  const merged = id ? await resolveEditAgainstMergedFood(db, userId, id, rest.foodItemId, rest.quantityMultiplier) : null
  if (merged) {
    rest.foodItemId = merged.foodItemId
    rest.quantityMultiplier = merged.quantityMultiplier
  }
  // The client's `loggedAt` is a CANDIDATE, not an answer — an offline replay carries the instant
  // the button was pressed, which is the very thing Q-413 exists to stop storing unexamined.
  const eatenAt = await resolveLogEatenAt(db, userId, rest.mealTypeId, rest.date, loggedAt ?? new Date())
  // Optional client id: offline-created logs keep their local UUID so an outbox
  // replay updates in place (idempotent) instead of duplicating the row.
  const [r] = await db.insert(s.foodLogs)
    .values({ ...(id ? { id } : {}), loggedAt: eatenAt, userId, ...rest })
    .onConflictDoUpdate({
      target: s.foodLogs.id,
      // BF-39: the meal columns are set here too — but **only when the caller supplied them**.
      //
      // **Measured, so it is not overclaimed:** with today's callers this arm is inert. The only
      // id-bearing caller is the offline push, and a replay carries the same payload it carried the
      // first time, so nothing here changes a value. It is kept for the reason CLAUDE.md gives about
      // inert cache invalidations — it becomes load-bearing the moment a caller updates a log's
      // grouping, and the alternative is discovering that then.
      //
      // The `?? null` form is NOT equivalent and is the part that is load-bearing today: it would
      // make every id-bearing upsert that does not know about meals STRIP the grouping off a row
      // that had one, silently. Mutation testing is what separated the two.
      //
      // The `setWhere` user scope is what makes the arm safe at all — an UPDATE arm is still an
      // UPDATE (CLAUDE.md, write-path ownership).
      set: {
        quantityMultiplier: rest.quantityMultiplier,
        ...(merged?.takeClientFood ? { foodItemId: rest.foodItemId } : {}),
        mealTypeId: rest.mealTypeId,
        date: rest.date,
        loggedAt: sql`CASE WHEN ${s.foodLogs.mealTypeId} IS DISTINCT FROM excluded.meal_type_id OR ${s.foodLogs.date} IS DISTINCT FROM excluded.date THEN excluded.logged_at ELSE ${s.foodLogs.loggedAt} END`,
        ...(rest.savedMealId !== undefined ? { savedMealId: rest.savedMealId } : {}),
        ...(rest.mealGroupId !== undefined ? { mealGroupId: rest.mealGroupId } : {}),
        ...(rest.mealGroupName !== undefined ? { mealGroupName: rest.mealGroupName } : {}),
        updatedAt: new Date(),
      },
      // #5255: a deleted log takes no write, so the answer below can say so.
      setWhere: and(eq(s.foodLogs.userId, userId), isNull(s.foodLogs.deletedAt)),
    })
    .returning()
  if (!r && id && await isFoodLogDeleted(db, userId, id)) throw new FoodLogDeletedError()
  return rowToFoodLog(r)
}

/** Whether this user has deleted this log. False for another user's id and for one never stored. */
export async function isFoodLogDeleted(db: Db, userId: string, id: string): Promise<boolean> {
  const [row] = await db.select({ deletedAt: s.foodLogs.deletedAt }).from(s.foodLogs)
    .where(and(eq(s.foodLogs.id, id), eq(s.foodLogs.userId, userId))).limit(1)
  return row?.deletedAt != null
}

// Confirms the meal type and food item both exist and belong to the user — used to
// validate a food-log create request before writing.
export async function foodLogRefsValid(
  db: Db, userId: string, mealTypeId: string, foodItemId: string,
  savedMealId?: string | null,
): Promise<boolean> {
  const [mt] = await db.select({ id: s.mealTypes.id }).from(s.mealTypes)
    .where(and(eq(s.mealTypes.id, mealTypeId), eq(s.mealTypes.userId, userId), isNull(s.mealTypes.deletedAt))).limit(1)
  if (!mt) return false
  // No `deletedAt` filter, on purpose (#2417): a device that has not yet pulled a merge still logs
  // against the retired row, and refusing that would drop the log. The merge job re-points it.
  const [fi] = await db.select({ id: s.foodItems.id }).from(s.foodItems)
    .where(and(eq(s.foodItems.id, foodItemId), eq(s.foodItems.userId, userId))).limit(1)
  if (!fi) return false
  // BF-39. `savedMealId` is a client-supplied row id like the other two, so it gets the same
  // ownership check — otherwise a log could name someone else's meal and the diary would render
  // its name and picture over the owner's food. Absent is fine (an ordinary single-food log);
  // present-and-not-yours is a rejection, not a silent null.
  if (savedMealId != null) {
    const [sm] = await db.select({ id: s.savedMeals.id }).from(s.savedMeals)
      // No `deletedAt` filter on purpose (#4312): a log queued on a phone that has not synced the
      // delete still names a tombstoned meal, and is valid — the log keeps its link to it.
      .where(and(eq(s.savedMeals.id, savedMealId), eq(s.savedMeals.userId, userId))).limit(1)
    if (!sm) return false
  }
  return true
}

export async function updateFoodLog(db: Db, id: string, userId: string, quantityMultiplier: number): Promise<FoodLog> {
  const [r] = await db.update(s.foodLogs)
    // updated_at bump: getSyncDelta cursors on it — without this, a web qm edit
    // never reaches other devices.
    .set({ quantityMultiplier, updatedAt: new Date() })
    .where(and(eq(s.foodLogs.id, id), eq(s.foodLogs.userId, userId), isNull(s.foodLogs.deletedAt)))
    .returning()
  if (!r && await isFoodLogDeleted(db, userId, id)) throw new FoodLogDeletedError()
  if (!r) throw new NotFoundError('Food log')
  return rowToFoodLog(r)
}

// RV-45: returns whether a row actually matched, so the route can answer 404 rather than confirming
// a delete that removed nothing. The predicate is unchanged — this reports on the match.
export async function deleteFoodLog(db: Db, id: string, userId: string): Promise<boolean> {
  const rows = await db.update(s.foodLogs)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(s.foodLogs.id, id), eq(s.foodLogs.userId, userId)))
    .returning({ id: s.foodLogs.id })
  return rows.length > 0
}

/**
 * #5287. When this user's food for `date` last changed, by the server's clock: `updated_at` is its
 * default on insert and the `set_updated_at` trigger on update, so a phone's late sync moves it.
 * A deleted log counts. Null when the day never held one.
 */
export async function getLatestFoodLogChange(db: Db, userId: string, date: string): Promise<Date | null> {
  const [row] = await db.select({ updatedAt: s.foodLogs.updatedAt }).from(s.foodLogs)
    .where(and(eq(s.foodLogs.userId, userId), eq(s.foodLogs.date, date)))
    .orderBy(desc(s.foodLogs.updatedAt))
    .limit(1)
  return row?.updatedAt ?? null
}

export async function listFoodLogsSummary(db: Db, userId: string, from: string, to: string): Promise<{ date: string; calories: number; proteinG: number; carbsG: number; fatG: number }[]> {
  // #4951. Round each log with `computeLogMacros` and then add, the way the diary and the day card
  // do, so a day's bar in the weekly summary equals that day's card. Summing the unrounded products
  // in SQL and rounding once drifted from the card by up to 0.5 kcal per fractional log.
  const rows = await db
    .select({
      date:     s.foodLogs.date,
      qty:      s.foodLogs.quantityMultiplier,
      // Only the four macros: the whole row would carry each food's photo once per log.
      calories: s.foodItems.calories,
      proteinG: s.foodItems.proteinG,
      carbsG:   s.foodItems.carbsG,
      fatG:     s.foodItems.fatG,
    })
    .from(s.foodLogs)
    .innerJoin(s.foodItems, eq(s.foodLogs.foodItemId, s.foodItems.id))
    .where(and(eq(s.foodLogs.userId, userId), gte(s.foodLogs.date, from), lte(s.foodLogs.date, to), isNull(s.foodLogs.deletedAt)))
    .orderBy(asc(s.foodLogs.date))
  const byDate = new Map<string, { calories: number; proteinG: number; carbsG: number; fatG: number }>()
  for (const { date, qty, calories, proteinG, carbsG, fatG } of rows) {
    const m = computeLogMacros({ calories, proteinG, carbsG, fatG }, qty)
    const day = byDate.get(date) ?? { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }
    day.calories += m.calories
    day.proteinG += m.proteinG
    day.carbsG   += m.carbsG
    day.fatG     += m.fatG
    byDate.set(date, day)
  }
  const r1 = (n: number) => Math.round(n * 10) / 10 // clears float noise from adding tenths
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, d]) => ({ date, calories: d.calories, proteinG: r1(d.proteinG), carbsG: r1(d.carbsG), fatG: r1(d.fatG) }))
}

export async function getRequiredMealTypeLogDays(db: Db, userId: string, from: string, to: string): Promise<{ requiredMealTypeCount: number; loggedByDay: { date: string; requiredMealTypesLogged: number }[] }> {
  const [requiredCountRow] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(s.mealTypes)
    .where(and(eq(s.mealTypes.userId, userId), eq(s.mealTypes.required, true), isNull(s.mealTypes.deletedAt)))

  const rows = await db
    .select({
      date: s.foodLogs.date,
      requiredMealTypesLogged: sql<number>`COUNT(DISTINCT CASE WHEN ${s.mealTypes.required} THEN ${s.foodLogs.mealTypeId} END)`,
    })
    .from(s.foodLogs)
    .innerJoin(s.mealTypes, eq(s.foodLogs.mealTypeId, s.mealTypes.id))
    .where(and(eq(s.foodLogs.userId, userId), gte(s.foodLogs.date, from), lte(s.foodLogs.date, to), isNull(s.foodLogs.deletedAt)))
    .groupBy(s.foodLogs.date)

  return {
    requiredMealTypeCount: Number(requiredCountRow?.count ?? 0),
    loggedByDay: rows.map(r => ({ date: r.date, requiredMealTypesLogged: Number(r.requiredMealTypesLogged) })),
  }
}

export async function listRecentFoodItemsForMealType(db: Db, userId: string, mealTypeId: string, limit: number): Promise<FoodItem[]> {
  return recentFoodItems(db, userId, limit, mealTypeId)
}

/**
 * The same list, unfiltered by meal bucket (LB-18).
 *
 * The owner settled it on the device: *"Recent doesnt need to be scoped to current meal bracket; I
 * think it should just be all recently entered foods/meals."* Until now there was no unfiltered
 * recency query on either side, which is the only reason `RecentFoodsPanel` resolves a bucket at
 * all — its own comment says so, and calls the absence a data limit rather than a design choice.
 *
 * **No schema change was needed for this, and LB-18 says one was.** It claims a saved meal has no
 * last-used timestamp and that a recency ordering across foods and meals therefore needs a Lane A
 * column. `listSavedMeals` below already derives `lastUsedAt` from `max(food_logs.logged_at)` and
 * orders by it, with `idx_food_logs_saved_meal_recent` (migration 238) behind it — deriving rather
 * than storing, exactly as the Stored Counters rule asks. Nothing here stores a timestamp either.
 */
export async function listRecentFoodItems(db: Db, userId: string, limit: number): Promise<FoodItem[]> {
  return recentFoodItems(db, userId, limit)
}

/**
 * One body for both, so the de-duplication and the 100-row scan window cannot drift apart. The
 * window matters: the query reads the last 100 LOGS and collapses them to distinct items, so a
 * bucket where the same three things are eaten repeatedly still yields three items rather than one.
 */
async function recentFoodItems(db: Db, userId: string, limit: number, mealTypeId?: string): Promise<FoodItem[]> {
  const rows = await db
    .select({ item: s.foodItems, loggedAt: s.foodLogs.loggedAt })
    .from(s.foodLogs)
    .innerJoin(s.foodItems, eq(s.foodLogs.foodItemId, s.foodItems.id))
    .where(and(
      eq(s.foodLogs.userId, userId),
      mealTypeId ? eq(s.foodLogs.mealTypeId, mealTypeId) : undefined,
      isNull(s.foodLogs.deletedAt),
      // #2417: a suggestion list, so a merged-away food is not offered. The diary reads above keep
      // joining it, so a log that still points there is not dropped.
      isNull(s.foodItems.deletedAt),
    ))
    .orderBy(desc(s.foodLogs.loggedAt))
    .limit(100)
  const seen = new Set<string>()
  const items: FoodItem[] = []
  for (const row of rows) {
    if (!seen.has(row.item.id)) {
      seen.add(row.item.id)
      items.push(rowToFoodItem(row.item))
      if (items.length >= limit) break
    }
  }
  return items
}

// ── Saved Meals ────────────────────────────────────────────────────────────────

/**
 * Saved meals, most-recently-EATEN first (BF-39's follow-up; Q-395c filed the absence).
 *
 * `lastUsedAt` is **derived on read** from `max(food_logs.logged_at)`, never stored. Every stored
 * counter in this project has drifted (CLAUDE.md, Stored Counters), and a "last used" column is the
 * same shape: it needs a write on every log, an un-write on every delete, and it is wrong forever if
 * either is missed. `idx_food_logs_saved_meal_recent` (migration 238) is the index this reads.
 *
 * The ordering is `lastUsedAt DESC NULLS LAST, createdAt DESC` — a meal never eaten falls back to
 * where it was before this existed rather than to the bottom of nowhere, so a newly saved meal is
 * still near the top while it waits to be used.
 */
export async function listSavedMeals(db: Db, userId: string): Promise<SavedMeal[]> {
  const rows = await db.select().from(s.savedMeals)
    .where(and(eq(s.savedMeals.userId, userId), isNull(s.savedMeals.deletedAt)))
    .orderBy(desc(s.savedMeals.createdAt))

  if (rows.length === 0) return []

  // One grouped read rather than a correlated subquery repeated in SELECT and ORDER BY. The sort
  // then happens in JS, so the rule that decides the order exists once — the same reason every
  // other formula in this repo has one home.
  //
  // `eq(userId)` as well as the meal-id filter, deliberately: the FK does not stop a row owned by
  // someone else naming this meal, and matching on the id alone would both mis-sort and leak when
  // they ate.
  const lastUsed = new Map<string, Date>()
  for (const r of await db.select({
    mealId: s.foodLogs.savedMealId,
    at: sql<Date>`max(${s.foodLogs.loggedAt})`,
  }).from(s.foodLogs)
    .where(and(
      eq(s.foodLogs.userId, userId),
      inArray(s.foodLogs.savedMealId, rows.map(m => m.id)),
      isNull(s.foodLogs.deletedAt),
    ))
    .groupBy(s.foodLogs.savedMealId)) {
    if (r.mealId && r.at) lastUsed.set(r.mealId, new Date(r.at))
  }

  const meals = rows
    .map(m => ({ ...m, lastUsedAt: lastUsed.get(m.id) ?? null }))
    // NULLS LAST, then the createdAt order the query already applied — **which works because
    // `Array.prototype.sort` is stable** (guaranteed since ES2019). Ties keep the order they arrived
    // in, so the `ORDER BY created_at DESC` above IS the secondary sort and does not need repeating.
    // A meal never eaten therefore stays where it sat before this existed, rather than dropping out
    // of sight while it waits to be used.
    .sort((a, b) => (b.lastUsedAt?.getTime() ?? -1) - (a.lastUsedAt?.getTime() ?? -1))

  const mealIds = meals.map(m => m.id)
  const itemRows = await db.select({
    smiId:     s.savedMealItems.id,
    smiMealId: s.savedMealItems.savedMealId,
    smiQty:    s.savedMealItems.quantityMultiplier,
    item:      s.foodItems,
  })
    .from(s.savedMealItems)
    .innerJoin(s.foodItems, eq(s.savedMealItems.foodItemId, s.foodItems.id))
    .where(inArray(s.savedMealItems.savedMealId, mealIds))
    .orderBy(asc(s.savedMealItems.id))

  // BF-11e. The inner join to `meal_types` is what filters SOFT-DELETED types: a join row may point
  // at one, deliberately, because deleting the join rows instead would mean restoring a type could
  // not restore its tags. So the filter belongs here, on read, and nowhere else.
  const tagRows = await db.select({
    mealId: s.savedMealMealTypes.savedMealId,
    typeId: s.savedMealMealTypes.mealTypeId,
  })
    .from(s.savedMealMealTypes)
    .innerJoin(s.mealTypes, eq(s.savedMealMealTypes.mealTypeId, s.mealTypes.id))
    .where(and(inArray(s.savedMealMealTypes.savedMealId, mealIds), isNull(s.mealTypes.deletedAt)))
    .orderBy(asc(s.mealTypes.sortOrder))

  return meals.map(m => {
    const items: SavedMealItem[] = itemRows
      .filter(r => r.smiMealId === m.id)
      .map(r => ({
        id: r.smiId, savedMealId: r.smiMealId,
        foodItemId: r.item.id, quantityMultiplier: r.smiQty,
        foodItem: rowToFoodItem(r.item),
      }))
    const totals = items.reduce(
      (acc, i) => {
        const macros = computeLogMacros(i.foodItem, i.quantityMultiplier)
        return {
          calories: acc.calories + macros.calories,
          proteinG: acc.proteinG + macros.proteinG,
          carbsG:   acc.carbsG   + macros.carbsG,
          fatG:     acc.fatG     + macros.fatG,
        }
      },
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    )
    // `totals` stays the WHOLE recipe — dividing here would make every existing caller
    // silently change meaning. Callers that want one portion divide by `servings` themselves.
    return {
      id: m.id, userId: m.userId, name: m.name, servings: m.servings,
      imageDataUri: m.imageDataUri ?? null, createdAt: m.createdAt,
      lastUsedAt: m.lastUsedAt ?? null,
      mealTypeIds: tagRows.filter(r => r.mealId === m.id).map(r => r.typeId),
      items, totals,
    }
  })
}

// Single idempotent, user-scoped write for a saved meal. Both the create (POST) and
// update (PUT) web routes and the offline outbox replay funnel through here, so an
// offline create that replays — or a create+edit that replays out of order — lands
// in place instead of duplicating or throwing. The meal id is client-minted (offline)
// or generated here (online without one), and the junction rows are replaced wholesale.
//
// #4312. A tombstoned id throws `SavedMealDeletedError`, which the callers turn into a successful
// no-op: a queued create or edit from a phone that has not synced the delete must not jam that
// phone's outbox and must not bring the meal back.
async function writeSavedMeal(db: Db, userId: string, id: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], servings: number, imageDataUri?: string | null, mealTypeIds?: string[]): Promise<SavedMeal> {
  await db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    const [meal] = await tx.insert(s.savedMeals)
      // `undefined` means "the caller did not mention the image", which must not clear a stored one
      // — only an explicit `null` removes it. That distinction is why the parameter is optional
      // rather than defaulted (Q-396).
      .values({ id, userId, name, servings, ...(imageDataUri !== undefined ? { imageDataUri } : {}) })
      .onConflictDoUpdate({
        target: s.savedMeals.id,
        set: { name, servings, ...(imageDataUri !== undefined ? { imageDataUri } : {}) },
        // Never touch another user's row, and never revive a tombstoned one.
        setWhere: and(eq(s.savedMeals.userId, userId), isNull(s.savedMeals.deletedAt)),
      })
      .returning({ id: s.savedMeals.id })
    if (!meal) {
      // 0 rows: either this user's own tombstone (skip quietly) or another user's id (refuse).
      const [own] = await tx.select({ deletedAt: s.savedMeals.deletedAt }).from(s.savedMeals)
        .where(and(eq(s.savedMeals.id, id), eq(s.savedMeals.userId, userId))).limit(1)
      if (own?.deletedAt) throw new SavedMealDeletedError()
      throw new NotFoundError('Saved meal')
    }

    // Ownership-verify every referenced food item belongs to this user before
    // re-inserting — a saved meal must not embed another user's food_items rows.
    if (items.length > 0) {
      const ids = [...new Set(items.map(i => i.foodItemId))]
      const owned = await tx.select({ id: s.foodItems.id }).from(s.foodItems)
        .where(and(eq(s.foodItems.userId, userId), inArray(s.foodItems.id, ids)))
      // `UserFacingError`, not `Error`: this is a refused request, and its twin below (the meal-type
      // check BF-11e added) is one — leaving them different would answer 500 here and 400 there for
      // the same class of client mistake, in the same function.
      if (owned.length !== ids.length) throw new UserFacingError('Unknown food item')
    }

    await tx.delete(s.savedMealItems).where(eq(s.savedMealItems.savedMealId, id))
    if (items.length > 0) {
      await tx.insert(s.savedMealItems).values(items.map(i => ({ savedMealId: id, ...i })))
    }

    // BF-11e. `undefined` means the caller did not mention tags, which must NOT clear stored ones —
    // the same distinction `imageDataUri` draws above, and load-bearing here for a concrete reason:
    // until BF-11f ships a tag picker, every save from the saved-meals sheet omits them, and
    // treating that as "clear" would make tags impossible to keep. An explicit `[]` clears.
    if (mealTypeIds !== undefined) {
      // Ownership-verified even though this table has no `user_id`: the ids are client-supplied and
      // reach a table whose FK only proves the type EXISTS, not whose it is. Same check, and the
      // same reason, as the food-item one above (CLAUDE.md, write-path ownership discipline (c)).
      const wanted = [...new Set(mealTypeIds)]
      if (wanted.length > 0) {
        const owned = await tx.select({ id: s.mealTypes.id }).from(s.mealTypes)
          .where(and(eq(s.mealTypes.userId, userId), inArray(s.mealTypes.id, wanted), isNull(s.mealTypes.deletedAt)))
        if (owned.length !== wanted.length) throw new UserFacingError('Unknown meal type')
      }
      await tx.delete(s.savedMealMealTypes).where(eq(s.savedMealMealTypes.savedMealId, id))
      if (wanted.length > 0) {
        await tx.insert(s.savedMealMealTypes).values(wanted.map(mealTypeId => ({ savedMealId: id, mealTypeId })))
      }
    }
  })
  const all = await listSavedMeals(db, userId)
  return all.find(m => m.id === id)!
}

export async function createSavedMeal(db: Db, userId: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], id?: string, servings = 1, imageDataUri?: string | null, mealTypeIds?: string[]): Promise<SavedMeal> {
  return writeSavedMeal(db, userId, id ?? randomUUID(), name, items, servings, imageDataUri, mealTypeIds)
}

export async function updateSavedMeal(db: Db, id: string, userId: string, name: string, items: { foodItemId: string; quantityMultiplier: number }[], servings = 1, imageDataUri?: string | null, mealTypeIds?: string[]): Promise<SavedMeal> {
  return writeSavedMeal(db, userId, id, name, items, servings, imageDataUri, mealTypeIds)
}

// RV-45. See deleteFoodLog.
// #4312: a tombstone, not a hard delete (see writeSavedMeal). The row, its items and its meal-type
// tags stay, so `food_logs.saved_meal_id` keeps pointing at it; plan meals are unlinked below.
export async function deleteSavedMeal(db: Db, id: string, userId: string): Promise<boolean> {
  return db.transaction(async tx => {
    const rows = await tx.update(s.savedMeals)
      // #4803. The tombstone keeps the name and items, which food logs still point at, but not the
      // picture: a deleted meal keeps no photo.
      .set({ deletedAt: new Date(), imageDataUri: null })
      .where(and(eq(s.savedMeals.id, id), eq(s.savedMeals.userId, userId), isNull(s.savedMeals.deletedAt)))
      .returning({ id: s.savedMeals.id })
    if (rows.length === 0) return false
    // `ON DELETE SET NULL` used to clear a plan meal's link when the meal was hard-deleted, so a plan
    // meal never claimed a meal the person no longer has. A tombstone fires no FK action, so clear it
    // here, in the same transaction and only on this user's plans. `food_logs.saved_meal_id` stays.
    await tx.update(s.mealPlanMeals)
      .set({ savedMealId: null })
      .where(and(
        eq(s.mealPlanMeals.savedMealId, id),
        inArray(
          s.mealPlanMeals.variantId,
          tx.select({ id: s.mealPlanVariants.id }).from(s.mealPlanVariants)
            .innerJoin(s.mealPlans, eq(s.mealPlans.id, s.mealPlanVariants.mealPlanId))
            .where(eq(s.mealPlans.userId, userId)),
        ),
      ))
    return true
  })
}

// ── Nutrition Targets ──────────────────────────────────────────────────────────

export async function getNutritionTargets(db: Db, userId: string): Promise<NutritionTargets | null> {
  const [r] = await db.select().from(s.nutritionTargets)
    .where(eq(s.nutritionTargets.userId, userId)).limit(1)
  if (!r) return null
  return {
    id: r.id, userId: r.userId,
    calories: r.calories ?? undefined, proteinG: r.proteinG ?? undefined,
    carbsG: r.carbsG ?? undefined, fatG: r.fatG ?? undefined,
    fiberG: r.fiberG ?? undefined, updatedAt: r.updatedAt,
  }
}

export async function upsertNutritionTargets(db: Db, userId: string, input: NutritionTargetsInput): Promise<NutritionTargets> {
  // #3670 ②: the column is an integer, so a decimal is a 500 unless it is made whole here.
  const data = input.calories === undefined ? input : { ...input, calories: wholeCalorieTarget(input.calories) }
  const [r] = await db.insert(s.nutritionTargets)
    .values({ userId, ...data, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: s.nutritionTargets.userId,
      set: { ...data, updatedAt: new Date() },
    })
    .returning()
  return {
    id: r.id, userId: r.userId,
    calories: r.calories ?? undefined, proteinG: r.proteinG ?? undefined,
    carbsG: r.carbsG ?? undefined, fatG: r.fatG ?? undefined,
    fiberG: r.fiberG ?? undefined, updatedAt: r.updatedAt,
  }
}
