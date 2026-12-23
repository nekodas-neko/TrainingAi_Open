// What to eat next's stand-ins: the shared components and held reads of trials-cards-stubs, plus today's food.
export * from './trials-cards-stubs.ts';
import { emptyNutrition } from '../../src/features/nutrition/data/NutritionStore.ts';

export const nutrition = { eatenG: 0, targetG: 150 as number | null, held: true, loading: [] as string[], errors: {} as Record<string, string> };
// What the phone holds for today: one logged food with that protein against the stored target, or nothing yet.
const state = () => ({
  ...emptyNutrition,
  ready: true,
  data: {
    ...emptyNutrition.data,
    targets: nutrition.targetG === null ? {} : { proteinG: nutrition.targetG },
    days: nutrition.held ? { '2026-12-17': [{ id: 'a', date: '2026-12-17', mealTypeId: 'm', proteinG: nutrition.eatenG, calories: 100, carbsG: 0, fatG: 0, foodItem: { id: 'f' } }] } : {},
  },
  loaded: nutrition.held ? ['logs:2026-12-17'] : [],
  loading: nutrition.loading,
  errors: nutrition.errors,
});
export const useNutritionSelector = <T,>(pick: (s: ReturnType<typeof state>) => T) => pick(state());
export const useNutritionStore = () => null;
export const ReadFailedCard = () => null;
