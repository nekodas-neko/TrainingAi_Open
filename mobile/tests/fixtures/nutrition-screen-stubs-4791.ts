import { createElement, Fragment } from 'react';

// Stand-ins for everything the Nutrition screen and its five day cards import except the
// nutrition provider, store and the cards themselves (#4791). A card's render is counted where it
// calls useTheme, named by its function in the stack.
export const renders: Record<string, number> = {};
export const useTheme = () => {
  const frame = new Error().stack?.match(/at (NutritionScreen|NutritionEnergyCard|FoodLoggingComplete|WeeklyNutrition|SupplementsSection)(?:Impl)?/);
  const name = frame?.[1];
  if (name) renders[name] = (renders[name] ?? 0) + 1;
  const open: Record<string, unknown> = new Proxy(() => 0, {
    get: (_t, key) =>
      key === Symbol.toPrimitive ? () => 8 : key === 'then' || typeof key === 'symbol' ? undefined : open,
  }) as never;
  return { theme: open };
};
const wrap = ({ children }: { children?: unknown }) => createElement(Fragment, null, children as never);
const none = () => null;
export const ActionMenu = none, ActionTile = none, AppButton = none, AppText = none, Card = wrap,
  ConfirmationCard = none, DateField = none, Disclosure = wrap, EndOfDaySheet = none, FoodLogger = none,
  GradientProgressBar = none, Grid = wrap, Icon = none, IconButton = none, Legend = none, ListRow = none,
  MacroLine = none, MealMacroLine = none, MealPlansSheet = none, MealSectionHeader = none, MetricLogSheet = none,
  MetricTile = none, Notice = none, NumericStepper = none, NutritionRecordsCard = none,
  NutritionReminders = none, NutritionSettings = none, NutritionStatus = none,
  NutritionTargets = none, PageLayout = wrap, Picker = none, Pressable = wrap, ProgressBar = none,
  ReadyContent = wrap, RecipesSheet = none, SegmentRing = none, SegmentedControl = none, Sheet = none,
  Skeleton = none, SortableStack = none, StableContent = wrap, Stack = wrap, StackedBarChart = none,
  StatusIndicator = none, SwipeDelete = wrap, SwitchRow = none, TabPanel = wrap, TextField = none,
  Thumbnail = none, TimeField = none, VialSheet = none, WaterButton = none;
export const bandColor = () => '#000';
export const failureNotice = () => {};
export const feedback = { tap: () => {}, success: () => {}, warning: () => {} };
export const layoutMotion = () => undefined;
export const randomUUID = () => 'id';
export const scaleAlpha = (c: string) => c;
export const useHealthData = () => ({ store: null });
export const useHealthClock = () => ({ store: null, today: '', timezone: '' });
export const useHealthSelector = () => null;
export const useReducedMotion = () => true;
export const useUndo = () => ({ perform: async () => {} });
export const useWorkoutDraft = (_k: string, _s: unknown, initial: unknown) => ({ value: initial, setValue: () => {} });
export const useWorkoutResource = () => ({ data: null, loading: false, resources: null });
export const useWorkoutResources = () => null;
export const useLocalStorage = () => ({ account: () => ({}) });
export const useAccountContext = () => ({ dataReader: null });
export const useHomeState = () => ({ preferences: {}, store: null });
export const onResume = () => ({ remove: () => {} });
export const onReconnect = () => ({ remove: () => {} });
export const ActiveMealPlan = none;
