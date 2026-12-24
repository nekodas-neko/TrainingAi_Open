// #4612: plain-DOM stand-ins for what a friend's shared meals screen draws and reads.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any>;
const box = ({ children }: Props) => h('div', null, children);
export const Card = box;
export const Stack = box;
export const StableContent = box;
export const PageLayout = box;
export const AppText = ({ children }: Props) => h('p', null, children as ReactNode);
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: () => onPress?.() }, title);
export const SegmentedControl = ({ options, onChange }: Props) => h('div', null, options.map((o: Props) => h('button', { key: o.value, onClick: () => onChange(o.value) }, o.label)));
export const StateCard = ({ title }: Props) => h('p', null, title);
export const StatusIndicator = () => null;
export const FriendMealRow = ({ entry, detail }: Props) => h('p', { 'data-row': true }, detail ? `${entry.meal.name} | ${detail}` : entry.meal.name);
export const useTheme = () => ({ theme: { typography: { caption: { lineHeight: 16 } } } });
export const useNutrition = () => ({ store: null, today: '2026-12-10', loaded: [], view: { meals: [] } });
export const library = { meals: [] as unknown[] };
export const useFriendMeals = () => ({ meals: library.meals, error: null, loading: false, unavailable: false, refresh: () => {} });
export const friends = { friendships: [] as unknown[] };
export const useWorkoutResource = () => ({ data: friends, loading: false, error: null, refresh: () => {} });
export const feedback = () => {};
export const randomUUID = () => 'id';
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
