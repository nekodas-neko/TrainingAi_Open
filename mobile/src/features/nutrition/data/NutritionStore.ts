import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { FOOD_LOG_DELETED_NOTICE, SUPPLEMENT_DELETED_NOTICE } from '@trainingai/shared/errors';
import { RetryLater } from '../../../core/sync/HistoryDownload.ts';
import { readBatchAnswer, readPushAnswer } from '../../../core/sync/push-answer.ts';
import { supersededOnRetry } from '../../../core/sync/retry-rule.ts';
import { trimOlderCheckins } from '../../../core/sync/checkin-remainder.ts';
import {
  ChangeRefused,
  addNotice,
  countRefusal,
  deadLettered,
  failedItem,
  noticesSchema,
  refusalOf,
  replacedNotice,
  rejectionSchema,
  type FailedItem,
  type Rejection,
  type RetryState,
} from '../../../core/sync/set-aside.ts';
import { readyToSend } from '../../../core/sync/send-order.ts';
import {
  isolateUnreadable,
  unreadableItems,
  unreadableSchema,
  type Unreadable,
} from '../../../core/sync/unreadable.ts';
import { WRONG_ACCOUNT_NOTICE } from './nutrition-status.ts';
import { NUTRITION_DAYS_KEPT, NutritionPersistence } from './nutrition-persistence.ts';
import { resolveEatenAt } from '@trainingai/shared/nutrition/eaten-at';
import {
  mealLoggingStatus,
  mealLoggingComplete,
} from '@trainingai/shared/nutrition/meal-logging-status';
import { findDuplicateFoodItem } from '@trainingai/shared/nutrition/food-item-identity';
import {
  FOOD_ITEM_IMAGE_MAX_BYTES,
  rejectMealImage,
} from '@trainingai/shared/nutrition/meal-image';
import { MutationSchema } from '@trainingai/shared/sync/mutation-schema';
import {
  applyDayCheckin,
  dayCheckinHasAnswers,
} from '@trainingai/shared/validation/day-checkin';
import { fieldsBefore, overtaken } from '../../../core/sync/later-change.ts';
import { EVENING_SCALES } from '@trainingai/shared/types/day-checkin';
import { SupplementLogSchema } from '@trainingai/shared/validation/supplement';
import { z } from 'zod';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { RefreshPolicy } from '../../../core/sync/RefreshPolicy.ts';
import { ApiError, isAuthRefusal } from '../../account/api/client.ts';
import { PHOTO_VERSIONS_QUERY } from '@trainingai/shared/nutrition/food-photo';
import { carriesFoods, fillPhotos, holdsAPhoto, type PhotoKind } from './food-photos.ts';
import { isConnectionFailure } from '../../../core/sync/Connectivity.ts';
import type { AccountConnection } from '../../account/session.ts';
import { validFood, type FoodEntry } from './food-values.ts';
import { recentFoods as liveRecentFoods } from './food-library.ts';
import {
  RETIRED_FOODS_PATH,
  keeperFor,
  logReadbackMatches,
  liveCatalog,
  refreshedLibrary,
  retiredFoodIdsOf,
  retiredFoodsSchema,
  retiredFoodsSince,
  retiredIdsAfter,
  type RetiredFoods,
} from './retired-foods.ts';
import {
  answerSchema,
  coreSpecs,
  eveningSchema,
  FoodItemPushSchema,
  foodLogsSpec,
  foodSchema,
  logSchema,
  mealSchema,
  mealTypeSchema,
  mealLoggingChoiceSchema,
  SavedMealSchema,
  scaledLog,
  scaleFood,
  SupplementCreateSchema,
  supplementSchema,
  targetsBody,
  targetsSchema,
  wholeTargets,
  totals,
  type Food,
  type FoodLog,
  type SavedMeal,
  type Supplement,
} from './models.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { QUANTITY_MULTIPLIER_MAX, QUANTITY_MULTIPLIER_MIN, quantityMultiplierInRange } from '@trainingai/shared/nutrition/quantity-bounds';
import { lookAlikeFactor } from '@trainingai/shared/nutrition/food-merge';
import { deviceTimezone } from '../../../shared/device-timezone.ts';
const logBody = z.object({
  id: z.uuid(),
  mealTypeId: z.uuid(),
  foodItemId: z.uuid(),
  quantityMultiplier: z.number().min(QUANTITY_MULTIPLIER_MIN).max(QUANTITY_MULTIPLIER_MAX),
  loggedAt: z.string().datetime({ offset: true }),
  savedMealId: z.string().nullable().optional(),
  mealGroupId: z.string().nullable().optional(),
  mealGroupName: z.string().nullable().optional(),
});
export const domainSchema = z.enum([
    'food_items',
    'food_logs',
    'saved_meals',
    'supplements',
    'supplement_logs',
    'day_checkins',
    'plan_meal_answers',
  ]);
const operationSchema = MutationSchema.extend({
  id: z.uuid(),
  domain: domainSchema,
  acknowledged: z.boolean().default(false),
  // #3670. A food-log edit's serving size, in grams, of the food it was pushed against. Kept off
  // the payload: the server converts an edit against a merged-away food onto its keeper, and the
  // read-back then confirms it by grams instead of by quantity.
  sentServingG: z.number().positive().optional(),
  // #5260/#5265. The fields this change writes as the row held them, so a read-back showing neither
  // that nor this change is known to be a later one (`overtaken`). Null where there was no row;
  // absent on a change the phone cannot judge, or one saved by an earlier build.
  before: z.record(z.string(), z.unknown()).nullable().optional(),
  // #4429. A food log this phone created that no push has carried yet. Cleared (and saved) before
  // its first push is sent, so a delete queued after that always follows it; absent on a change
  // saved by an earlier build, which may already have been sent. While it is set the server has
  // never seen the log, so deleting it needs no request.
  unseen: z.boolean().optional(),
  // #3638: the server's refusals of this change (or read-backs that did not show it). Set aside at
  // MAX_MUTATION_ATTEMPTS: the flush passes over it, and Sync health lists it with Retry / Discard.
  rejected: rejectionSchema.optional(),
}).superRefine((op, ctx) => {
  let valid = false;
  const p = op.payload;
  switch (op.domain) {
    case 'food_items':
      valid = FoodItemPushSchema.safeParse(p).success;
      break;
    case 'food_logs':
      valid =
        p.deleted === true
          ? z
              .object({ id: z.uuid(), deleted: z.literal(true) })
              .strict()
              .safeParse(p).success
          : logBody.safeParse(p).success;
      break;
    case 'saved_meals':
      valid =
        p.deleted === true
          ? z
              .object({ id: z.uuid(), deleted: z.literal(true) })
              .strict()
              .safeParse(p).success
          : SavedMealSchema.safeParse(p).success;
      break;
    case 'supplements':
      valid =
        typeof p.id === 'string' &&
        (p.deleted === true ||
          SupplementCreateSchema.safeParse(
            Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'id')),
          ).success);
      break;
    case 'supplement_logs':
      valid =
        typeof p.supplementId === 'string' &&
        p.logDate === op.date &&
        (p.deleted === true ||
          SupplementLogSchema.safeParse({
            amount: p.amount,
            unit: p.unit,
            doseText: p.doseText,
          }).success);
      break;
    case 'day_checkins':
      valid = eveningSchema.safeParse(p).success && dayCheckinHasAnswers(p);
      break;
    case 'plan_meal_answers':
      valid = answerSchema.safeParse(p).success;
      break;
  }
  if (!valid) {
    ctx.addIssue({ code: 'custom', message: 'Invalid nutrition change.' });
  }
});
export type NutritionOperation = z.infer<typeof operationSchema>;
const dataSchema = z.object({
  supplementDate: z.string().nullable().default(null),
  mealTypes: z.array(mealTypeSchema),
  foods: z.array(foodSchema),
  meals: z.array(mealSchema),
  supplements: z.array(supplementSchema),
  targets: targetsSchema,
  days: z.record(z.string(), z.array(logSchema)),
  planLinks: z.record(z.string(), z.string()).default({}),
  checkins: z.record(z.string(), z.unknown()),
  answers: z.record(z.string(), z.array(answerSchema)),
  mealStatuses: z.record(z.string(), z.array(mealLoggingChoiceSchema)).default({}),
  // #3476. The last `at` from the retired-foods read, its next cursor.
  foodsRetiredAt: z.string().nullable().default(null),
  // #3652. Every food the look-alike merge retired, by id, so a saved day's or saved meal's stale
  // copy is never offered or logged. Undefined on a phone that predates the list, which re-reads
  // retirements from the beginning once.
  retiredFoodIds: z.array(z.string()).optional(),
});
const httpBodies = {
  'meal-status': z
    .object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      mealTypeId: z.uuid(),
      skipped: z.boolean(),
    })
    .strict(),
  targets: targetsBody,
  complete: z
    .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), complete: z.boolean() })
    .strict(),
  restrictions: z
    .object({
      entries: z
        .array(
          z
            .object({ restrictionId: z.uuid(), severity: z.enum(['avoid', 'allergy']) })
            .strict(),
        )
        .max(60),
    })
    .strict(),
  'plan-link': z.object({ planMealId: z.uuid(), savedMealId: z.uuid() }).strict(),
};
const httpSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['targets', 'complete', 'restrictions', 'plan-link', 'meal-status']),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    payload: z.record(z.string(), z.unknown()),
    rejected: rejectionSchema.optional(),
  })
  .superRefine((op, ctx) => {
    if (
      !httpBodies[op.kind].safeParse(op.payload).success ||
      ((op.kind === 'complete' || op.kind === 'meal-status') && op.payload.date !== op.date)
    ) {
      ctx.addIssue({ code: 'custom', message: 'Invalid nutrition request.' });
    }
  });
const savedSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  data: dataSchema,
  operations: z.array(operationSchema),
  loaded: z.array(z.string()),
  savedAt: z.record(z.string(), z.number()),
  http: z.array(httpSchema).default([]),
  // #4720: queued changes that stopped parsing, kept as stored (core/sync/unreadable.ts).
  unreadable: z.array(unreadableSchema).default([]),
  // Notices kept until the person has seen them (acknowledgeSetAside).
  setAside: noticesSchema,
});
export type NutritionState = {
  ready: boolean;
  data: z.infer<typeof dataSchema>;
  operations: NutritionOperation[];
  loaded: string[];
  savedAt: Record<string, number>;
  loading: string[];
  errors: Record<string, string>;
  syncing: boolean;
  error: string | null;
  denied: boolean;
  http: {
    id: string;
    kind: 'targets' | 'complete' | 'restrictions' | 'plan-link' | 'meal-status';
    date: string;
    payload: Record<string, unknown>;
    rejected?: Rejection;
  }[];
  unreadable: Unreadable[];
  /** Notices kept on disk until the person has seen them (acknowledgeSetAside). */
  setAside: string[];
};
/** The state without the two status fields: what a reader that shows no status is woken for. */
export type NutritionData = Omit<NutritionState, 'syncing' | 'loading'>;
export const emptyNutrition: NutritionState = {
  ready: false,
  data: {
    supplementDate: null,
    mealTypes: [],
    foods: [],
    meals: [],
    supplements: [],
    targets: {},
    days: {},
    planLinks: {},
    checkins: {},
    answers: {},
    mealStatuses: {},
    foodsRetiredAt: null,
  },
  operations: [],
  loaded: [],
  savedAt: {},
  loading: [],
  errors: {},
  syncing: false,
  error: null,
  denied: false,
  http: [],
  unreadable: [],
  setAside: [],
};
function matches(row: unknown, expected: Record<string, unknown>) {
  if (!row || typeof row !== 'object') {
    return false;
  }
  return Object.entries(expected).every(
    ([key, value]) =>
      value === undefined ||
      // A cleared field (`null`) reads back as null or as an absent key (#4317).
      (value === null
        ? (row as Record<string, unknown>)[key] == null
        : JSON.stringify((row as Record<string, unknown>)[key]) === JSON.stringify(value)),
  );
}
// #5044. A scale left as it opened is stored as null (or, by an older server, as sent), and the list
// saying which is not stored at all, so neither is part of the read-back.
function storedCheckin({ eveningAnswered, ...payload }: Record<string, unknown>) {
  if (Array.isArray(eveningAnswered)) {
    for (const { key } of EVENING_SCALES) {
      if (!eveningAnswered.includes(key)) delete payload[key];
    }
  }
  return payload;
}
function beforeChange(log: FoodLog) {
  return { quantityMultiplier: log.quantityMultiplier, mealTypeId: log.mealTypeId };
}
// Whether the day just read back shows this food-log change, or a later one made over it.
function logConfirmed(state: NutritionState, op: NutritionOperation) {
  const found = (state.data.days[op.date] ?? []).find((x) => x.id === op.payload.id);
  if (op.payload.deleted) {
    return !found;
  }
  // #5265: gone, having held something before, is a later delete.
  if (!found) {
    return overtaken(op.before, found);
  }
  if (
    logReadbackMatches(found, op.payload, op.sentServingG) &&
    found.mealTypeId === op.payload.mealTypeId
  ) {
    return true;
  }
  // #5260: the server took this change, and another phone or the web then changed the same log.
  return overtaken(op.before, found);
}
type ReadRows = {
  foods: Food[];
  meals: SavedMeal[];
  supplements: Supplement[];
  checkin: unknown;
  answers: { planMealId: string }[];
};
function rowsOf(state: NutritionState, date: string): ReadRows {
  return {
    foods: state.data.foods,
    meals: state.data.meals,
    supplements: state.data.supplements,
    checkin: state.data.checkins[date],
    answers: state.data.answers[date] ?? [],
  };
}
const itemKeys = (items: { foodItemId: string; quantityMultiplier: number }[]) =>
  items.map((i) => `${i.foodItemId}:${i.quantityMultiplier}`).sort();
