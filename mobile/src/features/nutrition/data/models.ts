import {
  DayCheckinExtrasSchema,
  DayCheckinScalesSchema,
} from '@trainingai/shared/validation/day-checkin';
import { sumMacroTotals } from '@trainingai/shared/nutrition/meal-macro-fit';
import { FoodItemPushSchema } from '@trainingai/shared/validation/food-item';
import { goalBoundSchema, wholeCalorieTarget } from '@trainingai/shared/validation/goal-bounds';
import { SupplementCreateSchema } from '@trainingai/shared/validation/supplement';
import { NutritionIngredientsSchema } from '@trainingai/shared/validators/nutrition-ingredient';
import { SavedMealSchema } from '@trainingai/shared/validators/saved-meal';
import { z } from 'zod';
import { HELD_COPY_MS } from '../../workouts/data/WorkoutResources.ts';
import { isMarked } from '../../../core/sync/marked-answer.ts';
import { rewardViewPaths } from '../../rewards/data/dependencies.ts';
const n = z.number().finite();
const optionalNumber = n.nullish();
const optionalText = z.string().nullish();
export const mealTypeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    emoji: z.string(),
    sortOrder: n,
    timeStartHour: n,
    timeEndHour: n,
    remindersEnabled: z.boolean(),
    required: z.boolean(),
  })
  .passthrough();
export const mealTypeBody = mealTypeSchema.omit({ id: true }).strict();
export const foodSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    brand: optionalText,
    servingSizeG: n,
    calories: n,
    proteinG: n,
    carbsG: n,
    fatG: n,
    fiberG: optionalNumber,
    sugarG: optionalNumber,
    sodiumMg: optionalNumber,
    satFatG: optionalNumber,
    source: z.string(),
    barcode: optionalText,
    imageDataUri: optionalText,
  })
  .passthrough();
export type Food = z.infer<typeof foodSchema>;
export const logSchema = z
  .object({
    id: z.string(),
    date: z.string(),
    mealTypeId: z.string(),
    foodItemId: z.string(),
    quantityMultiplier: n,
    loggedAt: z.string(),
    savedMealId: optionalText,
    mealGroupId: optionalText,
    mealGroupName: optionalText,
    foodItem: foodSchema,
    calories: n,
    proteinG: n,
    carbsG: n,
    fatG: n,
    fiberG: optionalNumber,
    sugarG: optionalNumber,
    sodiumMg: optionalNumber,
    satFatG: optionalNumber,
  })
  .passthrough();
export type FoodLog = z.infer<typeof logSchema>;
export const mealLoggingChoiceSchema = z.object({
  mealTypeId: z.uuid(),
  skipped: z.boolean(),
  decisionId: z.uuid(),
});
export const mealSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    servings: n,
    imageDataUri: optionalText,
    mealTypeIds: z.array(z.string()).default([]),
    items: z.array(
      z
        .object({
          id: z.string().optional(),
          foodItemId: z.string(),
          quantityMultiplier: n,
          foodItem: foodSchema,
        })
        .passthrough(),
    ),
    totals: z.object({ calories: n, proteinG: n, carbsG: n, fatG: n }),
    lastUsedAt: optionalText,
  })
  .passthrough();
export type SavedMeal = z.infer<typeof mealSchema>;
export const supplementSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    dose: optionalText,
    defaultAmount: optionalNumber,
    unit: optionalText,
    startedOn: optionalText,
    stoppedOn: optionalText,
    dosePrompt: z.boolean().default(false),
    reminderEnabled: z.boolean(),
    reminderTime: optionalText,
    sortOrder: n,
    active: z.boolean(),
    loggedToday: z.boolean().default(false),
    loggedDose: z
      .object({
        amount: optionalNumber,
        unit: optionalText,
        doseText: optionalText,
        takenAt: optionalText,
        vialStrengthMg: optionalNumber,
        vialWaterMl: optionalNumber,
        vialUnitsPerMl: optionalNumber,
      })
      .nullish(),
    loggedAmount: z
      .object({
        amount: optionalNumber,
        unit: optionalText,
        contributions: n,
        mixedUnits: z.boolean().optional(),
      })
      .nullish(),
  })
  .passthrough();
export type Supplement = z.infer<typeof supplementSchema>;
export const targetsSchema = z
  .object({
    calories: optionalNumber,
    proteinG: optionalNumber,
    carbsG: optionalNumber,
    fatG: optionalNumber,
    fiberG: optionalNumber,
  })
  .passthrough();
