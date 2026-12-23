// Stand-ins for what the Year in review screen imports beyond its own data (#4345).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export { SignInCard } from './sign-in-card-stub-4363.ts';
export const state: {
  data: unknown;
  connected: boolean;
  error: string | null;
  chart: Record<string, unknown> | null;
  units: Record<string, 'kg' | 'lb'>;
} = {
  data: null,
  connected: true,
  error: null,
  chart: null,
  units: {},
};
export const Stack = box;
export const Card = box;
export const Grid = box;
export const PageLayout = box;
export const TabPanel = box;
export const Skeleton = () => h('div', { 'data-skeleton': true });
export const StateCard = ({ title, message, action }: Props) =>
  h('div', { 'data-state': title as string }, `${title} ${message} ${action}`);
export const StatusIndicator = () => null;
export const AppText = ({ children }: Props) => h('span', null, children);
export const MetricTile = ({ label, value, unit }: Props) =>
  h('div', { 'data-tile': label as string, 'data-unit': (unit as string) ?? '' }, `${label} ${value}${unit ? ` ${unit}` : ''}`);
export const BarChart = (props: Record<string, unknown>) => {
  state.chart = props;
  return null;
};
const theme = new Proxy({}, { get: () => new Proxy({}, { get: () => 8 }) });
export const useTheme = () => ({ theme });
export const useWorkoutContext = () => ({ timezone: 'Australia/Brisbane' });
export const useWorkoutResource = () => ({
  data: state.data,
  connected: state.connected,
  error: state.error,
  loading: false,
  refreshing: false,
  refresh: () => {},
});
export const useWeightUnitsByName = () => (name: string) => state.units[name] ?? 'kg';