const FOOD_KEYS = ['name', 'calories', 'proteinG', 'carbsG', 'fatG', 'servingSizeG'];
// #5265. The row a change is about, in the shape its `before` is kept and compared in.
function rowFor(rows: ReadRows, op: NutritionOperation): object | null {
  const p = op.payload;
  switch (op.domain) {
    case 'food_items':
      return rows.foods.find((x) => x.id === p.id) ?? null;
    case 'saved_meals': {
      const meal = rows.meals.find((x) => x.id === p.id);
      return meal
        ? { name: meal.name, servings: meal.servings, items: itemKeys(meal.items) }
        : null;
    }
    case 'supplements':
      return rows.supplements.find((x) => x.id === p.id) ?? null;
    case 'supplement_logs': {
      const s = rows.supplements.find((x) => x.id === p.supplementId);
      // A row not ticked holds no dose, whatever else it carries.
      const dose = s?.loggedToday ? s.loggedDose : null;
      return s
        ? {
            loggedToday: !!s.loggedToday,
            loggedDose: dose
              ? {
                  amount: dose.amount ?? null,
                  unit: dose.unit ?? null,
                  doseText: dose.doseText ?? null,
                }
              : null,
          }
        : null;
    }
    case 'day_checkins':
      return rows.checkin && typeof rows.checkin === 'object' ? rows.checkin : null;
    case 'plan_meal_answers':
      return rows.answers.find((x) => x.planMealId === p.planMealId) ?? null;
    default:
      return null;
  }
}
// The `before` of a change about to be queued, from the rows as the phone holds them. Deleting a
// food, a meal or a supplement takes none: a row still listed after that is a stale read.
function beforeOf(state: NutritionState, op: NutritionOperation) {
  const p = op.payload;
  const date = op.date;
  const shown = {
    ...state,
    operations: state.operations.filter((x) => !deadLettered(x)),
  };
  const view = nutritionView(shown, date);
  const row = rowFor(view, op);
  // Without a read of the day, "no row" only means the phone has not looked.
  const none = (read: string) => (state.loaded.includes(`${read}:${date}`) ? null : undefined);
  switch (op.domain) {
    case 'food_items':
      return row ? fieldsBefore(row, FOOD_KEYS) : null;
    case 'saved_meals':
      return p.deleted ? undefined : row && { ...row };
    case 'supplements':
      return p.deleted
        ? undefined
        : row && fieldsBefore(row, Object.keys(p).filter((key) => key !== 'id'));
    case 'supplement_logs':
      // The view shows today's doses only; another day is confirmed by a read of its own.
      return state.data.supplementDate === date && row ? { ...row } : undefined;
    case 'day_checkins':
      return row ? fieldsBefore(row, Object.keys(storedCheckin({ ...p }))) : none('checkin');
    case 'plan_meal_answers':
      return row
        ? fieldsBefore(
            row,
            Object.keys(p.deleted ? row : p).filter((key) => key !== 'deleted'),
          )
        : none('answers');
    default:
      return undefined;
  }
}
// Whether the read-back shows this change, or a later one made over it.
function confirmedOperation(state: NutritionState, op: NutritionOperation) {
  return (
    showsOperation(state, op) || overtaken(op.before, rowFor(rowsOf(state, op.date), op))
  );
}
function showsOperation(state: NutritionState, op: NutritionOperation) {
  const p = op.payload;
  if (op.domain === 'food_items') {
    const food = state.data.foods.find((x) => x.id === p.id);
    return (
      food != null &&
      FOOD_KEYS.every(
        (key) => p[key] == null || food[key] === p[key],
      )
    );
  }
  if (op.domain === 'saved_meals') {
    const meal = state.data.meals.find((x) => x.id === p.id);
    if (p.deleted) {
      return !meal;
    }
    const expected = SavedMealSchema.parse(p);
    return (
      !!meal &&
      meal.name === expected.name &&
      meal.servings === expected.servings &&
      meal.items.length === expected.items.length &&
      JSON.stringify(itemKeys(expected.items)) === JSON.stringify(itemKeys(meal.items))
    );
  }
  if (op.domain === 'supplements') {
    const s = state.data.supplements.find((x) => x.id === p.id);
    return p.deleted ? !s : matches(s, p);
  }
  if (op.domain === 'supplement_logs') {
    const s = state.data.supplements.find((x) => x.id === p.supplementId);
    // #5257: no longer listed, so deleted elsewhere. The server took the dose and keeps it; the
    // list this follows a successful read of can never show it.
    if (!s) {
      return true;
    }
    return p.deleted
      ? !s.loggedToday
      : !!s.loggedToday &&
          matches(s.loggedDose, {
            amount: p.amount ?? null,
            unit: p.unit ?? null,
            doseText: p.doseText ?? null,
          });
  }
  if (op.domain === 'day_checkins') {
    return matches(state.data.checkins[op.date], storedCheckin(p));
  }
  if (op.domain === 'plan_meal_answers') {
    const answer = state.data.answers[op.date]?.find((x) => x.planMealId === p.planMealId);
    return p.deleted
      ? !answer
      : !!answer &&
          matches(
            answer,
            Object.fromEntries(Object.entries(p).filter(([key]) => key !== 'deleted')),
          );
  }
  return true;
}
function overlayDose(s: Supplement, p: Record<string, unknown>): Supplement {
  const dose = p.deleted
    ? null
    : {
        amount: typeof p.amount === 'number' ? p.amount : null,
        unit: typeof p.unit === 'string' ? p.unit : null,
        doseText: typeof p.doseText === 'string' ? p.doseText : null,
        takenAt: typeof p.takenAt === 'string' ? p.takenAt : null,
      };
  const old = s.loggedDose;
  const count =
    Math.max(
      0,
      (s.loggedAmount?.contributions ?? (s.loggedToday ? 1 : 0)) - (s.loggedToday ? 1 : 0),
    ) + (dose ? 1 : 0);
  const mixed = Boolean(
    s.loggedAmount?.mixedUnits ||
    (dose?.amount != null &&
      s.loggedAmount?.unit &&
      dose.unit &&
      s.loggedAmount.unit !== dose.unit),
  );
  const otherCount = count - (dose ? 1 : 0);
  const others =
    otherCount === 0
      ? null
      : s.loggedAmount?.amount == null
        ? null
        : s.loggedAmount.amount - (old?.amount ?? 0);
  const amount = mixed
    ? null
    : others != null
      ? others + (dose?.amount ?? 0)
      : otherCount === 0
        ? (dose?.amount ?? null)
        : null;
  return {
    ...s,
    loggedToday: !!dose,
    loggedDose: dose,
    loggedAmount: count
      ? {
          amount,
          unit: mixed ? null : (s.loggedAmount?.unit ?? dose?.unit ?? null),
          contributions: count,
          mixedUnits: mixed,
        }
      : null,
  };
}
type Collection = keyof typeof coreSpecs;
/** The kinds a day screen reads. */
export const dayKinds = [
  'mealTypes',
  'foods',
  'meals',
  'supplements',
  'targets',
  'logs',
  'answers',
  'checkin',
  'mealStatuses',
] as const;

/**
 * `errors` without `key`. Supplements are always read for today, so an error stored under an earlier
 * day's key (`supplements:D`) is about a read that no later read will ever repeat: the next day's
 * read answers for all of them, and a stale one would keep the red mark until a restart. `keepKey`:
 * the caller is about to set `key` itself.
 */
function withoutErrorsOf(
  errors: Record<string, string>,
  kind: string,
  key: string,
  keepKey = false,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors).filter(
      ([k]) => (keepKey || k !== key) && !(kind === 'supplements' && k.startsWith('supplements:') && k !== key),
    ),
  );
}

/** How many views one `refreshAll` reads at a time: a reconnect with many failed days is not a burst. */
export const REFRESH_ALL_CONCURRENCY = 6;

export function nutritionRefreshError(
  kind: Collection | 'logs' | 'checkin' | 'answers' | 'mealStatuses',
  cause: unknown,
  olderThanKept = false,
) {
  if (isClockFailure(cause)) return CLOCK_MESSAGE;
  const label = {
    mealTypes: 'meal groups',
    foods: 'your food library',
    meals: 'saved meals',
    supplements: 'supplements',
    targets: 'nutrition goals',
    logs: 'food logs',
    checkin: 'your day review',
    answers: 'meal-plan answers',
    mealStatuses: 'meal statuses',
  }[kind];
  if (cause instanceof ApiError) {
    if ([401, 403].includes(cause.status)) {
      return `Check your sign-in and account access to refresh ${label}.`;
    }
    return `Could not refresh ${label}: the service returned ${cause.status}. Saved records have been kept.`;
  }
  if (cause instanceof z.ZodError) {
    return `The server returned unreadable ${label}. Saved records have been kept.`;
  }
  if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
    return `Refreshing ${label} timed out. Saved records have been kept.`;
  }
  // A day older than the window kept on the phone has nothing saved to fall back on.
  if (olderThanKept) {
    return `This phone keeps ${label} for the last ${NUTRITION_DAYS_KEPT} days. Check your connection and retry to load this day.`;
  }
  return `Could not refresh ${label}. Saved records have been kept. Check your connection and retry.`;
}
export type { FoodEntry } from './food-values.ts';
class WrongAccountError extends Error {
  constructor() {
    super('Wrong account.');
  }
}

// How many times one confirmation read is repeated when a newer change overtakes it, and how many
// passes one flush makes over a queue that keeps being added to (#4428). Both end in a deferred
// retry (the next sync), never a spin.
const READBACK_ATTEMPTS = 5;
const FLUSH_PASSES = 3;
// #4429. The most changes one push carries: the server's own limit (app/api/sync/push/route.ts).
const PUSH_BATCH_LIMIT = 100;
// The kinds of change one push can carry together. Each is an upsert by the id the phone minted, a
// delete of a tombstone, or a food created once (`createFoodItem` keeps the row it already holds), so
// a batch that is sent again after a lost answer ends where it ended the first time. The rest keep
// their own request: a supplement dose on an earlier day is confirmed by a read of its own, a saved
// meal and a check-in carry their own read-backs, and a plan answer that is not a delete is not
// replayed with the same guarantee.
function batchable(op: NutritionOperation) {
  return (
    op.domain === 'food_items' ||
    op.domain === 'food_logs' ||
    (op.domain === 'plan_meal_answers' && op.payload.deleted === true)
  );
}
// The row a change is about, and what a notice calls it. One entry per domain the outbox sends,
// listing the fields that identify the row, never inferred from the payload's shape. A change to a
// row that an earlier change in the queue left unsettled never overtakes it.
type RowKeyRule = { kind: string; key: (op: NutritionOperation) => unknown[] };
export const ROW_KEYS: Record<NutritionOperation['domain'], RowKeyRule> = {
  food_items: { kind: 'food item', key: (op) => [op.payload.id] },
  food_logs: { kind: 'food', key: (op) => [op.payload.id] },
  saved_meals: { kind: 'saved meal', key: (op) => [op.payload.id] },
  supplements: { kind: 'supplement', key: (op) => [op.payload.id] },
  supplement_logs: { kind: 'supplement', key: (op) => [op.payload.supplementId, op.date] },
  // A check-in save writes only the answers it carries (#5104), so a newer one for the same day and
  // phase takes over those answers only; `withoutNewer` leaves the older one the rest.
  day_checkins: { kind: 'check-in', key: (op) => [op.date, op.payload.phase ?? 'evening'] },
  plan_meal_answers: { kind: 'meal answer', key: (op) => [op.payload.planMealId, op.date] },
};
// A change that names no row (a missing key field, an unknown domain) is its own row: matched to
// nothing, so never dropped.
export function rowKeyOf(op: NutritionOperation) {
  const rule = (ROW_KEYS as Partial<Record<string, RowKeyRule>>)[op.domain];
  const fields = rule?.key(op);
  if (!fields || fields.some((field) => typeof field !== 'string' || !field)) {
    return `op:${op.id}`;
  }
  return `${op.domain}:${JSON.stringify(fields)}`;
}
const kindOf = (op: NutritionOperation) =>
  (ROW_KEYS as Partial<Record<string, RowKeyRule>>)[op.domain]?.kind ?? 'change';
