import { createElement } from 'react';

// Stand-ins for what FoodSearchPanel reads, so the real panel mounts under react-dom (#4791).
export const counts = { rows: 0, thumbs: 0, field: 0, status: 0 };
export const live = {
  foods: [] as unknown[],
  logs: [] as unknown[],
  region: 'AU',
  phoneRecent: [] as unknown[],
  holds: true,
  searchCalls: [] as string[],
};
const noRetired: string[] = [];
export const ListRow = ({ title, onPress }: { title: string; onPress?: () => void }) => {
  counts.rows++;
  return createElement('button', { onClick: onPress }, title);
};
export const Thumbnail = () => {
  counts.thumbs++;
  return null;
};
export const AppText = () => null;
export const StatusIndicator = () => {
  counts.status++;
  return null;
};
export const TextField = ({ value, onChangeText }: { value: string; onChangeText: (t: string) => void }) => {
  counts.field++;
  return createElement('input', {
    value,
    onChange: (e: { target: { value: string } }) => onChangeText(e.target.value),
  });
};
export const useNutritionView = () => ({ foods: live.foods, retiredFoodIds: noRetired, logs: live.logs });
export const useNutritionRegion = () => live.region;
export const useNutritionSelector = (select: (s: unknown, store: unknown) => unknown) =>
  select(null, {
    recentFoods: () => live.phoneRecent,
    phoneRecentIsComplete: () => live.holds,
  });
export const useWorkoutResource = () => ({ data: null });
export const useFoodSearch = (query: string) => {
  live.searchCalls.push(query);
  return { saved: null, database: null, busy: false, error: null, retry: () => {} };
};
