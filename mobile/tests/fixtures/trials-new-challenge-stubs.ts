// #4612: the Challenges screen with the real New challenge sheet and the real writes, over an account whose send a test
// holds or refuses.
import { createElement as h, type ReactNode } from 'react';
export * from './trials-friends-catch-up-stubs.ts';

export const account = { sends: [] as unknown[][], release: null as null | ((ok: boolean) => void) };
const resources = {
  write: (...args: unknown[]) =>
    new Promise<void>((resolve, reject) => {
      account.sends.push(args);
      account.release = (ok) => (ok ? resolve() : reject(new Error('offline')));
    }),
  load: async () => undefined,
  invalidate: () => {},
};
export const useWorkoutResources = () => resources;

export const Disclosure = ({ title }: { title: string }) => h('button', null, title);
export const Sheet = ({ visible, children, onClose }: { visible: boolean; children?: ReactNode; onClose: () => void }) =>
  visible ? h('div', { role: 'dialog' }, h('button', { onClick: () => onClose() }, 'Close sheet'), children) : null;
export const AppButton = ({ title, onPress, disabled, busy }: { title: string; onPress?: () => void; disabled?: boolean; busy?: boolean }) =>
  h('button', { disabled: disabled || busy, onClick: () => onPress?.() }, title);
export const ListRow = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) =>
  h('button', { disabled, onClick: () => onPress?.() }, title);
export const Icon = () => null;
export const NumericStepper = () => null;
export const TargetFigures = () => null;
export const CrewTotalsSection = () => null;
export const Badge = ({ label }: { label: string }) => h('span', null, label);
export const ConfirmationCard = () => null;
export const ProgressBar = () => null;
export { SegmentedControl, ChipPicker } from './trials-group-d-stubs.ts';
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