// The phone keys a planned-meal answer on `op.date`; the server takes `payload.logDate ?? mut.date`
// (the `plan_meal_answers` branch of pushMutations). Both come from the one date today, and a key
// the server reads from somewhere else would drop or keep the wrong older answer, so the two are
// checked to agree when the change is queued (#4736).
export function assertSameAnswerDate(change: {
  domain: string;
  date: string;
  payload: Record<string, unknown>;
}) {
  if (change.domain !== 'plan_meal_answers') {
    return;
  }
  const logDate = change.payload.logDate;
  if (logDate !== undefined && (typeof logDate !== 'string' || logDate.replace(/\//g, '-') !== change.date.replace(/\//g, '-'))) {
    throw new Error('A planned meal answer must be dated the same day as its change.');
  }
}
// Set-aside changes a later accepted one makes obsolete: the same row, earlier in the queue.
// Retrying them would put an older value over the newer one the server already holds (#4726).
function replacedBy(accepted: NutritionOperation[], queue: NutritionOperation[]): Set<string> {
  const older = new Set<string>();
  for (const done of accepted) {
    const at = queue.findIndex((op) => op.id === done.id);
    for (const op of queue.slice(0, Math.max(at, 0))) {
      if (deadLettered(op) && rowKeyOf(op) === rowKeyOf(done)) {
        older.add(op.id);
      }
    }
  }
  return older;
}
// The notices for the set-aside changes dropped, one per kind of row.
function addReplaced(notices: string[], queue: NutritionOperation[], older: Set<string>) {
  return queue
    .filter((op) => older.has(op.id))
    .reduce((all, op) => addNotice(all, replacedNotice(kindOf(op))), notices);
}
// What accepted changes do to the set-aside ones before them: a row's older change goes, except a
// check-in, which keeps the answers the newer one did not give.
function settleOlder(accepted: NutritionOperation[], queue: NutritionOperation[]) {
  const older = replacedBy(accepted, queue);
  const checkins = new Set(
    queue.filter((op) => op.domain === 'day_checkins' && older.has(op.id)).map((op) => op.id),
  );
  const trimmed = trimOlderCheckins(queue, checkins, (op) =>
    accepted.filter((done) => rowKeyOf(done) === rowKeyOf(op)),
  );
  for (const id of checkins) {
    if (!trimmed.emptied.has(id)) {
      older.delete(id);
    }
  }
  return { older, queue: trimmed.queue };
}
// Whether a later queued change must stay behind an earlier one that is held back: it is about the
// same row, or carries the earlier row's id (a log of the food it creates, a meal of its foods).
function dependsOn(earlier: NutritionOperation, later: NutritionOperation) {
  if (rowKeyOf(earlier) === rowKeyOf(later)) {
    return true;
  }
  const id = earlier.payload.id;
  return typeof id === 'string' && JSON.stringify(later.payload).includes(id);
}
type HttpRequest = NutritionState['http'][number];
// The row an http request is about. `complete` is per day, `targets` and `restrictions` are one
// row each, `plan-link` is per planned meal, `meal-status` per meal type and day (the key its
// enqueue coalesces on). A request that names no row is its own row, matched to nothing.
//
// `targets` and `restrictions` have one key for the whole kind. That is right while their editors
// send every field each time (`wholeTargets` fills the rest of a target in; the restrictions editor
// sends the whole list). If a build ever sent only some fields, a newer whole save would drop an
// older partial one that is set aside, and the fields only it set would never reach the server. A
// partial body from an older build still queued on a phone would be dropped the same way.
const HTTP_KINDS: Record<HttpRequest['kind'], string> = {
  complete: 'food logging complete',
  targets: 'target',
  restrictions: 'restriction',
  'plan-link': 'meal link',
  'meal-status': 'meal skip',
};
export function httpRowKeyOf(op: HttpRequest) {
  const fields: unknown[] =
    op.kind === 'complete'
      ? [op.date]
      : op.kind === 'plan-link'
        ? [op.payload.planMealId]
        : op.kind === 'meal-status'
          ? [op.date, op.payload.mealTypeId]
          : [];
  if (fields.some((field) => typeof field !== 'string' || !field)) {
    return `request:${op.id}`;
  }
  return `${op.kind}:${JSON.stringify(fields)}`;
}
const sameRequest = (earlier: HttpRequest, later: HttpRequest) =>
  httpRowKeyOf(earlier) === httpRowKeyOf(later);
// Set-aside requests a later accepted one makes obsolete (same row, earlier in the queue).
function requestsReplacedBy(done: HttpRequest, queue: HttpRequest[]) {
  const at = queue.findIndex((op) => op.id === done.id);
  return new Set(
    queue
      .slice(0, Math.max(at, 0))
      .filter((op) => deadLettered(op) && sameRequest(op, done))
      .map((op) => op.id),
  );
}
// A request that waits on a change still in the queue (held, set aside or behind one): `plan-link`
// carries a saved meal's id, so it stays back while that meal is unsent. I chose the payload read
// over holding every request, so a refused food change does not stop an unrelated target or
// restriction upload. `complete` says a day's logging is done, so it also waits on a change that
// day. Nothing else in a request body names a queued record.
function waitsOnChange(request: NutritionState['http'][number], pending: NutritionOperation[]) {
  const body = JSON.stringify(request.payload);
  return pending.some((op) => {
    const id = op.payload.id;
    return (
      (typeof id === 'string' && body.includes(id)) ||
      (request.kind === 'complete' && op.date === request.date)
    );
  });
}
function withoutUnseen(op: NutritionOperation): NutritionOperation {
  const { unseen: _unseen, ...rest } = op;
  return rest;
}
// A push the server refused as a whole (not one change in it), so the guilty change is not known.
class BatchRefused extends Error {}
export class NutritionBusy extends RetryLater {
  constructor() {
    super('Nutrition changed during refresh.');
  }
}
/** How long publishes after one wake-up are held back and joined into a single wake-up. */
export const PUBLISH_WINDOW_MS = 50;
export class NutritionStore {
  private current = emptyNutrition;
  private listeners = new Set<() => void>();
  // #4791. Readers that show no status (`syncing`, `loading`) listen here instead: a publish that
  // changes only those two fields does not wake them, and their snapshot keeps its identity.
  private dataListeners = new Set<() => void>();
  /** #4429. A saved row's picture version. Keyed by the row, so it goes when the row goes. */
  private readonly photoVersions = new WeakMap<object, string>();
  private dataCurrent: NutritionState = emptyNutrition;
  private announceTimer: ReturnType<typeof setTimeout> | null = null;
  private announcePending = false;
  private announceData = false;
  private writes: Promise<unknown> = Promise.resolve();
  // Writes begun and not yet settled. An enqueue publishes only after its write, so while this is
  // above zero a queue that looks empty may be about to fill (#4356).
  private unsettled = 0;
  private initializing: Promise<void> | null = null;
  private flushing: Promise<void> | null = null;
  private requests = new Map<string, Promise<boolean | undefined>>();
  private failures = new Map<string, unknown>();
  private persistence: NutritionPersistence;
  private policies = new Map<string, RefreshPolicy>();
  private generation = 0;
  private revision = 0;
  private canceled = false;
  private denialRevision = 0;
  constructor(
    private storage: ScopedStorage,
    readonly connection: AccountConnection,
    private uuid: () => string,
    // Told when the server holds a change (or one was dropped). `library` marks a change to the
    // food library itself, which food searches must see; a logged food leaves them alone.
    private changed: (change?: { library?: boolean; logsOnly?: boolean }) => void = () => {},
    private now = Date.now,
    private publishWindowMs = PUBLISH_WINDOW_MS,
  ) {
    this.persistence = new NutritionPersistence(storage, () => this.oldestKept());
  }
  // The first day of the window of days kept on this phone.
  private oldestKept() {
    return shiftDateStr(
      toAestDay(
        new Date(this.now()),
        this.connection.timezone ?? deviceTimezone(),
      ),
      -(NUTRITION_DAYS_KEPT - 1),
    );
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.current;
  subscribeData = (fn: () => void) => {
    this.dataListeners.add(fn);
    return () => {
      this.dataListeners.delete(fn);
    };
  };
  /** The snapshot as of the last publish that changed anything but the status fields. */
  getDataSnapshot = () => this.dataCurrent;
  private publish(patch: Partial<NutritionState>) {
    // A patch that sets every field to what it already is (an `error: null` over a null) is not
    // a change: no new snapshot, and no reader is woken to find the same data.
    const keys = Object.keys(patch) as (keyof NutritionState)[];
    if (keys.every((key) => Object.is(patch[key], this.current[key]))) {
      return;
    }
    this.current = { ...this.current, ...patch };
    const statusOnly = keys.every((key) => key === 'syncing' || key === 'loading');
    if (!statusOnly) {
      this.dataCurrent = this.current;
    }
    this.announce(!statusOnly);
  }
  // #4791. The snapshot is always current; only the wake-up is spread. The first publish after a
  // quiet spell wakes readers at once, so what the person just did shows with no delay. Publishes
  // inside the window that follows (one logged food makes a dozen, one per step) wake them once, at
  // its end, with the newest state. A write has already reached the phone before it publishes, and
  // nothing here touches the write queue.
  private announce(data: boolean) {
    if (this.publishWindowMs <= 0) {
      this.wake(data);
      return;
    }
    if (this.announceTimer) {
      this.announcePending = true;
      this.announceData ||= data;
      return;
    }
    this.wake(data);
    this.announceTimer = setTimeout(() => {
      this.announceTimer = null;
      this.flushAnnouncement();
    }, this.publishWindowMs);
  }
  private wake(data: boolean) {
    this.listeners.forEach((fn) => fn());
    if (data) {
      this.dataListeners.forEach((fn) => fn());
    }
  }
  private flushAnnouncement() {
    if (!this.announcePending) {
      return;
    }
    const data = this.announceData;
    this.announcePending = false;
    this.announceData = false;
    this.wake(data);
  }
  initialize() {
    if (this.initializing) {
      return this.initializing;
    }
    const generation = this.generation;
    this.initializing = (async () => {
      try {
        const raw = await this.persistence.read();
        // One queued change that no longer parses is set aside on its own; the rest open (#4720).
        const frame = raw
          ? savedSchema.parse(
              isolateUnreadable(
                raw,
                { operations: operationSchema, http: httpSchema },
                this.now(),
              ).value,
            )
          : null;
        if (
          frame &&
          (frame.origin !== this.connection.origin || frame.userId !== this.connection.userId)
        ) {
          throw new WrongAccountError();
        }
        // Checked in the same synchronous run that queues the move, so an account cleared after
        // `cancel()` never gets the old record written back into its scope.
        if (frame && generation === this.generation) {
          await this.persistence.opened(frame);
        }
        if (generation === this.generation) {
          this.publish({ ...frame, ready: true, error: null });
        }
      } catch (failure) {
        if (generation === this.generation) {
          this.initializing = null;
          this.publish({
            error:
              failure instanceof WrongAccountError
                ? WRONG_ACCOUNT_NOTICE
                : failureNotice(
                    'Could not open saved nutrition records. Existing records are preserved.',
                    failure,
                  ),
          });
        }
      }
    })();
    return this.initializing;
  }
  private write(change: (state: NutritionState) => Partial<NutritionState>) {
    const generation = this.generation;
    this.unsettled++;
    const work = this.writes.then(async () => {
      if (this.canceled || generation !== this.generation) {
        throw new Error('Account changed.');
      }
      const patch = change(this.current);
      const next = { ...this.current, ...patch };
      const denialRevision = this.denialRevision;
      await this.persistence.write({
        version: 1,
        origin: this.connection.origin,
        userId: this.connection.userId,
        data: next.data,
        operations: next.operations,
        loaded: next.loaded,
        savedAt: next.savedAt,
        http: next.http,
        unreadable: next.unreadable,
        setAside: next.setAside,
      });
      if (generation === this.generation) {
        this.publish({
          ...patch,
          denied:
            this.denialRevision !== denialRevision
              ? this.current.denied
              : (patch.denied ?? this.current.denied),
        });
      }
    }).finally(() => {
      this.unsettled--;
    });
    this.writes = work.catch(() => {});
    return work;
  }
  async enqueue(
    changes: {
      domain: NutritionOperation['domain'];
      date: string;
      payload: Record<string, unknown>;
      sentServingG?: number;
      before?: NutritionOperation['before'];
      unseen?: boolean;
    }[],
    knownFoods: Food[] = [],
  ) {
    if (!this.current.ready || this.current.denied || this.canceled) {
      throw new Error('Check your account before saving nutrition.');
    }
    changes.forEach(assertSameAnswerDate);
    const operations = changes.map((change) => {
      const op = operationSchema.parse({ ...change, id: this.uuid() });
      // A food log's `before` comes from the caller, which holds the log itself.
      return op.domain === 'food_logs'
        ? op
        : operationSchema.parse({ ...op, before: beforeOf(this.current, op) });
    });
    const recorded = operations.filter(
      (op) => op.domain === 'food_logs' && !op.payload.deleted,
    );
    await this.write((state) => {
      // #4429. A delete of a log this phone created and has never pushed removes the log's queued
      // changes and queues nothing: the server never saw it. A log with any push behind it, or one
      // saved by an earlier build, keeps its changes and the delete follows them.
      const dropped = new Set<string>();
      const sent = operations.filter((op) => {
        if (op.domain !== 'food_logs' || op.payload.deleted !== true) {
          return true;
        }
        const id = op.payload.id;
        const queued = state.operations.filter(
          (x) => x.domain === 'food_logs' && x.payload.id === id && !x.payload.deleted,
        );
        if (queued.some((x) => x.unseen === true) && queued.every((x) => !x.acknowledged)) {
          dropped.add(String(id));
          return false;
        }
        return true;
      });
      // #4429. A logged food un-skips its meal only when the day's statuses, as the phone holds
      // them, show that meal skipped (one still queued counts), or were never read. A copy that is
      // loaded but stale (a skip made on another device since the last read) misses the skip: the
      // meal reads "recorded" on the phone, which wins over a skip, until the next status read
      // brings the skip back to light.
      const statusWrites = [
        ...new Map(recorded.map((op) => [`${op.date}:${op.payload.mealTypeId}`, op])).values(),
      ]
        .filter((op) => {
          const meal = String(op.payload.mealTypeId);
          const queuedSkip = state.http.some(
            (x) =>
              x.kind === 'meal-status' &&
              x.date === op.date &&
              x.payload.mealTypeId === meal &&
              x.payload.skipped === true,
          );
          const read = state.loaded.includes('mealStatuses:' + op.date);
          const skipRead = (state.data.mealStatuses[op.date] ?? []).some(
            (choice) => choice.mealTypeId === meal && choice.skipped,
          );
          return queuedSkip || !read || skipRead;
        })
        .map((op) => ({
          id: this.uuid(),
          kind: 'meal-status' as const,
          date: op.date,
          payload: { date: op.date, mealTypeId: String(op.payload.mealTypeId), skipped: false },
        }));
      return {
        data: {
          ...state.data,
          foods: mergeIds(
            state.data.foods,
            // #3652: an Undo restoring a log on a merged-away food must not put it back in the library.
            knownFoods.filter(
              (food) =>
                !state.data.foods.some((existing) => existing.id === food.id) &&
                !retiredFoodIdsOf(state.data).has(food.id),
            ),
          ),
        },
        operations: [
          ...state.operations.filter(
            (x) => !(x.domain === 'food_logs' && dropped.has(String(x.payload.id)) && !x.payload.deleted),
          ),
          ...sent,
        ],
        http: [
          ...state.http.filter(
            (op) =>
              !statusWrites.some(
                (status) =>
                  op.kind === 'meal-status' &&
                  op.date === status.date &&
                  op.payload.mealTypeId === status.payload.mealTypeId,
              ),
          ),
          ...statusWrites,
        ],
        error: null,
      };
    });
    // Not announced yet (#4427): the server does not hold it, so a re-read now would come back
    // without it. The local overlay already shows it; the confirmation announces it.
    this.revision++;
    void this.sync();
  }
  // The key one read of `kind` is tracked under: the dated kinds carry the day.
  private refreshKey(
    kind: Collection | 'logs' | 'checkin' | 'answers' | 'mealStatuses',
    date: string,
  ) {
    if (kind === 'supplements') {
      date = toAestDay(
        new Date(this.now()),
        this.connection.timezone ?? deviceTimezone(),
      );
    }
    return (
      kind +
      (kind === 'logs' ||
      kind === 'checkin' ||
      kind === 'answers' ||
      kind === 'supplements' ||
      kind === 'mealStatuses'
        ? ':' + date
        : '')
    );
  }
  /**
   * #4428. A confirmation read. `refresh` drops a read that a newer change on this phone overtook
   * and returns nothing, which is not a failure: read again once the pending writes have landed,
   * as `download` does, and only a real failure comes back false. Past the bound it throws
   * `NutritionBusy`, which the flush leaves for its next pass instead of showing as an error.
   */
  private async readBack(
    kind: Collection | 'logs' | 'checkin' | 'answers' | 'mealStatuses',
    date: string,
    generation: number,
  ): Promise<boolean | undefined> {
    const key = this.refreshKey(kind, date);
    for (let attempt = 0; attempt < READBACK_ATTEMPTS; attempt++) {
      this.failures.delete(key);
      const refreshed = await this.refresh(kind, date, true);
      if (refreshed || this.canceled || generation !== this.generation || !this.current.ready) {
        return refreshed;
      }
      const cause = this.failures.get(key);
      if (cause !== undefined && !(cause instanceof NutritionBusy)) {
        return false;
      }
      await this.writes;
    }
    throw new NutritionBusy();
  }
  refresh(
    kind: Collection | 'logs' | 'checkin' | 'answers' | 'mealStatuses',
    date: string,
    manual = false,
  ): Promise<boolean | undefined> {
    if (kind === 'supplements') {
      date = toAestDay(
        new Date(this.now()),
        this.connection.timezone ?? deviceTimezone(),
      );
    }
    const key = this.refreshKey(kind, date);
    const active = this.requests.get(key);
    if (active) {
      return manual ? active.then(() => this.refresh(kind, date, true)) : active;
    }
    const work = (async () => {
      await this.initialize();
      if (!this.current.ready || this.canceled) {
        return;
      }
      let policy = this.policies.get(key);
      if (!policy) {
        policy = new RefreshPolicy(this.now, 300000);
        if (this.current.savedAt[key]) {
          policy.succeeded(this.current.savedAt[key]);
        }
        this.policies.set(key, policy);
      }
      if (!manual && !policy.shouldRefresh()) {
        return;
      }
      const generation = this.generation;
      const revision = this.revision;
      const denialRevision = this.denialRevision;
      this.publish({ loading: [...this.current.loading, key] });
      try {
        const spec =
          kind === 'mealStatuses'
            ? {
                path: '/api/nutrition/meal-statuses',
                query: { date },
                schema: z.object({
                  date: z.string(),
                  statuses: z.array(mealLoggingChoiceSchema),
                }),
              }
            : kind === 'logs'
              ? foodLogsSpec(date)
              : kind === 'checkin'
                ? {
                    path: '/api/day-checkin',
                    query: { date, phase: 'evening' },
                    schema: z.unknown(),
                  }
                : kind === 'answers'
                  ? {
                      path: '/api/nutrition/plan-meal-answers',
                      query: { date },
                      schema: z.object({ answers: z.array(answerSchema) }),
                    }
                  : coreSpecs[kind];
        const query = 'query' in spec ? spec.query : undefined;
        // #4429. Food rows are asked for without their pictures once the phone holds any. Every
        // other read goes straight to the server, with no step in between.
        const response =
          carriesFoods(kind) && holdsAPhoto(this.current)
            ? await this.readWithoutPhotos(kind, spec, query, generation)
            : spec.schema.parse(await this.connection.get(spec.path, query));
        // #3476. With the food list only: what a look-alike merge retired, and its keepers.
        const retired = kind === 'foods' ? await this.retiredFoods() : null;
        if (generation !== this.generation || revision !== this.revision) {
          return;
        }
        await this.write((state) => {
          if (revision !== this.revision) {
            throw new NutritionBusy();
          }
          return {
            data: {
              ...state.data,
              ...(kind === 'mealStatuses'
                ? {
                    mealStatuses: {
                      ...state.data.mealStatuses,
                      [date]: (
                        response as { statuses: z.infer<typeof mealLoggingChoiceSchema>[] }
                      ).statuses,
                    },
                  }
                : kind === 'logs'
                  ? { days: { ...state.data.days, [date]: response } }
                  : kind === 'checkin'
                    ? { checkins: { ...state.data.checkins, [date]: response } }
                    : kind === 'answers'
                      ? {
                          answers: {
                            ...state.data.answers,
                            [date]: (response as { answers: unknown }).answers,
                          },
                        }
                      : kind === 'foods'
                        ? {
                            foods: refreshedLibrary(state.data.foods, response as Food[], retired),
                            ...(retired
                              ? {
                                  foodsRetiredAt: retired.at,
                                  retiredFoodIds: retiredIdsAfter(
                                    state.data.retiredFoodIds,
                                    response as Food[],
                                    retired,
                                  ),
                                }
                              : {}),
                          }
                        : {
                            [kind]: response,
                            ...(kind === 'supplements' ? { supplementDate: date } : {}),
                          }),
            } as NutritionState['data'],
            savedAt: { ...state.savedAt, [key]: this.now() },
            http:
              kind === 'mealTypes'
                ? state.http.filter(
                    (op) =>
                      op.kind !== 'meal-status' ||
                      (response as z.infer<typeof mealTypeSchema>[]).some(
                        (type) => type.id === op.payload.mealTypeId,
                      ),
                  )
                : state.http,
            loaded: [...new Set([...state.loaded, key])],
            errors: withoutErrorsOf(state.errors, kind, key),
            denied: state.denied && (!manual || denialRevision !== this.denialRevision),
          };
        });
        policy.succeeded();
        return true;
      } catch (cause) {
        this.failures.set(key, cause);
        // #4428: the day moved on under this read while it waited to be written. That is the same
        // overtaken read the check above drops without a word, caught one step later: nothing
        // failed, so no error is shown and the view is not marked as failing. Whoever asked reads
        // again (`readBack`, the next refresh).
        if (cause instanceof NutritionBusy) {
          return;
        }
        if (generation === this.generation) {
          policy.failed();
          if (kind === 'mealStatuses' && cause instanceof ApiError && cause.status === 404) {
            this.publish({
              errors: Object.fromEntries(
                Object.entries(this.current.errors).filter(([k]) => k !== key),
              ),
            });
            return;
          }
          const denied = isAuthRefusal(cause);
          if (denied) {
            this.denialRevision++;
          }
          reportError(cause);
          this.publish({
            denied: this.current.denied || denied,
            errors: {
              ...withoutErrorsOf(this.current.errors, kind, key, true),
              [key]: nutritionRefreshError(kind, cause, date < this.oldestKept()),
            },
          });
        }
      } finally {
        if (generation === this.generation) {
          this.publish({ loading: this.current.loading.filter((k) => k !== key) });
        }
      }
    })();
    this.requests.set(key, work);
    void work.finally(() => this.requests.delete(key));
    return work;
  }
  /**
   * #4429. A read of food rows asked for without their pictures, filled here. A picture that cannot
   * be filled (the photo read fails, or leaves a food out) must not stop the view for good, so the
   * whole answer is then read as it always was.
   */
  private async readWithoutPhotos(
    kind: PhotoKind,
    spec: { path: string; schema: z.ZodType },
    query: Record<string, string> | undefined,
    generation: number,
  ): Promise<unknown> {
    const read = async (asked?: Record<string, string>): Promise<unknown> =>
      spec.schema.parse(await this.connection.get(spec.path, asked));
    const short = await read({ ...query, ...PHOTO_VERSIONS_QUERY });
    if (generation !== this.generation) {
      return short;
    }
    try {
      return await fillPhotos(
        kind,
        short,
        this.current,
        this.photoVersions,
        (path, body) => this.connection.post(path, body),
      );
    } catch (cause) {
      // Offline or signed out, a second read would fail the same way.
      if (isAuthRefusal(cause) || isConnectionFailure(cause)) {
        throw cause;
      }
      return read(query);
    }
  }
  /**
   * #4594. The day's views, and every view that last failed on any day. The status sheet lists the
   * errors of every key, but other screens (the weekly view, the energy views) read other days, so
   * a read of the day in view alone left their errors for good. A view that failed is read again
   * here; one that did not fail is read only when stale (or when `manual`), as `refresh` decides.
   */
  refreshAll(day: string, manual = false): Promise<unknown> {
    const failed = Object.keys(this.current.errors).map((key) => {
      const at = key.indexOf(':');
      return at < 0 ? ([key, day] as const) : ([key.slice(0, at), key.slice(at + 1)] as const);
    });
    const wanted = new Map<string, [string, string]>();
    for (const kind of dayKinds) wanted.set(this.refreshKey(kind, day), [kind, day]);
    for (const [kind, date] of failed) wanted.set(this.refreshKey(kind as Collection, date), [kind, date]);
    // At most REFRESH_ALL_CONCURRENCY reads in flight; the rest start as those finish.
    const queue = [...wanted.values()];
    const results: unknown[] = [];
    const lane = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        results.push(await this.refresh(next[0] as Collection, next[1], manual));
      }
    };
    return Promise.all(
      Array.from({ length: Math.min(REFRESH_ALL_CONCURRENCY, queue.length) }, lane),
    ).then(() => results);
  }
  // A history download's read of one day. A read that a nutrition change on this phone overtook
  // is not saved, so it is read again; any other failure is thrown for the download to judge.
  async download(kind: 'logs' | 'checkin', date: string) {
    const key = `${kind}:${date}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      this.failures.delete(key);
      if (await this.refresh(kind, date, true)) {
        return;
      }
      const cause = this.failures.get(key);
      if (this.canceled) {
        throw new Error('Account changed.');
      }
      if (cause !== undefined && !(cause instanceof NutritionBusy)) {
        throw cause;
      }
      await this.writes;
    }
    throw new NutritionBusy();
  }
  async logFoods(
    entries: FoodEntry[],
    date: string,
    mealTypeId: string,
    group?: { savedMealId?: string; name?: string },
    /**
     * An estimated plan meal this log answers (#2123). Its estimate is cleared in the same write as
     * the food, so a device that goes offline between the two never keeps an estimate beside the
     * meal that replaced it.
     */
    clearEstimateFor?: string,
  ) {
    const mealType = this.current.data.mealTypes.find((mt) => mt.id === mealTypeId);
    if (!mealType) {
      throw new Error('Choose an available meal group.');
    }
    const at = resolveEatenAt({
      date,
      window: mealType,
      at: new Date(this.now()),
      tz: this.connection.timezone ?? deviceTimezone(),
    }).toISOString();
    const groupId = entries.length > 1 || group?.savedMealId ? this.uuid() : null;
    const changes: {
      domain: NutritionOperation['domain'];
      date: string;
      payload: Record<string, unknown>;
      before?: NutritionOperation['before'];
      unseen?: boolean;
    }[] = [];
    const available = this.view(date).foods.slice();
    const knownFoods: Food[] = [];
    const retired = retiredFoodIdsOf(this.current.data);
    for (const original of entries) {
      // #3652. A stale copy of a merged-away food (a saved day's log, an old saved meal) lands on
      // its keeper, in the same grams, as the merge moves a log. With no keeper on the phone the
      // log keeps the id, which the server still accepts.
      const keeper = original.id ? keeperFor({ ...original, id: original.id }, available, retired) : null;
      const moved = keeper
        ? original.quantityMultiplier * lookAlikeFactor(original, keeper)
        : original.quantityMultiplier;
      const entry =
        keeper && keeper.id !== original.id && quantityMultiplierInRange(moved)
          ? { ...keeper, quantityMultiplier: moved }
          : original;
      let foodId = entry.id;
      if (foodId && !available.some((food) => food.id === foodId) && !retired.has(foodId)) {
        knownFoods.push(
          validFood(entry, foodId).snapshot,
        );
      }
      if (!foodId) {
        foodId = this.uuid();
        const { valid, snapshot } = validFood(entry, foodId);
        if (rejectMealImage(valid.imageDataUri, FOOD_ITEM_IMAGE_MAX_BYTES)) {
          throw new Error('That thumbnail is too large. Remove or resize it.');
        }
        const duplicate = findDuplicateFoodItem(snapshot, available);
        if (
          duplicate &&
          (!valid.imageDataUri || duplicate.imageDataUri === valid.imageDataUri) &&
          (!valid.barcode || duplicate.barcode === valid.barcode)
        ) {
          foodId = duplicate.id;
        } else {
          changes.push({ domain: 'food_items', date, payload: valid });
          available.push(snapshot);
        }
      }
      changes.push({
        domain: 'food_logs',
        date,
        unseen: true,
        before: null,
        payload: {
          id: this.uuid(),
          mealTypeId,
          foodItemId: foodId,
          quantityMultiplier: entry.quantityMultiplier,
          loggedAt: at,
          savedMealId: group?.savedMealId ?? null,
          mealGroupId: groupId,
          mealGroupName: group?.name ?? null,
        },
      });
    }
    if (clearEstimateFor) {
      changes.push({
        domain: 'plan_meal_answers',
        date,
        payload: { planMealId: clearEstimateFor, logDate: date, deleted: true },
      });
    }
    await this.enqueue(changes, knownFoods);
  }
  async queueHttp(
    kind: 'targets' | 'complete' | 'restrictions' | 'plan-link' | 'meal-status',
    date: string,
    payload: Record<string, unknown>,
  ) {
    if (!this.current.ready || this.current.denied || this.canceled) {
      throw new Error('Check your account before saving.');
    }
    const parsed = httpBodies[kind].parse(kind === 'targets' ? wholeTargets(payload) : payload);
    const op = httpSchema.parse({ id: this.uuid(), kind, date, payload: parsed });
    await this.write((state) => ({
      http: [
        ...state.http.filter(
          (prior) =>
            !(
              kind === 'meal-status' &&
              prior.kind === kind &&
              prior.date === date &&
              prior.payload.mealTypeId === op.payload.mealTypeId
            ),
        ),
        op,
      ],
      error: null,
    }));
    // Not announced yet (#4427): the server does not hold it, so a re-read now would come back
    // without it. The local overlay already shows it; the confirmation announces it.
    this.revision++;
    void this.sync();
  }
  async setMealSkipped(mealTypeId: string, date: string, skipped: boolean) {
    if (!this.current.data.mealTypes.some((type) => type.id === mealTypeId)) {
      throw new Error('This meal group is no longer available.');
    }
    if (skipped && this.view(date).logs.some((log) => log.mealTypeId === mealTypeId)) {
      throw new Error('This meal already has recorded food.');
    }
    await this.queueHttp('meal-status', date, { date, mealTypeId, skipped });
  }
  async editLog(log: FoodLog, quantityMultiplier: number, mealTypeId = log.mealTypeId) {
    await this.enqueue([
      {
        domain: 'food_logs',
        date: log.date,
        sentServingG: log.foodItem.servingSizeG,
        before: beforeChange(log),
        payload: {
          id: log.id,
          mealTypeId,
          foodItemId: log.foodItemId,
          quantityMultiplier,
          loggedAt: log.loggedAt,
          savedMealId: log.savedMealId,
          mealGroupId: log.mealGroupId,
          mealGroupName: log.mealGroupName,
        },
      },
    ]);
  }
  async removeLogs(logs: FoodLog[]) {
    await this.enqueue(
      logs.map((log) => ({
        domain: 'food_logs',
        date: log.date,
        payload: { id: log.id, deleted: true },
      })),
    );
  }
  async restoreLogs(logs: FoodLog[]) {
    await this.enqueue(
      logs.map((log) => ({
        domain: 'food_logs' as const,
        date: log.date,
        sentServingG: log.foodItem.servingSizeG,
        // An undo brings the food back under a new id, which holds nothing earlier.
        before: null,
        payload: {
          id: log.id,
          mealTypeId: log.mealTypeId,
          foodItemId: log.foodItemId,
          quantityMultiplier: log.quantityMultiplier,
          loggedAt: log.loggedAt,
          savedMealId: log.savedMealId,
          mealGroupId: log.mealGroupId,
          mealGroupName: log.mealGroupName,
        },
      })),
      logs.map((log) => log.foodItem),
    );
  }
  async saveMeal(
    payload: z.infer<typeof SavedMealSchema>,
    date: string,
    foods: FoodEntry[] = [],
  ) {
    const [id] = await this.saveMeals([{ payload, foods }], date);
    return id;
  }
  /**
   * Several meals in one local write, so a batch (a friend's library, #2218) is queued whole or not
   * at all and works offline. Each meal's new foods go ahead of it, and a food one meal minted is
   * reused by the next rather than minted again, since the duplicate check sees the earlier ones.
   * Returns the ids of the saved meals, in order.
   */
  async saveMeals(
    meals: { payload: z.infer<typeof SavedMealSchema>; foods?: FoodEntry[] }[],
    date: string,
  ) {
    const available = this.view(date).foods.slice();
    const changes: {
      domain: 'food_items' | 'saved_meals';
      date: string;
      payload: Record<string, unknown>;
    }[] = [];
    const ids: string[] = [];
    for (const { payload, foods = [] } of meals) {
      const aliases = new Map<string, string>();
      for (const food of foods) {
        const id = food.id ?? this.uuid();
        const { valid, snapshot } = validFood(food, id);
        const duplicate = findDuplicateFoodItem(snapshot, available);
        if (
          duplicate &&
          (!valid.imageDataUri || duplicate.imageDataUri === valid.imageDataUri) &&
          (!valid.barcode || duplicate.barcode === valid.barcode)
        ) {
          aliases.set(id, duplicate.id);
        } else {
          available.push(snapshot);
          changes.push({ domain: 'food_items', date, payload: valid });
        }
      }
      const value = SavedMealSchema.parse({
        ...payload,
        id: payload.id ?? this.uuid(),
        items: payload.items.map((i) => ({
          ...i,
          foodItemId: aliases.get(i.foodItemId) ?? i.foodItemId,
        })),
      });
      changes.push({ domain: 'saved_meals', date, payload: value });
      ids.push(value.id!);
    }
    await this.enqueue(changes);
    return ids;
  }
  async logMeal(meal: SavedMeal, date: string, mealTypeId: string, portions = 1) {
    await this.logFoods(
      meal.items.map((item) => ({
        ...item.foodItem,
        quantityMultiplier: (item.quantityMultiplier * portions) / meal.servings,
      })),
      date,
      mealTypeId,
      { savedMealId: meal.id, name: meal.name },
    );
  }
  async editGroup(logs: FoodLog[], scale: number, mealTypeId: string) {
    await this.enqueue(
      logs.map((log) => ({
        domain: 'food_logs',
        date: log.date,
        sentServingG: log.foodItem.servingSizeG,
        before: beforeChange(log),
        payload: {
          id: log.id,
          mealTypeId,
          foodItemId: log.foodItemId,
          quantityMultiplier: log.quantityMultiplier * scale,
          loggedAt: log.loggedAt,
          savedMealId: log.savedMealId,
          mealGroupId: log.mealGroupId,
          mealGroupName: log.mealGroupName,
        },
      })),
    );
  }
  async logSupplement(s: Supplement, date: string, amount?: number) {
    const dose = s.defaultAmount ?? null;
    await this.enqueue([
      {
        domain: 'supplement_logs',
        date,
        payload: s.loggedToday
          ? { supplementId: s.id, logDate: date, deleted: true }
          : {
              supplementId: s.id,
              logDate: date,
              amount: amount ?? dose,
              unit: s.unit ?? null,
              doseText: s.dose ?? null,
              takenAt: new Date(this.now()).toISOString(),
            },
      },
    ]);
  }
  sync(): Promise<void> {
    if (this.flushing) {
      return this.flushing;
    }
    if (!this.current.ready || this.current.denied || this.canceled) {
      return Promise.resolve();
    }
    // Nothing queued and no error to clear: a sync would only publish "syncing" twice. The queues
    // are all it uploads, and the only other thing it does is clear a stale error, so keep that.
    if (
      !this.current.error &&
      !this.current.operations.some((op) => !deadLettered(op)) &&
      !this.current.http.some((op) => !deadLettered(op))
    ) {
      // A write still in flight may be the change about to be queued: wait for it, then decide.
      return this.unsettled ? this.writes.then(() => this.sync()) : Promise.resolve();
    }
    const generation = this.generation;
    this.publish({ syncing: true });
    this.flushing = (async () => {
      const deferredStatuses = new Set<string>();
      try {
        // #4428. A change queued while this flush ran (its own `sync` joined this one) is uploaded
        // by another pass, not left for the 60-second timer. Bounded: a store written to without
        // pause ends here, and the next sync carries on.
        for (let pass = 0; pass < FLUSH_PASSES; pass++) {
          try {
            await this.flushPass(generation, deferredStatuses);
          } catch (cause) {
            // A confirmation read that kept being overtaken is not a failure: the change is queued
            // and the next pass reads again.
            if (cause instanceof NutritionBusy) {
              continue;
            }
            throw cause;
          }
          this.publish({ error: null });
          await this.writes;
          if (generation !== this.generation || !this.hasWaiting(deferredStatuses)) {
            break;
          }
        }
      } catch (cause) {
        if (generation === this.generation) {
          const denied = isAuthRefusal(cause);
          if (denied) {
            this.denialRevision++;
          }
          this.publish({
            denied: this.current.denied || denied,
            error: failureNotice(
              'Saved on this phone. Nutrition changes will upload when connected.',
              cause,
            ),
          });
        }
      }
    })().finally(() => {
      if (generation === this.generation) {
        this.flushing = null;
        this.publish({ syncing: false });
      }
    });
    return this.flushing;
  }
  // Queued changes this flush has not set aside, passed over or deferred.
  private hasWaiting(deferredStatuses: Set<string>) {
    return (
      readyToSend(this.current.operations, this.now(), dependsOn).length > 0 ||
      readyToSend(
        this.current.http.filter(
          (op) =>
            !deferredStatuses.has(op.id) && !waitsOnChange(op, this.current.operations),
        ),
        this.now(),
        sameRequest,
      ).length > 0
    );
  }
  // One pass over the queues: every change uploaded and read back, in order.
  private async flushPass(generation: number, deferredStatuses: Set<string>) {
    await this.writes;
    // A change set aside (#3638) is passed over, so one refusal never holds the queue for good.
    // One refused but not yet set aside waits out its back-off (`retryAt`); changes about other
    // rows go ahead of it, but one that depends on it, or is about the same row, stays behind (a
    // food before its log). The refusal is reported when the pass ends.
    // Once the server has refused a batch as a whole, the rest of this pass goes one change at a
    // time: trying the batch again before every single push doubles the requests for nothing.
    let singly = false;
    let refused: unknown = null;
    for (;;) {
      if (generation !== this.generation) {
        break;
      }
      const live = readyToSend(this.current.operations, this.now(), dependsOn);
      if (!live.length) {
        break;
      }
      const head = live[0];
      if (batchable(head) && !singly) {
        // The day's run from the head of the queue: its order is the queue's, and it ends at the
        // first change of another kind or day, at the push limit, or at a second change to a row.
        const run: NutritionOperation[] = [];
        const rows = new Set<string>();
        let sending = 0;
        for (const op of live) {
          if (
            !batchable(op) ||
            op.date !== head.date ||
            rows.has(rowKeyOf(op)) ||
            (!op.acknowledged && sending === PUSH_BATCH_LIMIT)
          ) {
            break;
          }
          rows.add(rowKeyOf(op));
          run.push(op);
          sending += op.acknowledged ? 0 : 1;
        }
        try {
          await this.uploadBatch(run, generation);
          continue;
        } catch (failure) {
          if (failure instanceof BatchRefused) {
            singly = true;
          } else if (failure instanceof ChangeRefused) {
            // Counted against its change, which now waits; the rest of the queue goes on.
            refused ??= failure;
            continue;
          } else {
            throw failure;
          }
        }
      }
      try {
        await this.upload(head, generation);
      } catch (failure) {
        const refusal = refusalOf(failure);
        if (refusal === null || generation !== this.generation) {
          throw failure;
        }
        if (!(await this.refuse('operations', head, refusal))) {
          refused ??= failure;
        }
      }
    }
    for (;;) {
      const op = readyToSend(
        this.current.http.filter(
          (x) => !deferredStatuses.has(x.id) && !waitsOnChange(x, this.current.operations),
        ),
        this.now(),
        sameRequest,
      )[0];
      if (!op || generation !== this.generation) {
        break;
      }
      try {
        if ((await this.request(op, generation)) === 'deferred') {
          deferredStatuses.add(op.id);
        }
      } catch (failure) {
        const refusal = refusalOf(failure);
        if (refusal === null || generation !== this.generation) {
          throw failure;
        }
        if (!(await this.refuse('http', op, refusal))) {
          refused ??= failure;
        }
      }
    }
    if (refused !== null && generation === this.generation) {
      throw refused;
    }
  }
  // Counts one refusal against a queued change (an unchanged copy, in case it was edited
  // meanwhile). True once it is set aside, when the queue carries on past it.
  private async refuse(
    list: 'operations' | 'http',
    op: { id: string; rejected?: Rejection },
    error: string,
  ) {
    const rejected = countRefusal(op.rejected, error, this.now());
    await this.write((state) =>
      list === 'operations'
        ? {
            operations: state.operations.map((x) =>
              x.id === op.id && JSON.stringify(x.rejected) === JSON.stringify(op.rejected)
                ? { ...x, rejected }
                : x,
            ),
          }
        : {
            http: state.http.map((x) =>
              x.id === op.id && JSON.stringify(x.rejected) === JSON.stringify(op.rejected)
                ? { ...x, rejected }
                : x,
            ),
          },
    );
    return deadLettered({ rejected });
  }
  // Sync health: the changes set aside, and Retry / Discard for one of them.
  failed(): FailedItem[] {
    return [
      ...this.current.operations
        .filter((op) => deadLettered(op))
        .map((op) => failedItem('nutrition', op.id, op.domain, op.date, op.rejected!)),
      ...this.current.http
        .filter((op) => deadLettered(op))
        .map((op) => failedItem('nutrition-request', op.id, op.kind, op.date, op.rejected!)),
      ...unreadableItems('nutrition', this.current.unreadable),
    ];
  }
  retryState(id: string): RetryState {
    if (this.current.unreadable.some((entry) => entry.id === id)) {
      return 'failing';
    }
    const op = [...this.current.operations, ...this.current.http].find((x) => x.id === id);
    return !op ? 'synced' : op.rejected ? 'failing' : 'waiting';
  }
  /** The person has seen the notices; they no longer come back after a sync or a restart. */
  async acknowledgeSetAside() {
    if (!this.current.setAside.length) {
      return;
    }
    await this.write(() => ({ setAside: [] }));
  }
  // Retry: forget the refusals and send it again from the start, push included.
  async retryRejected(id: string) {
    await this.write((state) => {
      const target = state.operations.find((op) => op.id === id && deadLettered(op));
      // A newer change to the same row is queued or already going up: sending this one after it
      // would put the older value over it. It is dropped, and the person is told (#4726).
      let operations = state.operations;
      if (supersededOnRetry(operations, id, (a, b) => rowKeyOf(a) === rowKeyOf(b))) {
        const at = operations.findIndex((op) => op.id === id);
        const trimmed =
          target?.domain === 'day_checkins'
            ? trimOlderCheckins(operations, new Set([id]), (old) =>
                operations
                  .slice(at + 1)
                  .filter((op) => !deadLettered(op) && rowKeyOf(op) === rowKeyOf(old)),
              )
            : null;
        if (trimmed && !trimmed.emptied.size) {
          operations = trimmed.queue;
        } else return {
          operations: state.operations.filter((op) => op.id !== id),
          setAside: addNotice(state.setAside, replacedNotice(kindOf(target!))),
        };
      }
      const request = supersededOnRetry(state.http, id, sameRequest);
      if (request) {
        return {
          http: state.http.filter((op) => op.id !== id),
          setAside: addNotice(state.setAside, replacedNotice(HTTP_KINDS[request.kind])),
        };
      }
      return {
        operations: operations.map((op) =>
          op.id === id && deadLettered(op) ? { ...op, rejected: undefined, acknowledged: false } : op,
        ),
        http: state.http.map((op) =>
          op.id === id && deadLettered(op) ? { ...op, rejected: undefined } : op,
        ),
      };
    });
    await this.sync();
  }
  // Discard: drop that one change from this phone's queue. Nothing on the server is touched, and
  // the day's next read shows the server's copy again.
  //
  // `unreadable` says the item is a raw record that could not be read: only that record goes, never
  // a good change that happens to share its id. A discarded saved meal takes its `plan-link`
  // request with it; sent alone, the link would name a meal that never reached the server and be
  // refused for ever.
  async discardRejected(id: string, unreadable = false) {
    await this.write((state) => {
      if (unreadable) {
        return { unreadable: state.unreadable.filter((entry) => entry.id !== id) };
      }
      const gone = state.operations.find((op) => op.id === id && deadLettered(op));
      return {
        operations: state.operations.filter((op) => op !== gone),
        http: state.http.filter(
          (op) =>
            !(op.id === id && deadLettered(op)) &&
            !(gone && op.kind === 'plan-link' && op.payload.savedMealId === gone.payload.id),
        ),
      };
    });
    this.changed();
  }
  // #4429. One day's run of changes: sent in one push, then each kind read back once, then each
  // change judged on its own. The server's answer says which changes it refused; those are counted
  // against themselves alone (and set aside at the limit) while the rest are acknowledged, read
  // back and removed. A push that is lost, times out or is answered 429/5xx counts against none and
  // leaves every change queued: the next flush sends the same ids again.
  private async uploadBatch(run: NutritionOperation[], generation: number) {
    let unsent = run.filter((op) => !op.acknowledged);
    const refusedNow = new Set<string>();
    let pending: ChangeRefused | null = null;
    let held: Error | null = null;
    const fresh = new Set(unsent.filter((op) => op.unseen).map((op) => op.id));
    if (fresh.size) {
      // Saved before the request is sent: from here a delete of these logs follows them.
      await this.write((state) => ({
        operations: state.operations.map((x) => (fresh.has(x.id) ? withoutUnseen(x) : x)),
      }));
      if (generation !== this.generation) {
        return;
      }
      // A delete that was already waiting its turn to be written ran ahead of that write, found
      // its log still unseen and dropped the create with nothing queued behind it. `run` was read
      // before either write, so what the queue no longer holds must not be sent: the server
      // would keep a log the person deleted.
      const queued = new Set(this.current.operations.map((x) => x.id));
      unsent = unsent.filter((op) => queued.has(op.id));
      run = run.filter((op) => queued.has(op.id));
      if (!run.length) {
        return;
      }
    }
    if (unsent.length) {
      let answer: unknown;
      try {
        answer = await this.connection.post('/api/sync/push', {
          mutations: unsent.map((op) => ({
            id: op.id,
            domain: op.domain,
            date: op.date,
            payload: op.payload,
          })),
        });
      } catch (cause) {
        // A refusal of the whole request names no change; send them one at a time so it lands on
        // the one the server objects to.
        if (unsent.length > 1 && refusalOf(cause) !== null) {
          throw new BatchRefused();
        }
        throw cause;
      }
      const result = z
        .object({ processed: z.number(), errors: z.array(z.unknown()), warnings: z.unknown().optional() })
        .parse(answer);
      if (generation !== this.generation) {
        return;
      }
      const verdicts = readBatchAnswer(unsent, result);
      // A change held (the server could not write it) may be one that later changes in the batch
      // depend on: a refusal after the first hold says nothing about its own change, so it counts
      // for nothing and is sent again.
      const firstHold = unsent.findIndex((op) => verdicts.get(op.id)?.kind === 'hold');
      const accepted = new Set<string>();
      const skipped: NutritionOperation[] = [];
      const refusals: { op: NutritionOperation; error: string }[] = [];
      unsent.forEach((op, index) => {
        const verdict = verdicts.get(op.id)!;
        if (verdict.kind === 'accepted' && verdict.deletedRow) {
          skipped.push(op);
        } else if (verdict.kind === 'accepted') {
          accepted.add(op.id);
        } else if (verdict.kind === 'refused' && (firstHold === -1 || index < firstHold)) {
          refusals.push({ op, error: verdict.error });
        }
      });
      if (firstHold !== -1) {
        const verdict = verdicts.get(unsent[firstHold].id)!;
        held = new Error(verdict.kind === 'hold' ? verdict.error : 'Upload not confirmed.');
      }
      if (accepted.size) {
        await this.write((state) => ({
          operations: state.operations.map((x) =>
            accepted.has(x.id) ? { ...x, acknowledged: true } : x,
          ),
        }));
      }
      for (const { op, error } of refusals) {
        refusedNow.add(op.id);
        if (!(await this.refuse('operations', op, error))) {
          pending ??= new ChangeRefused(error);
        }
      }
      for (const op of unsent) {
        if (!accepted.has(op.id)) {
          refusedNow.add(op.id);
        }
      }
      if (skipped.length) {
        await this.dropDeleted(skipped);
      }
      if (held) {
        throw held;
      }
    }
    if (generation !== this.generation) {
      return;
    }
    const members = run.filter((op) => !refusedNow.has(op.id));
    const date = run[0].date;
    const kindOf = (op: NutritionOperation) =>
      op.domain === 'food_logs' ? 'logs' : op.domain === 'food_items' ? 'foods' : 'answers';
    for (const kind of new Set(members.map(kindOf))) {
      const refreshed = await this.readBack(kind, date, generation);
      if (generation !== this.generation) {
        return;
      }
      if (!refreshed || this.current.errors[this.refreshKey(kind, date)]) {
        throw new Error('Readback failed.');
      }
    }
    const confirmed: NutritionOperation[] = [];
    const unconfirmed: { op: NutritionOperation; error: string }[] = [];
    for (const op of members) {
      try {
        await this.confirmUploaded(op, generation);
        if (generation !== this.generation) {
          return;
        }
        confirmed.push(op);
      } catch (failure) {
        if (!(failure instanceof ChangeRefused)) {
          throw failure;
        }
        unconfirmed.push({ op, error: failure.message });
      }
    }
    if (confirmed.length) {
      const gone = new Set(confirmed.map((op) => op.id));
      await this.write((state) => {
        const { older, queue } = settleOlder(confirmed, state.operations);
        return {
          operations: queue.filter((x) => !gone.has(x.id) && !older.has(x.id)),
          ...(older.size ? { setAside: addReplaced(state.setAside, state.operations, older) } : {}),
        };
      });
      this.changed({
        library: confirmed.some((op) => op.domain === 'food_items'),
        logsOnly: confirmed.every((op) => op.domain === 'food_logs'),
      });
    }
    for (const { op, error } of unconfirmed) {
      if (!(await this.refuse('operations', op, error))) {
        pending ??= new ChangeRefused(error);
      }
    }
    if (pending) {
      throw pending;
    }
  }
  // #5255: the server skipped these edits because their rows are deleted (all of one domain: food
  // logs, or one supplement). Every queued edit of those rows goes, set-aside ones included, and so
  // does the row from the phone's copy. A queued delete stays; where this phone is deleting the row
  // anyway, there is nothing to tell.
  private async dropDeleted(skipped: NutritionOperation[]) {
    const domain = skipped[0].domain;
    const supplement = domain === 'supplements';
    const ids = new Set(skipped.map((op) => String(op.payload.id)));
    await this.write((state) => {
      const deleting = new Set(
        state.operations
          .filter((op) => op.domain === domain && op.payload.deleted)
          .map((op) => String(op.payload.id)),
      );
      return {
        operations: state.operations.filter(
          (op) => !(op.domain === domain && !op.payload.deleted && ids.has(String(op.payload.id))),
        ),
        data: supplement
          ? { ...state.data, supplements: state.data.supplements.filter((row) => !ids.has(row.id)) }
          : {
              ...state.data,
              days: Object.fromEntries(
                Object.entries(state.data.days).map(([day, logs]) => [
                  day,
                  logs.filter((log) => !ids.has(log.id)),
                ]),
              ),
            },
        ...([...ids].some((id) => !deleting.has(id))
          ? {
              setAside: addNotice(
                state.setAside,
                supplement ? SUPPLEMENT_DELETED_NOTICE : FOOD_LOG_DELETED_NOTICE,
              ),
            }
          : {}),
      };
    });
    this.changed({ logsOnly: !supplement });
  }
  // Whether the read-back of a pushed change shows it; ChangeRefused when it does not.
  private async confirmUploaded(op: NutritionOperation, generation: number) {
    if (
      op.domain === 'food_items' &&
      !this.current.data.foods.some((food) => food.id === op.payload.id)
    ) {
      const items = coreSpecs.foods.schema.parse(
        await this.connection.get(coreSpecs.foods.path, { q: String(op.payload.name) }),
      );
      if (generation !== this.generation) {
        return;
      }
      if (!items.some((food) => food.id === op.payload.id)) {
        throw new ChangeRefused('Food-item readback not confirmed.');
      }
      await this.write((state) => ({
        data: { ...state.data, foods: mergeIds(state.data.foods, items) },
      }));
    }
    if (op.domain === 'food_logs') {
      if (!logConfirmed(this.current, op)) {
        throw new ChangeRefused('Readback not confirmed.');
      }
    }
    if (!confirmedOperation(this.current, op)) {
      throw new ChangeRefused('Readback not confirmed.');
    }
  }
  // One queued change: pushed, then read back. A refusal or a read-back that came back without
  // the change throws ChangeRefused, which the flush counts; anything else throws as it is.
  private async upload(op: NutritionOperation, generation: number) {
    if (!op.acknowledged) {
      if (op.unseen) {
        await this.write((state) => ({
          operations: state.operations.map((x) =>
            x.id === op.id ? withoutUnseen(x) : x,
          ),
        }));
        // Dropped by a delete that was written ahead of that write (see `uploadBatch`): not sent.
        if (!this.current.operations.some((x) => x.id === op.id)) {
          return;
        }
      }
      const result = z
        .object({ processed: z.number(), errors: z.array(z.unknown()), warnings: z.unknown().optional() })
        .parse(
          await this.connection.post('/api/sync/push', {
            mutations: [
              { id: op.id, domain: op.domain, date: op.date, payload: op.payload },
            ],
          }),
        );
      const verdict = readPushAnswer(op, result);
      if (verdict.kind === 'hold') {
        throw new Error(verdict.error);
      }
      if (verdict.kind === 'refused') {
        throw new ChangeRefused(verdict.error);
      }
      if (generation !== this.generation) {
        return;
      }
      if (verdict.kind === 'accepted' && verdict.deletedRow) {
        await this.dropDeleted([op]);
        return;
      }
      // #4312: the server skipped this write because the meal was deleted. It is settled: leave the
      // queue (and so the list overlay) without a read-back, which could never show the meal.
      if (verdict.kind === 'accepted' && verdict.deletedMeal && op.domain === 'saved_meals') {
        await this.write((state) => ({
          operations: state.operations.filter((x) => x.id !== op.id),
          data: { ...state.data, meals: state.data.meals.filter((m) => m.id !== op.payload.id) },
        }));
        this.changed({ library: true });
        return;
      }
      await this.write((state) => ({
        operations: state.operations.map((x) =>
          x.id === op.id ? { ...x, acknowledged: true } : x,
        ),
      }));
    }
    if (
      op.domain === 'supplement_logs' &&
      op.date !==
        toAestDay(
          new Date(this.now()),
          this.connection.timezone ?? deviceTimezone(),
        )
    ) {
      await this.confirmHistoricalDose(op);
      if (generation !== this.generation) {
        return;
      }
      await this.write((state) => ({
        operations: state.operations.filter((x) => x.id !== op.id),
      }));
      this.changed();
      return;
    }
    const kind =
      op.domain === 'food_logs'
        ? 'logs'
        : op.domain === 'food_items'
          ? 'foods'
          : op.domain === 'saved_meals'
            ? 'meals'
            : op.domain === 'day_checkins'
              ? 'checkin'
              : op.domain === 'plan_meal_answers'
                ? 'answers'
                : 'supplements';
    const refreshed = await this.readBack(kind, op.date, generation);
    if (generation !== this.generation) {
      return;
    }
    const key =
      kind +
      (['logs', 'checkin', 'answers', 'supplements'].includes(kind) ? ':' + op.date : '');
    if (!refreshed || this.current.errors[key]) {
      throw new Error('Readback failed.');
    }
    if (
      kind === 'foods' &&
      !this.current.data.foods.some((food) => food.id === op.payload.id)
    ) {
      const items = coreSpecs.foods.schema.parse(
        await this.connection.get(coreSpecs.foods.path, { q: String(op.payload.name) }),
      );
      if (generation !== this.generation) {
        return;
      }
      if (!items.some((food) => food.id === op.payload.id)) {
        throw new ChangeRefused('Food-item readback not confirmed.');
      }
      await this.write((state) => ({
        data: { ...state.data, foods: mergeIds(state.data.foods, items) },
      }));
    }
    if (kind === 'logs' && !logConfirmed(this.current, op)) {
      throw new ChangeRefused('Readback not confirmed.');
    }
    if (!confirmedOperation(this.current, op)) {
      throw new ChangeRefused('Readback not confirmed.');
    }
    await this.write((state) => {
      const { older, queue } = settleOlder([op], state.operations);
      return {
        operations: queue.filter((x) => x.id !== op.id && !older.has(x.id)),
        ...(older.size ? { setAside: addReplaced(state.setAside, state.operations, older) } : {}),
      };
    });
    this.changed({ library: op.domain === 'food_items', logsOnly: op.domain === 'food_logs' });
  }
  // One queued request, then its read-back. 'deferred' leaves it for a later sync this flush.
  private async request(
    op: NutritionState['http'][number],
    generation: number,
  ): Promise<'done' | 'deferred'> {
    const path =
      op.kind === 'plan-link'
        ? `/api/nutrition/meal-plans/meals/${op.payload.planMealId}`
        : op.kind === 'targets'
          ? '/api/nutrition/targets'
          : op.kind === 'complete'
            ? '/api/food-logging-complete'
            : op.kind === 'meal-status'
              ? '/api/nutrition/meal-statuses'
              : '/api/nutrition/dietary-restrictions';
    const method =
      op.kind === 'plan-link'
        ? this.connection.patch
        : op.kind === 'complete' || op.kind === 'meal-status'
          ? this.connection.post
          : this.connection.put;
    if (!method) {
      throw new Error('This action is unavailable.');
    }
    try {
      await method(
        path,
        op.kind === 'plan-link'
          ? { savedMealId: op.payload.savedMealId }
          : op.kind === 'meal-status'
            ? { ...op.payload, decisionId: op.id }
            : op.kind === 'targets'
              ? wholeTargets(op.payload)
              : op.payload,
      );
    } catch (cause) {
      if (
        op.kind === 'meal-status' &&
        cause instanceof ApiError &&
        cause.status === 404
      ) {
        return 'deferred';
      }
      throw cause;
    }
    if (generation !== this.generation) {
      return 'done';
    }
    if (op.kind === 'targets') {
      const refreshed = await this.readBack('targets', op.date, generation);
      if (!refreshed || this.current.errors.targets) {
        throw new Error('Readback failed.');
      }
      if (!matches(this.current.data.targets, wholeTargets(op.payload))) {
        throw new ChangeRefused('Readback not confirmed.');
      }
    }
    if (op.kind === 'complete') {
      // Preserve queued completion requests from earlier app versions.
      const refreshed = await this.readBack('checkin', op.date, generation);
      const checkin = this.current.data.checkins[op.date] as {
        foodLoggingCompletedAt?: unknown;
      } | null;
      if (!refreshed || this.current.errors['checkin:' + op.date]) {
        throw new Error('Readback failed.');
      }
      if (Boolean(checkin?.foodLoggingCompletedAt) !== op.payload.complete) {
        throw new ChangeRefused('Readback not confirmed.');
      }
    }
    if (op.kind === 'meal-status') {
      const refreshed = await this.readBack('mealStatuses', op.date, generation);
      const row = this.current.data.mealStatuses[op.date]?.find(
        (choice) => choice.mealTypeId === op.payload.mealTypeId,
      );
      if (!refreshed) {
        throw new Error('Meal-status readback failed.');
      }
      if (!row || row.decisionId !== op.id || row.skipped !== op.payload.skipped) {
        throw new ChangeRefused('Meal-status readback not confirmed.');
      }
    }
    if (op.kind === 'restrictions') {
      const response = z
        .object({
          mine: z.array(z.object({ restrictionId: z.string(), severity: z.string() })),
        })
        .parse(await this.connection.get('/api/nutrition/dietary-restrictions'));
      const entries = op.payload.entries as { restrictionId: string; severity: string }[];
      if (
        response.mine.length !== entries.length ||
        !entries.every((entry) => response.mine.some((row) => matches(row, entry)))
      ) {
        throw new ChangeRefused('Readback not confirmed.');
      }
    }
    if (op.kind === 'plan-link') {
      const plans = z
        .object({
          plans: z.array(
            z.object({
              variants: z.array(
                z.object({
                  meals: z.array(
                    z.object({ id: z.string(), savedMealId: z.string().nullable() }),
                  ),
                }),
              ),
            }),
          ),
        })
        .parse(await this.connection.get('/api/nutrition/meal-plans'));
      if (
        !plans.plans.some((plan) =>
          plan.variants.some((v) =>
            v.meals.some(
              (m) =>
                m.id === op.payload.planMealId &&
                m.savedMealId === op.payload.savedMealId,
            ),
          ),
        )
      ) {
        throw new ChangeRefused('Meal link readback not confirmed.');
      }
      await this.write((state) => ({
        data: {
          ...state.data,
          planLinks: {
            ...state.data.planLinks,
            [String(op.payload.planMealId)]: String(op.payload.savedMealId),
          },
        },
      }));
    }
    if (generation !== this.generation) {
      return 'done';
    }
    await this.write((state) => {
      const older = requestsReplacedBy(op, state.http);
      return {
        http: state.http.filter((x) => x.id !== op.id && !older.has(x.id)),
        ...(older.size
          ? { setAside: addNotice(state.setAside, replacedNotice(HTTP_KINDS[op.kind])) }
          : {}),
      };
    });
    // A meal's skip mark (the un-skip a logged food queues) is a day-level answer, like a log.
    this.changed({ logsOnly: op.kind === 'meal-status' });
    return 'done';
  }
  // #4341: the view is rebuilt from scratch (every food flattened, each queued change parsed), and
  // roots ask for it on every render. It is a pure function of: `data`, `operations`, `http`,
  // `loaded`, whether the store is `denied` (which swaps in the empty state), and the date. So the
  // result is kept per date for as long as those identities hold; any publish that replaces one of
  // them starts a fresh cache. Other fields (syncing, loading, errors, savedAt) are not inputs.
  private viewCache: {
    data: NutritionState['data'];
    operations: NutritionState['operations'];
    http: NutritionState['http'];
    loaded: NutritionState['loaded'];
    views: Map<string, ReturnType<typeof nutritionView>>;
  } | null = null;
  view(date: string) {
    const state = this.current.denied ? emptyNutrition : this.current;
    let cache = this.viewCache;
    if (
      !cache ||
      cache.data !== state.data ||
      cache.operations !== state.operations ||
      cache.http !== state.http ||
      cache.loaded !== state.loaded
    ) {
      cache = {
        data: state.data,
        operations: state.operations,
        http: state.http,
        loaded: state.loaded,
        views: new Map(),
      };
      this.viewCache = cache;
    }
    let view = cache.views.get(date);
    if (!view) {
      view = nutritionView(state, date);
      // A person pages through days: keep the latest few, dropping the oldest (insertion order).
      if (cache.views.size >= VIEW_CACHE_DATES) {
        cache.views.delete(cache.views.keys().next().value as string);
      }
      cache.views.set(date, view);
    }
    return view;
  }
  private recentCache: {
    data: NutritionState['data'];
    operations: NutritionState['operations'];
    denied: boolean;
    limit: number;
    list: Food[];
  } | null = null;
  /**
   * #4430. The Recent tab's foods from this phone: the days it holds plus the food logs still
   * queued for upload, newest logged first, each live food once, up to `limit`. No request. The
   * list is kept for an unchanged state, so a subscriber's selector gets the same array back.
   */
  recentFoods(limit = RECENT_FOODS_LIMIT): Food[] {
    const state = this.current.denied ? emptyNutrition : this.current;
    const cache = this.recentCache;
    if (
      cache &&
      cache.data === state.data &&
      cache.operations === state.operations &&
      cache.denied === !!this.current.denied &&
      cache.limit === limit
    ) {
      return cache.list;
    }
    const list = recentFoodsOf(state, limit);
    this.recentCache = {
      data: state.data,
      operations: state.operations,
      denied: !!this.current.denied,
      limit,
      list,
    };
    return list;
  }
  /**
   * Whether the phone's own Recent list is as long as the server's cap, so the server read can be
   * left off. Decided from the list itself, through the same overlay `recentFoodsOf` uses: a food
   * logged and then deleted offline counts for nothing, a retired food with no keeper counts for
   * nothing. Below the cap the tab keeps the server read on and shows the phone's foods first.
   */
  phoneRecentIsComplete(): boolean {
    return this.recentFoods().length >= SERVER_RECENT_FOODS;
  }
  async forgetPlanLink(id: string) {
    await this.write((state) => ({
      data: {
        ...state.data,
        planLinks: Object.fromEntries(
          Object.entries(state.data.planLinks).filter(([key]) => key !== id),
        ),
      },
    }));
  }
  private async confirmHistoricalDose(op: NutritionOperation) {
    const rowSchema = z.object({
      supplementId: z.string(),
      logDate: z.string(),
      source: z.string().nullish(),
      amount: z.coerce.number().nullable(),
      unit: z.string().nullable(),
      doseText: z.string().nullable(),
      deletedAt: z.string().nullish(),
    });
    const readbackSchema = z.object({ logs: z.array(rowSchema) });
    // #4339: one owner-scoped read of this supplement's logs for the dose's day, tombstones
    // included, in place of paging the whole sync delta since that day.
    const response = readbackSchema.parse(
      await this.connection.get(`/api/supplements/${op.payload.supplementId}/log/range`, {
        from: op.date,
        to: op.date,
      }),
    );
    if (this.canceled) {
      throw new Error('Account changed.');
    }
    const row = response.logs.find(
      (x) =>
        x.supplementId === op.payload.supplementId &&
        x.logDate === op.date &&
        (x.source ?? 'manual') === 'manual',
    );
    if (
      row &&
      (op.payload.deleted
        ? !!row.deletedAt
        : !row.deletedAt &&
          matches(row, {
            amount: op.payload.amount ?? null,
            unit: op.payload.unit ?? null,
            doseText: op.payload.doseText ?? null,
          }))
    ) {
      return;
    }
    throw new ChangeRefused('Historical dose readback not confirmed.');
  }
  /**
   * Wakes readers now with any change still held in the window (#4818): the app is going to the
   * background, where its timer may not run until it comes back, and the widget and reminders read
   * what was last rendered.
   */
  announceNow() {
    if (this.announceTimer) {
      clearTimeout(this.announceTimer);
      this.announceTimer = null;
    }
    this.flushAnnouncement();
  }
  cancel() {
    this.canceled = true;
    this.generation++;
    if (this.announceTimer) {
      clearTimeout(this.announceTimer);
      this.announceTimer = null;
    }
    this.flushAnnouncement();
  }
  /**
   * #3476. Null when the read fails: a server from before the route answers 404, and a failure here
   * must not cost the food list its refresh. The cursor stays, so the next refresh asks again.
   */
  private async retiredFoods(): Promise<RetiredFoods | null> {
    const since = retiredFoodsSince(this.current.data);
    try {
      return retiredFoodsSchema.parse(
        await this.connection.get(RETIRED_FOODS_PATH, since ? { since } : undefined),
      );
    } catch {
      return null;
    }
  }
}
/** The Recent tab's length: the server's list was 12; the phone holds enough for 50. */
export const RECENT_FOODS_LIMIT = 50;
/** The most foods `GET /api/nutrition/recent-for-meal` returns. */
export const SERVER_RECENT_FOODS = 12;
/**
 * #4430. What `GET /api/nutrition/recent-for-meal` returns with no meal type, computed from the
 * phone: logs newest `loggedAt` first, each food once, a merged-away food as its keeper. The
 * route reads only the last 100 logs; this reads every kept day, so a food eaten last week is
 * found. A queued log is counted, a queued delete drops its log.
 */
export function recentFoodsOf(state: NutritionState, limit = RECENT_FOODS_LIMIT): Food[] {
  let library = [
    ...state.data.meals.flatMap((meal) => meal.items.map((item) => item.foodItem)),
    ...Object.values(state.data.days)
      .flat()
      .map((log) => log.foodItem),
    ...state.data.foods,
  ];
  for (const op of state.operations) {
    if (op.domain === 'food_items') library = mergeIds(library, [foodSchema.parse(op.payload)]);
  }
  const byId = new Map(library.map((food) => [food.id, food]));
  const rows = new Map<string, { at: number; food: Food }>();
  const at = (value: unknown) => Date.parse(String(value)) || 0;
  for (const log of Object.values(state.data.days).flat()) {
    rows.set(log.id, { at: at(log.loggedAt), food: log.foodItem });
  }
  for (const op of state.operations) {
    if (op.domain !== 'food_logs') continue;
    const id = String(op.payload.id);
    if (op.payload.deleted) {
      rows.delete(id);
      continue;
    }
    const body = logBody.safeParse(op.payload);
    const food = body.success ? byId.get(body.data.foodItemId) : undefined;
    if (body.success && food) rows.set(id, { at: at(body.data.loggedAt), food });
  }
  // A row carries the food as it was when its day was read; the phone's current copy wins.
  const newest = [...rows.values()]
    .map((row, index) => ({ at: row.at, food: byId.get(row.food.id) ?? row.food, index }))
    .sort((a, b) => b.at - a.at || b.index - a.index);
  // A retired food with no live keeper on the phone is dropped from the list on purpose: it can
  // no longer be logged, and the server's list leaves it out too.
  return liveRecentFoods(
    newest.map((row) => row.food),
    library,
    retiredFoodIdsOf(state.data),
  ).slice(0, limit);
}
/** Dates whose view `NutritionStore.view` keeps for one unchanged state. */
const VIEW_CACHE_DATES = 8;
function mergeIds<T extends { id: string }>(base: T[], updated: T[]) {
  return [...new Map([...base, ...updated].map((row) => [row.id, row])).values()];
}
const sortedMealTypes = new WeakMap<object, NutritionState['data']['mealTypes']>();
/** The meal types in display order, the same array until the stored list itself changes. */
export function sortedMealTypesOf(state: NutritionState) {
  const types = (state.denied ? emptyNutrition : state).data.mealTypes;
  let sorted = sortedMealTypes.get(types);
  if (!sorted) {
    sorted = types.slice().sort((a, b) => a.sortOrder - b.sortOrder);
    sortedMealTypes.set(types, sorted);
  }
  return sorted;
}
/** What a screen sees with no store: the empty state's view (nothing logged, no targets). */
export function emptyNutritionView() {
  return nutritionView(emptyNutrition, '');
}
export function nutritionView(state: NutritionState, date: string) {
  let foods = [
    ...state.data.meals.flatMap((meal) => meal.items.map((item) => item.foodItem)),
    ...Object.values(state.data.days)
      .flat()
      .map((log) => log.foodItem),
    ...state.data.foods,
  ];
  let meals = state.data.meals.slice();
  let supplements = state.data.supplements.map((s) =>
    state.data.supplementDate === date
      ? s
      : { ...s, loggedToday: false, loggedDose: null, loggedAmount: null },
  );
  let logs = (state.data.days[date] ?? []).slice();
  let checkin = state.data.checkins[date];
  let answers = (state.data.answers[date] ?? []).slice();
  for (const op of state.operations) {
    const p = op.payload;
    if (op.domain === 'food_items') {
      foods = mergeIds(foods, [foodSchema.parse(p)]);
    }
    if (op.domain === 'saved_meals') {
      meals = meals.filter((x) => x.id !== p.id);
      if (!p.deleted) {
        const input = SavedMealSchema.parse(p);
        const items = input.items.flatMap((item) => {
          const food = foods.find((x) => x.id === item.foodItemId);
          return food ? [{ ...item, foodItem: food }] : [];
        });
        meals.push(
          mealSchema.parse({
            ...input,
            items,
            totals: totals(
              items.map((item) => scaleFood(item.foodItem, item.quantityMultiplier)),
            ),
          }),
        );
      }
    }
    if (op.domain === 'supplements') {
      supplements = supplements.filter((x) => x.id !== p.id);
      if (!p.deleted) {
        const prior = state.data.supplements.find((s) => s.id === p.id);
        supplements.push(
          supplementSchema.parse({
            ...prior,
            ...p,
            loggedToday: prior?.loggedToday ?? false,
            reminderEnabled: p.reminderEnabled ?? false,
            reminderTime: p.reminderTime ?? null,
            sortOrder: p.sortOrder ?? 0,
            active: p.active ?? true,
          }),
        );
      }
    }
    if (op.date !== date) {
      continue;
    }
    if (op.domain === 'food_logs') {
      logs = logs.filter((x) => x.id !== p.id);
      if (!p.deleted) {
        const food = foods.find((x) => x.id === p.foodItemId);
        if (food) {
          logs.push(scaledLog(food, { ...logBody.parse(p), date: op.date }));
        }
      }
    }
    if (op.domain === 'supplement_logs') {
      supplements = supplements.map((s) => (s.id === p.supplementId ? overlayDose(s, p) : s));
    }
    if (op.domain === 'day_checkins') {
      checkin = applyDayCheckin(checkin, p);
    }
    if (op.domain === 'plan_meal_answers') {
      answers = answers.filter((a) => a.planMealId !== p.planMealId);
      if (!p.deleted) {
        answers.push(answerSchema.parse(p));
      }
    }
  }
  const targetChanges = state.http.filter((op) => op.kind === 'targets');
  const choices = new Map(
    (state.data.mealStatuses[date] ?? []).map((choice) => [choice.mealTypeId, choice.skipped]),
  );
  for (const op of state.http.filter((op) => op.kind === 'meal-status' && op.date === date)) {
    choices.set(String(op.payload.mealTypeId), op.payload.skipped === true);
  }
  const skipped = [...choices].filter(([, value]) => value).map(([id]) => id);
  const recorded = logs.map((log) => log.mealTypeId);
  const mealStatuses = Object.fromEntries(
    state.data.mealTypes.map((type) => [
      type.id,
      mealLoggingStatus(type.id, recorded, skipped),
    ]),
  );
  const targetView = Object.assign(
    {},
    state.data.targets,
    ...targetChanges.map((op) => op.payload),
  );
  const completion = state.http
    .filter((op) => op.kind === 'complete' && op.date === date)
    .at(-1);
  if (completion) {
    checkin = {
      ...(checkin && typeof checkin === 'object' ? checkin : {}),
      foodLoggingCompletedAt: completion.payload.complete ? 'pending' : null,
    };
  }
  return {
    planLinks: Object.assign(
      {},
      state.data.planLinks,
      ...state.http
        .filter((op) => op.kind === 'plan-link')
        .map((op) => ({ [String(op.payload.planMealId)]: String(op.payload.savedMealId) })),
    ),
    mealTypes: state.data.mealTypes.slice().sort((a, b) => a.sortOrder - b.sortOrder),
    mealStatuses,
    loggingComplete:
      state.loaded.includes('logs:' + date) &&
      mealLoggingComplete(
        state.data.mealTypes.map((type) => type.id),
        recorded,
        skipped,
      ),
    // #3652: merged-away foods are never offered; a stale copy stands for its keeper.
    foods: liveCatalog(mergeIds([], foods), retiredFoodIdsOf(state.data)),
    retiredFoodIds: state.data.retiredFoodIds ?? [],
    meals,
    supplements,
    targets: targetView,
    logs,
    checkin,
    answers,
    totals: state.loaded.includes('logs:' + date) ? totals(logs) : null,
  };
}
