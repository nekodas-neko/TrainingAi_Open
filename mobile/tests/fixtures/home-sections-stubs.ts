import { createElement, type ReactNode } from 'react';

// Stand-ins for what the Home provider and the training summary import (#4365). The counters say
// which component rendered: Grid is drawn only by the summary, Pressable only by the week strip.
export const counts = { summary: 0, strip: 0 };
const plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
export const AppText = plain;
export const Card = plain;
export const ProgressBar = () => null;
export const Stack = plain;
export const TouchSurface = plain;
export const Grid = ({ children }: { children?: ReactNode }) => {
  counts.summary++;
  return createElement('div', null, children);
};
export const Pressable = ({ children }: { children?: ReactNode }) => {
  counts.strip++;
  return createElement('div', null, children);
};
const deep: any = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => '0' : deep),
});
export const useTheme = () => ({ theme: deep });
export const sessionFills: string[] = [];
export const useWorkoutContext = () => ({ catalog: null, invalidate: () => {} });
export const useWorkoutResources = () => null;
export const useHealthClock = () => ({ today: '2026-03-10', timezone: 'Australia/Brisbane' });
export const useLocalStorage = () => ({ account: () => ({}) });
export const useAccountContext = () => ({ dataReader: null });
export const randomUUID = () => 'id';
export const onResume = () => ({ remove: () => {} });
export const deviceTimezone = () => 'Australia/Brisbane';
