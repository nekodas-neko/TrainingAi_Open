// #4874 round 1: the screens that carry the save-failed note, rendered under react-dom. The stored-value hooks and
// the note are real; the reads, the gate and the UI kit are stand-ins the test steers through `ctl`.
import { createElement as h } from 'react';

export * from './trials-screen-stubs.ts';
type Props = Record<string, any>;
export const ctl = {
  gate: 'on' as 'on' | 'off',
  // What each read answers, by its path (a spec's `path`); an absent path is a read still loading.
  data: {} as Record<string, unknown>,
  // Protein's reads: the meal list and the seven days, or a failed read.
  protein: null as null | { mealTypes: unknown[]; days: { logs: unknown[] | null }[] },
};
export const useTrialGate = () => ctl.gate;
export const useTrialResource = (spec: { path: string }) => {
  const data = ctl.data[spec.path] ?? null;
  return { data, loading: !data, error: null, refreshing: false, saved: false, refresh: () => {} };
};
export const useWeightUnitsByName = () => () => 'kg' as const;
export const ProgressBar = () => null;
export const LineChart = () => null;
export const BarChart = () => null;
export const TextField = () => null;
export const useProteinReads = (dates: readonly string[]) => ({
  mealTypes: ctl.protein?.mealTypes ?? null,
  days: ctl.protein?.days ?? dates.map(() => ({ logs: null })),
  readingDays: [] as string[],
  readingMeals: false,
  refresh: () => {},
  loading: false,
});
export const SpokenRow = () => null;
export const InlineRetry = ({ message }: Props) => h('p', null, message);
export const Grid = ({ children }: Props) => h('div', null, children);
export const MetricTile = () => null;
export const Disclosure = () => null;
export const FigureRow = () => null;