export const targetsBody = z
  .object({
    calories: goalBoundSchema('calories').nullish(),
    proteinG: goalBoundSchema('proteinG').nullish(),
    carbsG: goalBoundSchema('carbsG').nullish(),
    fatG: goalBoundSchema('fatG').nullish(),
    fiberG: goalBoundSchema('fiberG').nullish(),
  })
  .strict();
/**
 * #3670 ②. A targets body as the server stores it: whole kcal, as the current app's form sends
 * (`parseInt`). Applied when the request is queued, and again when it is sent and read back, so a
 * decimal queued by an earlier build neither answers 500 nor fails its read-back forever.
 */
export function wholeTargets<T extends Record<string, unknown>>(body: T): T {
  return typeof body.calories === 'number'
    ? { ...body, calories: wholeCalorieTarget(body.calories) }
    : body;
}
export const eveningSchema = DayCheckinScalesSchema.merge(DayCheckinExtrasSchema)
  .extend({ phase: z.literal('evening') })
  .strict();
export const answerSchema = z
  .object({
    planMealId: z.string(),
    logDate: z.string(),
    answer: z.string().optional(),
    deleted: z.boolean().optional(),
  })
  .passthrough();
export const coreSpecs = {
  mealTypes: { path: '/api/nutrition/meal-types', schema: z.array(mealTypeSchema) },
  foods: { path: '/api/nutrition/food-items', schema: z.array(foodSchema) },
  meals: { path: '/api/nutrition/saved-meals', schema: z.array(mealSchema) },
  supplements: { path: '/api/supplements', schema: z.array(supplementSchema) },
  targets: { path: '/api/nutrition/targets', schema: targetsSchema },
};
export const foodLogsSpec = (date: string) => ({
  path: '/api/nutrition/food-logs',
  query: { date },
  schema: z.array(logSchema),
  ttl: 300000,
});
export const weeklySpec = {
  path: '/api/nutrition/weekly-summary',
  ttl: 300000,
  schema: z.array(
    z.object({
      date: z.string(),
      calories: n,
      proteinG: n,
      carbsG: n,
      fatG: n,
      logged: z.boolean().optional(),
      isToday: z.boolean().optional(),
    }),
  ),
};
export const adherenceSpec = {
  path: '/api/nutrition/adherence',
  ttl: 300000,
  schema: z
    .object({ requiredMealTypeCount: n, adherence7d: n.nullable(), adherence28d: n.nullable() })
    .passthrough(),
};
export const restrictionSpec = {
  path: '/api/nutrition/dietary-restrictions',
  ttl: 3600000,
  schema: z.object({
    catalogue: z.array(
      z
        .object({
          id: z.string(),
          code: z.string(),
          label: z.string(),
          category: z.string(),
          synonyms: z.array(z.string()).default([]),
        })
        .passthrough(),
    ),
    mine: z.array(
      z
        .object({ restrictionId: z.string(), severity: z.enum(['avoid', 'allergy']) })
        .passthrough(),
    ),
  }),
};
export const planMealSchema = z
  .object({
    id: z.string().optional(),
    position: n,
    name: z.string(),
    mealTypeId: optionalText,
    savedMealId: optionalText,
    notes: optionalText,
    suggestedTime: optionalText,
    targetCalories: n,
    targetProteinG: n,
    targetCarbsG: n,
    targetFatG: n,
    ingredients: NutritionIngredientsSchema.default([]),
    actual: z
      .object({ calories: n, proteinG: n, carbsG: n, fatG: n, servingSizeG: n })
      .nullish(),
    source: z.string().optional(),
    matchReason: optionalText,
  })
  .passthrough();
export const variantSchema = z
  .object({
    id: z.string().optional(),
    dayType: z.enum(['all', 'training', 'rest']),
    targetCalories: n,
    targetProteinG: n,
    targetCarbsG: n,
    targetFatG: n,
    meals: z.array(planMealSchema),
  })
  .passthrough();
export const planSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    isActive: z.boolean(),
    mealsPerDay: n,
    targetCalories: n,
    targetProteinG: n,
    targetCarbsG: n,
    targetFatG: n,
    trainingTime: optionalText,
    stores: z.array(z.string()).default([]),
    excludedFoods: z.array(z.string()).default([]),
    restrictionsSnapshot: z
      .array(
        z.object({
          code: z.string(),
          label: z.string(),
          severity: z.enum(['avoid', 'allergy']),
        }),
      )
      .default([]),
    avoidNote: optionalText,
    generatedAt: z.string(),
    lastReviewedAt: optionalText,
    variants: z.array(variantSchema),
  })
  .passthrough();
