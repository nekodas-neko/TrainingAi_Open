// #4996: plain-DOM stand-ins for what the Waiting card and the Trial's invite card draw, over a real
// WorkoutResources so the card's writes are the app's own.
import { createElement as h, useEffect, useSyncExternalStore } from 'react';
import type { ResourceSpec, WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';

type Props = Record<string, any>;
export const control = { resources: null as WorkoutResources | null };

const box = ({ children }: Props) => h('div', null, children);
const none = () => null;
export const Stack = box, Card = box;
export const AppText = ({ children }: Props) => h('p', null, children);
export const Avatar = ({ name, uri }: Props) => h('span', { 'data-avatar': name, 'data-uri': uri ?? '' });
export const AppButton = ({ title, onPress, disabled, accessibilityLabel }: Props) =>
  h('button', { disabled, 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const Sheet = ({ visible, title, children }: Props) => (visible ? h('section', { 'data-sheet': title }, children) : null);
export const ConfirmationCard = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) =>
  h('div', { 'data-confirm': title }, h('p', null, message), h('button', { onClick: () => onConfirm() }, confirmLabel), h('button', { onClick: () => onCancel() }, cancelLabel));
export const Notice = ({ message }: Props) => h('p', { role: 'alert' }, message);
export const Badge = none, ProgressBar = none, Skeleton = none, InlineRetry = none;
export const useTheme = () => ({ theme: { spacing: { xl: 24 }, sizes: { touchTarget: 48 } } });
export const useTrialResource = () => ({ data: null });

export function useWorkoutResource<T>(spec: ResourceSpec<T>) {
  const resources = control.resources!;
  const state = useSyncExternalStore(resources.subscribe, () => resources.state(spec));
  useEffect(() => {
    const unwatch = resources.watch(spec);
    void resources.load(spec);
    return unwatch;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path names the spec, which is rebuilt every render
  }, [resources, spec.path]);
  return { ...state, resources };
}
