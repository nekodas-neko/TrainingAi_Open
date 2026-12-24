// #4943: plain-DOM stand-ins for Manage Friends' "Your code". The write and the profile read are real.
import { createElement as h, useEffect, useSyncExternalStore } from 'react';
import type { ResourceSpec, WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';

type Props = Record<string, any>;
export const control = { resources: null as WorkoutResources | null };
export const AppText = ({ children }: Props) => h('p', null, children);
export const AppButton = ({ title, onPress, disabled }: Props) => h('button', { disabled, onClick: () => onPress?.() }, title);
export const Sheet = ({ visible, children }: Props) => (visible ? h('section', null, children) : null);
export const ConfirmationCard = ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) =>
  h('div', { 'data-confirm': title }, h('p', null, message), h('button', { 'data-yes': '', onClick: () => onConfirm() }, confirmLabel), h('button', { onClick: () => onCancel() }, cancelLabel));
export const Notice = ({ message }: Props) => h('p', { role: 'alert' }, message);
export const FriendCode = ({ code }: Props) => h('p', { id: 'code' }, code ?? '—');
export function useWorkoutResource<T>(spec: ResourceSpec<T>) {
  const resources = control.resources!;
  const state = useSyncExternalStore(resources.subscribe, () => resources.state(spec));
  useEffect(() => {
    void resources.load(spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the path names the spec
  }, [resources, spec.path]);
  return { ...state, resources };
}
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