export type MealPlan = z.infer<typeof planSchema>;
export const planSpec = {
  path: '/api/nutrition/meal-plans',
  ttl: 300000,
  schema: z.object({ plans: z.array(planSchema), activePlanId: z.string().nullable() }),
};
export const draftPlanSchema = planSchema
  .omit({
    id: true,
    name: true,
    isActive: true,
    generatedAt: true,
    lastReviewedAt: true,
    avoidNote: true,
  })
  .extend({ planName: z.string(), allergies: z.array(z.string()).default([]) })
  .passthrough();
export const scanSchema = z
  .object({
    name: z.string(),
    brand: optionalText,
    servingSizeG: n,
    calories: n,
    proteinG: n,
    carbsG: n,
    fatG: n,
    fiberG: optionalNumber,
    sugarG: optionalNumber,
    sodiumMg: optionalNumber,
    satFatG: optionalNumber,
    origin: z.enum(['barcode', 'search', 'photo', 'text', 'url']).optional(),
    barcode: optionalText,
    imageDataUri: optionalText,
    notes: optionalText,
    confidence: z.string().optional(),
    ingredients: NutritionIngredientsSchema.optional(),
    candidates: z.array(z.unknown()).optional(),
  })
  .passthrough();
export type Scan = z.infer<typeof scanSchema>;
export const nutritionPaths = [
  ...rewardViewPaths,
  '/api/day-timeline',
  '/api/nutrition',
  '/api/body-metadata',
  '/api/progress-summary',
  '/api/health-trends',
  '/api/health/trends',
  '/api/day-log',
  '/api/day-checkin',
  '/api/body-battery',
  '/api/readiness-score',
  '/api/weekly-digest',
  '/api/health/dose-vitals',
  '/api/supplements',
  '/api/next-session',
];
/**
 * #4427. What a logged food leaves alone: the answer to a food search (`food-search`, a
 * `food-items?q=` library search) does not change when a log is added. A change to the library
 * itself invalidates these too, so a `keep` is passed only for a log.
 */
export function isFoodSearch(spec: { path: string; query?: Record<string, string> }) {
  return (
    spec.path.startsWith('/api/nutrition/food-search') ||
    (spec.path === '/api/nutrition/food-items' && Object.keys(spec.query ?? {}).length > 0)
  );
}
/**
 * #4791. What a logged food also leaves alone: the saved meal plans, the meal types, the targets
 * and the dietary restrictions are not changed by adding, editing or removing a food log. They
 * lived under the `/api/nutrition` prefix and were read again for every one.
 */
export function isUnrelatedToLogs(spec: { path: string; query?: Record<string, string> }) {
  return [
    '/api/nutrition/meal-plans',
    '/api/nutrition/meal-types',
    '/api/nutrition/targets',
    '/api/nutrition/dietary-restrictions',
  ].some((path) => spec.path === path || spec.path.startsWith(path + '/'));
}
export function totals(
  rows: readonly Pick<Food, 'calories' | 'proteinG' | 'carbsG' | 'fatG'>[],
) {
  return sumMacroTotals(rows);
}
export function scaledLog(
  food: Food,
  row: Pick<
    FoodLog,
    | 'id'
    | 'date'
    | 'mealTypeId'
    | 'foodItemId'
    | 'quantityMultiplier'
    | 'loggedAt'
    | 'savedMealId'
    | 'mealGroupId'
    | 'mealGroupName'
  >,
): FoodLog {
  return {
    ...row,
    foodItem: food,
    ...scaleFood(food, row.quantityMultiplier),
  };
}
export function scaleFood(food: Food, q: number) {
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    calories: Math.round(food.calories * q),
    proteinG: round(food.proteinG * q),
    carbsG: round(food.carbsG * q),
    fatG: round(food.fatG * q),
    ...Object.fromEntries(
      ['fiberG', 'sugarG', 'sodiumMg', 'satFatG'].flatMap((key) =>
        typeof food[key] === 'number' ? [[key, round((food[key] as number) * q)]] : [],
      ),
    ),
  };
}
export { FoodItemPushSchema, SavedMealSchema, SupplementCreateSchema };

const weekWindowValues = z.object({
  restingHeartRate: z.number().nullable(),
  steps: z.number().nullable(),
  sessionVolumeKg: z.number().nullable(),
  weightKg: z.number().nullable(),
});
/** "Against the last week" on the day review: the day's figures beside the seven-day averages. */
export const weekWindowSpec = (date: string) => ({
  path: '/api/day-review/week-window',
  query: { date },
  ttl: 300000,
  // The server names the reads it lost, treadmill steps among them (#4547).
  degraded: isMarked,
  schema: z.object({
    date: z.string(),
    degraded: z.array(z.string()).optional(),
    days: z.array(weekWindowValues.extend({ date: z.string() })),
    sevenDayAverages: weekWindowValues,
  }),
});

