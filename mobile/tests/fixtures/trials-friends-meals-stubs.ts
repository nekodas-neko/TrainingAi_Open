// #4852: plain-DOM stand-ins for the UI kit, the theme and the friend meal reader the Friends' meals by protein screen
// uses, over the group-D stubs. A friend's library is driven by `meals.libraries`, one answer per friendship, and the
// stub records which libraries were asked for, in order, and which were forgotten.
import { createElement as h } from 'react';
export * from './trials-group-d-stubs.ts';
type Props = Record<string, any>;
type Library = { meals: unknown[] | null; unavailable: boolean; loading: boolean; error: string | null };
export const meals = {
  libraries: {} as Record<string, Partial<Library>>,
  asked: [] as string[],
  refreshed: [] as string[],
  forgotten: [] as string[],
  opened: [] as string[],
  linksOffered: true,
};
export const resetMeals = () => {
  meals.libraries = {};
  meals.asked = [];
  meals.refreshed = [];
  meals.forgotten = [];
  meals.opened = [];
  meals.linksOffered = true;
};

export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole }, children);
export const Stack = ({ children }: Props) => h('div', null, children);
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, 'Retry'));
export const ListRow = ({ title, subtitle, accessibilityLabel, onPress }: Props) =>
  h(onPress ? 'button' : 'div', { 'data-row': 'true', 'aria-label': accessibilityLabel ?? title, onClick: () => onPress?.() }, h('span', null, title), h('span', null, subtitle));
export const useTheme = () => ({ theme: { spacing: { lg: 16 }, sizes: { weekVolumeChart: 100 }, colors: { border: '#000' } } });
export const useTrialLinks = () =>
  meals.linksOffered ? { friends: () => {}, reactions: () => {}, challenges: () => {}, friendMeals: (id: string) => void meals.opened.push(id) } : null;
export const useFriendMeals = (friendshipId: string | null) => {
  if (friendshipId && !meals.asked.includes(friendshipId)) meals.asked.push(friendshipId);
  const lib = (friendshipId ? meals.libraries[friendshipId] : undefined) ?? {};
  return {
    meals: lib.meals ?? null,
    unavailable: lib.unavailable ?? false,
    loading: lib.loading ?? false,
    error: lib.error ?? null,
    refresh: () => void (friendshipId && meals.refreshed.push(friendshipId)),
  };
};
export const friendMealLibraries = () => ({ forget: (id: string) => void meals.forgotten.push(id) });
const resources = {};
export const useWorkoutResources = () => resources;
