// Stand-ins for what the four ingredient lists import (#3999), so their own edit handlers run for
// real. Steppers and names record what they were handed.
import { createElement as h, useState, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
export const steppers = new Map<string, P>();
export const names = new Map<string, boolean | undefined>();
export const world = {
  /** Laid over the form a sheet opens with. */
  preset: {} as Record<string, unknown>,
  draft: null as any,
  plans: null as unknown,
};

const box = ({ children }: P) => h('div', null, children);
export const [Card, Stack, Grid, Disclosure] = [box, box, box, box];
// The sections hand their report to what they hold (#5343).
export const AmountDisclosure = ({ children }: P) => box({ children: (children as unknown as (report: () => void) => ReactNode)(() => {}) });
export const AppText = ({ children }: P) => h('span', null, children);
export const Sheet = ({ children, visible }: P) => (visible === false ? null : h('div', null, children));
export const AppButton = ({ title, onPress }: P) => h('button', { onClick: onPress }, title);
export const ExpanderRow = AppButton;
export const ListRow = ({ title, onPress }: P) => h('button', { onClick: onPress }, title);
const stepper = (props: P) => (steppers.set(props.label, props), null);
export const [NumericStepper, DecimalStepper, QuantityStepper] = [stepper, stepper, stepper];
export const IngredientName = ({ text, estimated }: P) => (names.set(text, estimated), null);
export const SavedMealList = ({ onOpen }: P) =>
  h('button', { onClick: () => onOpen(world.plans) }, 'open saved meal');

const none = () => null;
export const [Badge, ProgressBar, SegmentedControl, Picker, TextField, StatusIndicator] = [none, none, none, none, none, none];
export const [SheetFooter, ConfirmationCard, MultiChoice, SwitchRow, TimeField, IconButton, Icon] = [none, none, none, none, none, none, none];
export const [Skeleton, Pressable, MacroLine, MacroComparison, FoodSearchPanel, OpenSettingsButton] = [none, none, none, none, none, none];
export const [DescribeFood, RefineEstimate, ReviewFields, IngredientPicker, MealLabelSheet, PlanStructure, EstimatedMeals] = [none, none, none, none, none, none, none];

const theme: any = new Proxy(() => 0, {
  get: (_t, key) =>
    key === Symbol.toPrimitive ? () => 8 : key === 'then' || typeof key === 'symbol' ? undefined : theme,
});
export const useTheme = () => ({ theme });

export function useWorkoutDraft(key: string, _schema: unknown, initial: any) {
  const [held, set] = useState({ key, value: { ...initial, ...world.preset } });
  const value = held.key === key ? held.value : { ...initial, ...world.preset };
  if (held.key !== key) set({ key, value });
  world.draft = value;
  return { value, ready: true, error: null, setValue: (next: any) => set({ key, value: next }) };
}
const view = { logs: [], meals: [], mealTypes: [], answers: [], mealStatuses: {}, planLinks: {}, foods: [], retiredFoodIds: [] };
export const useNutrition = () => ({
  date: '2026-10-11', today: '2026-10-11', timezone: 'UTC', store: null, view, errors: {}, loaded: [],
});
export const useWorkoutResources = () => null;
export const useWorkoutResource = (spec: { path?: string } | undefined) => ({
  data: spec?.path === planSpec.path ? world.plans : null,
  loading: false,
  refresh() {},
  error: null,
});
export const planSpec = { path: '/api/nutrition/meal-plans' };
export const energySpec = () => ({});
export const nextSessionSpec = {};
export const knownTrainingDay = () => undefined;
export const usePlanEstimates = () => {};
export const resourceWaiting = () => false;
export const randomUUID = () => '00000000-0000-4000-8000-000000000001';
export const feedback = () => {};
export const [logPlanMeal, savePlanMeal] = [async () => {}, async () => {}];
export const reportError = () => {};
export const failureNotice = () => '';
export const aiFailureText = () => '';
export const saveErrorMessage = () => '';
export const [pickNutritionImage, pickNutritionThumbnail] = [async () => null, async () => null];
export class PhotoPreparationError extends Error {}
export class CameraDeniedError extends Error {}
export const PHOTO_FAILED = '';
export const newTyped = () => ({ flushers: new Set<() => void>() });
export const draftAccount = () => 'account';
export const [claimDraft, saveCapturedPhoto] = [async () => {}, async () => {}];
export const resolveBarcode = async () => null;
export const settleBarcodeLookup = async () => null;
export const macroKeys: string[] = [];
export const foodFields = () => ({});
export const ActiveMealPlan = none;
