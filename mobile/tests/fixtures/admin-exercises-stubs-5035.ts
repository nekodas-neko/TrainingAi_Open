// #5035: stand-ins for the parts of the admin exercise list that are not its save. The write goes to
// `control.resources`, a real `WorkoutResources`.
import { createElement as h, type ReactNode } from 'react';
import type { WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';

type Props = Record<string, any> & { children?: ReactNode };
export const control = { resources: null as WorkoutResources | null };
export const useWorkoutResources = () => control.resources;
export const useWorkoutResource = () => ({ data: null, refresh() {} });
const scale = new Proxy({}, { get: () => 8 });
export const useTheme = () => ({ theme: { spacing: scale, radii: scale, sizes: scale, colors: scale } });
const box = ({ children }: Props) => h('div', null, children);
export const View = box, Card = box, Stack = box, AppText = box, Pressable = box;
const button = ({ title, label, disabled, onPress }: Props) =>
  h('button', { 'data-name': title ?? label, disabled, onClick: onPress });
export const AppButton = button, IconButton = button;
export const Notice = ({ message }: Props) => h('p', null, message);
export const TextField = ({ label, onChangeText }: Props) =>
  h('button', { 'data-name': label, onClick: () => onChangeText('Test move new') });
const none = () => null;
export const Badge = none, ConfirmSheet = none, GifReviewSheet = none;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
