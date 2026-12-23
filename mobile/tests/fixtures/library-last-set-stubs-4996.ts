// #4996: stand-ins for the parts of the Exercise library that are not the last-set line. The line's own
// hook and `WorkoutResources` are the real ones.
import { createElement as h, useEffect, useSyncExternalStore } from 'react';
import type { ResourceSpec, WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';

type Props = Record<string, any>;
export const control = {
  resources: null as WorkoutResources | null,
  journal: [] as unknown[],
  program: [] as unknown[],
  units: {} as Record<string, 'kg' | 'lb'>,
  queued: [] as unknown[],
  catalogSavedAt: 0,
};
const box = ({ children }: Props) => h('div', null, children);
export const Stack = box, Card = box, WorkoutLayout = box, AppText = box;
const none = () => null;
export const ResourceStatus = none, ExerciseHeading = none, ExerciseHistory = none, MuscleMap = none, Sheet = none, IconButton = none, Picker = none, TextField = none;
export const ListRow = ({ title, subtitle, highlight, onPress }: Props) =>
  h('div', { 'data-row': title, onClick: onPress }, highlight ?? subtitle.split('\n').at(-1));
export const useTheme = () => ({ theme: { sizes: { timerRing: 10 }, spacing: { lg: 16, md: 12 } } });
const data = { workouts: null as unknown };
export const useWorkoutContext = () => ({ timezone: 'Australia/Brisbane', catalog: { savedAt: control.catalogSavedAt, program: { sessions: [{ exercises: control.program }] } } });
export const useHistoryQueue = () => ({ operations: control.queued });
export const useWorkoutJournal = () => ({ data: ((data.workouts = control.journal), data) as { workouts: any[] } });
export const useWeightUnitsByName = () => (name: string) => control.units[name] ?? 'kg';
export function useWorkoutResource<T>(spec: ResourceSpec<T>) {
  const resources = control.resources!;
  const state = useSyncExternalStore(resources.subscribe, () => resources.state(spec));
  useEffect(() => {
    void resources.load(spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path names the spec
  }, [resources, spec.path]);
  return { ...state, resources, refresh() {} };
}
