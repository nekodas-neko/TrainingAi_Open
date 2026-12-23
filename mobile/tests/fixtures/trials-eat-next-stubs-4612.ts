// What to eat next's stand-ins: the shared components and held reads of trials-cards-stubs, plus today's food.
export * from './trials-cards-stubs.ts';
import { emptyNutrition } from '../../src/features/nutrition/data/NutritionStore.ts';

export const nutrition = { eatenG: 0 };
// What the phone holds for today: one logged food with that protein, against a stored target of 150 g.
const state = () => ({
  ...emptyNutrition,
  ready: true,
  data: {
    ...emptyNutrition.data,
    targets: { proteinG: 150 },
    days: { '2026-12-17': [{ id: 'a', date: '2026-12-17', mealTypeId: 'm', proteinG: nutrition.eatenG, calories: 100, carbsG: 0, fatG: 0, foodItem: { id: 'f' } }] },
  },
  loaded: ['logs:2026-12-17'],
});
export const useNutritionSelector = <T,>(pick: (s: ReturnType<typeof state>) => T) => pick(state());
export const useNutritionStore = () => null;
export const ReadFailedCard = () => null;
