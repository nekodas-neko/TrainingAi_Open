// Stand-ins for the Nutrition screen's parts (#4146): each part is a marked element, so a test can
// read the order they stand in and tap what they draw.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const state = { waterMl: null as number | null, plan: 'none' as 'none' | 'active' | 'loading' };
const mark = (name: string) => () => h('div', { 'data-mark': name });
export const NutritionEnergyCard = mark('energy');
export const FoodLoggingComplete = mark('logging complete');
export const WeeklyNutrition = mark('week');
export const SupplementsSection = mark('supplements');
export const NutritionStatus = () => null;
export const MealSectionHeader = ({ name }: P) => h('div', { 'data-mark': `meal ${name as string}` });
export const ActiveMealPlan = ({ foodsRow, children }: P) =>
  h('div', null, children, h('div', { 'data-mark': 'plan' }, foodsRow as ReactNode));
export const AppButton = ({ title, onPress, disabled }: P) =>
  h('button', { 'data-mark': title, onClick: onPress as () => void, disabled: !!disabled }, title as string);
export const ListRow = ({ title, onPress }: P) =>
  h('button', { 'data-mark': title, onClick: onPress as () => void }, title as string);
export const Card = ({ children, onPress, accessibilityLabel }: P) =>
  h('div', { onClick: onPress as () => void, 'aria-label': accessibilityLabel }, children);
export const TouchSurface = ({ children, onPress, accessibilityLabel }: P) =>
  h('button', { 'data-mark': 'water', 'aria-label': accessibilityLabel, onClick: onPress as () => void }, children);
export const AppText = ({ children }: P) => h('span', null, children);
const wrap = ({ children }: P) => h('div', null, children);
export const Stack = wrap, TabPanel = wrap, ReadyContent = wrap, Grid = wrap, SwipeDelete = wrap, Disclosure = wrap;
export const PageLayout = wrap;
const none = () => null;
export const ActionMenu = none, ActionTile = none, Icon = none, IconButton = none, Notice = none,
  NumericStepper = none, Picker = none, Skeleton = none, Thumbnail = none, Sheet = none,
  MetricLogSheet = () => h('div', { role: 'dialog' }, 'water sheet'),
  MealPlansSheet = none, EndOfDaySheet = none, NutritionSettings = none, NutritionTargets = none,
  NutritionRecordsCard = none, RecipesSheet = none, MacroLine = none, MealMacroLine = none;
export const FoodLogger = ({ library }: P) => h('div', { role: 'dialog' }, library ? 'my foods sheet' : 'food logger');
export const useTheme = () => {
  const open: Record<string, unknown> = new Proxy(() => 0, {
    get: (_t, key) =>
      key === Symbol.toPrimitive ? () => 8 : key === 'then' || typeof key === 'symbol' ? undefined : open,
  }) as never;
  return { theme: open };
};
export const useHealthClock = () => ({ store: null });
export const useHealthSelector = () => state.waterMl;
export const useWorkoutResource = () => ({ data: null, loading: false, resources: null });
export const useReducedMotion = () => true;
export const useUndo = () => ({ perform: async () => {} });
export const feedback = () => {};
export const layoutMotion = () => undefined;
export const randomUUID = () => 'id';
