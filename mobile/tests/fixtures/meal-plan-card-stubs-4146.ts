// Stand-ins for what ActiveMealPlan imports (#4146), so the card that shares "My foods" runs for real.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const state = { plans: null as null | Record<string, unknown>, loading: false };
export const AppButton = ({ title, onPress }: P) => h('button', { onClick: onPress as () => void }, title as string);
export const AppText = ({ children }: P) => h('span', null, children);
export const Card = ({ children }: P) => h('section', null, children);
export const Stack = ({ children }: P) => h('div', null, children);
export const Badge = () => null, Disclosure = () => null, Icon = () => null, StatusIndicator = () => null;
export const Skeleton = () => h('progress');
export const ExpanderRow = ({ title, onPress }: P) => h('button', { onClick: onPress as () => void }, title as string);
export const ListRow = ({ title, subtitle, onPress }: P) =>
  h('button', { onClick: onPress as () => void }, `${title as string}${subtitle ? ` · ${subtitle as string}` : ''}`);
export const Pressable = ({ accessibilityLabel, onPress }: P) =>
  h('button', { onClick: onPress as () => void }, accessibilityLabel as string);
export const useTheme = () => {
  const open: Record<string, unknown> = new Proxy(() => 0, {
    get: (_t, key) =>
      key === Symbol.toPrimitive ? () => 8 : key === 'then' || typeof key === 'symbol' ? undefined : open,
  }) as never;
  return { theme: open };
};
export const useNutrition = () => ({
  date: '2026-10-11', today: '2026-10-11', timezone: 'UTC', store: null,
  view: { logs: [], meals: [], mealTypes: [], answers: [], mealStatuses: {}, planLinks: {} },
});
export const useWorkoutResources = () => null;
export const useWorkoutResource = (spec: { path?: string } | undefined) => ({
  data: spec?.path === planSpec.path ? state.plans : null,
  loading: spec?.path === planSpec.path && state.loading,
  refresh() {},
  error: null,
});
export const planSpec = { path: '/api/nutrition/meal-plans' };
export const totals = () => ({ calories: 0, proteinG: 0, carbsG: 0, fatG: 0 });
export const resourceWaiting = (resource: { loading: boolean }) => resource.loading;
export const usePlanEstimates = () => {};
export const energySpec = () => ({});
export const nextSessionSpec = {};
export const knownTrainingDay = () => undefined;
export const logPlanMeal = async () => {};
export const EstimatedMeals = () => h('aside', null, 'estimated meals');
export const MacroLine = () => null, IngredientName = () => null;
export const randomUUID = () => 'id';
export const ingredientItems = () => [], recipeDuplicate = () => null;
export const saveErrorMessage = () => '';