/**
 * The end-of-day summary (`POST /api/daily-digest`), kept as a draft per day rather than as a saved
 * view. `savedAt` says when the copy was a good answer; a copy without it (kept before #4547) is not held.
 * `holdEpoch` is the count of the person's own writes when it was kept: a meal logged since (any write)
 * moves that count, so the kept copy, which cannot include the meal, is no longer held.
 */
export const dailyDigestSchema = z.object({
  digest: z.string().nullable(),
  date: z.string(),
  degraded: z.array(z.string()).optional(),
  savedAt: z.number().optional(),
  holdEpoch: z.number().optional(),
});
export type DailyDigest = z.infer<typeof dailyDigestSchema>;
export const dailyDigestSpec = { path: '/api/daily-digest', schema: dailyDigestSchema };
/**
 * What the end-of-day sheet shows and keeps once the server has answered, given the copy kept for this
 * day. A marked answer (it quotes a lower step figure) never replaces a good kept copy of the same day
 * that is under half an hour old, on screen or on disk; with none, it is shown and kept as before.
 * A clock set back gives a negative age, which is not held, and neither is a copy kept before the
 * person's last write (`holdEpoch`): the summary it holds cannot include what they logged since.
 */
export function digestAfterAnswer(
  kept: DailyDigest | null,
  answer: DailyDigest,
  now: number,
  holdEpoch = 0,
): { shown: DailyDigest; keep: DailyDigest | null } {
  const good =
    kept &&
    kept.date === answer.date &&
    !isMarked(kept) &&
    (kept.holdEpoch ?? 0) === holdEpoch &&
    typeof kept.savedAt === 'number' &&
    now - kept.savedAt >= 0 &&
    now - kept.savedAt <= HELD_COPY_MS;
  if (isMarked(answer) && good) return { shown: kept, keep: null };
  return { shown: answer, keep: isMarked(answer) ? answer : { ...answer, savedAt: now, holdEpoch } };
}

/**
 * The end-of-day summary read: the kept draft is shown first (`onKept`), the server is asked, a marked
 * answer is held against a good kept copy of the day, and only what the rule says is kept is saved.
 * Returns what is shown, or null when the server answered another day.
 */
export async function readDayDigest(
  resources: {
    draft(key: string, schema: typeof dailyDigestSchema): Promise<DailyDigest | null>;
    saveDraft(key: string, value: unknown): unknown;
    /** How many writes the person has made (see `WorkoutResources.writeCount`). */
    writeCount(): Promise<number>;
    connection: { post(path: string, body: unknown): Promise<unknown> };
  },
  date: string,
  now: () => number,
  onKept: (kept: DailyDigest) => void,
): Promise<DailyDigest | null> {
  const draftKey = `nutrition-day-digest:${date}`;
  const cached = await resources.draft(draftKey, dailyDigestSchema);
  if (cached) onKept(cached);
  // Counted before the question is asked, so a meal logged while it is out is not folded into this copy.
  const writes = await resources.writeCount();
  const response = dailyDigestSchema.parse(await resources.connection.post(dailyDigestSpec.path, {}));
  if (response.date !== date) return null;
  const { shown, keep } = digestAfterAnswer(cached, response, now(), writes);
  if (keep) await resources.saveDraft(draftKey, keep);
  return shown;
}

/**
 * The vial sheet's heart-response card: the doses logged for one supplement beside the nights around them.
 * The server names a lost read (`degraded`, #4548: the lookup of when the ring source switched), and such
 * an answer never replaces a good copy held for under half an hour (#4580). It lists the person's own dose
 * log, so a write they make (a dose logged invalidates `/api/supplements`) ends the hold: the new dose shows
 * at once, as `daySpec` does.
 */
export const heartResponseSpec = (supplementId: string) => ({
  path: `/api/supplements/${supplementId}/heart-response`,
  ttl: 300_000,
  degraded: isMarked,
  writeEndsHold: true,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    doses: z.array(
      z.object({
        supplementId: z.string(),
        supplementName: z.string(),
        date: z.string(),
        amount: z.number().nullable(),
        unit: z.string().nullable(),
        doseText: z.string().nullable(),
        takenAt: z.string().nullable(),
      }),
    ),
    nights: z.array(
      z.object({
        date: z.string(),
        restingHr: z.number().nullable(),
        hrvMs: z.number().nullable(),
      }),
    ),
  }),
});
