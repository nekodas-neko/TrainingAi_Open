import { createElement, Fragment } from 'react';

// Stand-ins for what the My Foods list reads, so the real list mounts under react-dom (#4791).
export const counts = { rows: 0 };
export const live = { meals: [] as unknown[] };
const wrap = ({ children }: { children?: unknown }) => createElement(Fragment, null, children as never);
export const useTheme = () => ({
  theme: { colors: { border: '#000' }, spacing: { lg: 8, sm: 4, md: 6 } },
});
export const ListRow = ({ title, onPress }: { title: string; onPress?: () => void }) => {
  counts.rows++;
  return createElement('button', { onClick: onPress }, title);
};
export const AppText = wrap, Badge = () => null, Card = wrap, Stack = wrap, Thumbnail = () => null;
export const TextField = ({ value, onChangeText }: { value: string; onChangeText: (t: string) => void }) =>
  createElement('input', { value, onChange: (e: { target: { value: string } }) => onChangeText(e.target.value) });
const mealTypes: unknown[] = [];
export const useNutritionView = () => ({ meals: live.meals, mealTypes });
