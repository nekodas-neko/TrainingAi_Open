// What to eat next's stand-ins: the shared components and held reads of trials-cards-stubs, plus today's food.
export * from './trials-cards-stubs.ts';
import { createElement as h } from 'react';
import { emptyNutrition } from '../../src/features/nutrition/data/NutritionStore.ts';

export const nutrition = { eatenG: 0, targetG: 150 as number | null, held: true, loading: [] as string[], errors: {} as Record<string, string>, unopened: false, retried: 0 };
// What the phone holds for today: one logged food with that protein against the stored target, or nothing yet.
const state = () => ({
  ...emptyNutrition,
  ready: !nutrition.unopened,
  error: nutrition.unopened ? 'Could not open saved nutrition records.' : null,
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
export const useNutritionStore = () => store;
const store = { refreshAll: (_day: string, manual?: boolean) => void (manual && (nutrition.retried += 1)) };
export const InlineRetry = ({ message, onRetry }: { message: string; onRetry: () => void }) =>
  h('div', null, h('p', null, message), h('button', { onClick: () => onRetry() }, 'Retry'));
export const ReadFailedCard = () => null;
