import { createElement as h, Fragment, useState } from 'react';

// Stand-ins for what Log Food draws and reads, so the real sheet, review boxes and figures mount
// under react-dom and a real nutrition store takes the log (#5331).
type Props = Record<string, any>;

export const world: {
  store: any;
  date: string;
  scan: unknown;
  posts: number;
  closed: number;
  budgetKcal: number;
} = { store: null, date: '', scan: null, posts: 0, closed: 0, budgetKcal: 3000 };

const box = ({ children }: Props) => h('div', null, children);
export const Card = box;
export const Stack = box;
export const Grid = box;
export const SheetFooter = ({ children }: Props) => h('div', null, children);
export const Disclosure = ({ children }: Props) => h(Fragment, null, children);
export { AmountDisclosure } from '../../src/shared/ui/AmountDisclosure.tsx';
export const AppText = ({ children }: Props) => h('p', null, children);
export const Badge = ({ label }: Props) => h('p', null, label);
export const Icon = () => null;
export const ListRow = () => null;
export const Picker = () => null;
export const ProgressBar = () => null;
export const SegmentedControl = ({ options = [], onChange }: Props) =>
  h('div', null, options.map((o: Props) => h('button', { key: o.value, onClick: () => onChange(o.value) }, o.label)));
export const StatusIndicator = ({ error }: Props) => (error ? h('p', { role: 'status' }, error) : null);
export const TargetBars = () => null;
export const IngredientName = () => null;
export const SavedMealList = () => null;
export const FoodSearchPanel = () => null;
export const OpenSettingsButton = () => null;
export const Sheet = ({ visible, children, footer }: Props) => (visible ? h('div', null, children, footer) : null);
export const AppButton = ({ title, disabled, onPress }: Props) => h('button', { disabled, onClick: onPress }, title);
const input = ({ label, value, onChangeText }: Props) =>
  h('input', {
    'aria-label': label,
    value,
    onChange: (e: { target: { value: string } }) => onChangeText(e.target.value),
  });
export const TextField = input;
export const NumericStepper = ({ label, value, onChange, onBlur, error }: Props) =>
  h('div', null,
    h('input', {
      'aria-label': label,
      value,
      onBlur,
      onChange: (e: { target: { value: string } }) => onChange(e.target.value),
    }),
    error ? h('p', { 'data-error': label }, error) : null);
export { DecimalStepper } from '../../src/shared/ui/DecimalStepper.tsx';

export const useTheme = () => ({
  theme: { status: {}, colors: {}, macros: {}, spacing: {}, radii: {} },
});
export const useNutrition = () => ({
  store: world.store,
  view: world.store.view(world.date),
  today: world.date,
  region: 'AU',
});
export const useNutritionBusy = () => false;
const resources = {
  connection: {
    origin: 'https://example.com',
    userId: 'one',
    post: async () => {
      world.posts++;
      return world.scan;
    },
  },
  draft: async () => null,
  saveDraft: async () => {},
  clearDraft: async () => {},
};
export const useWorkoutResources = () => resources;
export const useWorkoutResource = () => ({
  data: { balance: { budgetKcal: world.budgetKcal, estimatedMeals: [] } },
});
export function useWorkoutDraft<T>(_key: string, _schema: unknown, initial: T) {
  const [value, setValue] = useState(initial);
  return { value, setValue, ready: true, error: null };
}
export const energySpec = () => ({});

export const feedback = () => {};
export const pickNutritionImage = async () => null;
export class PhotoPreparationError extends Error {}
export class CameraDeniedError extends Error {}
export const PHOTO_FAILED = 'photo failed';
let uuids = 0;
export const randomUUID = () => `50000000-0000-4000-8000-${String(++uuids).padStart(12, '0')}`;
export const reportError = () => {};
export const failureNotice = (text: string) => text;
export const AppState = { addEventListener: () => ({ remove: () => {} }) };
export { Platform, View } from 'react-native';
