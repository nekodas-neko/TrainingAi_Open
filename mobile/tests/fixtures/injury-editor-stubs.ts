// What the real InjuryEditor and its field components import, for the save-refusal test (#4961):
// plain elements around the real TextField, Picker and DateField, and providers that record saves.
import { createElement as h, useState, type ReactNode } from 'react';

export { TextField } from '../../src/shared/ui/TextField.tsx';
export { Picker } from '../../src/shared/ui/Picker.tsx';
export { DateField } from '../../src/shared/ui/DateField.tsx';

type Props = Record<string, unknown> & { children?: ReactNode };
export const AppButton = ({ title, onPress }: Props) =>
  h('button', { onClick: onPress as () => void }, title as string);
export const AppText = ({ children, accessibilityLiveRegion }: Props) =>
  h('span', { 'aria-live': accessibilityLiveRegion as 'polite' | undefined }, children);
export const Stack = ({ children }: Props) => h('div', { 'data-ui': 'Stack' }, children);
export const StableContent = Stack;
export const StatusIndicator = ({ error }: Props) => h('i', { 'data-ui': 'status' }, (error as string) ?? '');
export const Notice = ({ message }: Props) => h('p', { 'data-ui': 'notice' }, message as string);
export const Sheet = ({ visible, children }: Props) => (visible ? h('aside', null, children) : null);
export const ListRow = ({ title, onPress }: Props) =>
  h('button', { onClick: onPress as () => void }, title as string);
export const MonthCalendar = () => null;

export const sim: { saved: unknown[]; draft: Record<string, unknown> } = { saved: [], draft: {} };
export const useWorkoutResources = () => ({
  changes: { saveInjury: async (body: unknown) => void sim.saved.push(body) },
  clearDraft: async () => {},
});
export const useWorkoutContext = () => ({ timezone: 'Australia/Brisbane' });
export const injurySpec = {};
export function useWorkoutDraft<T>(_key: string, _schema: unknown, initial: T) {
  const [value, setValue] = useState<T>({ ...initial, ...sim.draft });
  return { value, setValue, ready: true, error: null };
}
export function useWorkoutAction() {
  const [error, setError] = useState<string | null>(null);
  return {
    busy: false,
    error,
    run: async (work: () => Promise<unknown>) => {
      setError(null);
      try {
        await work();
      } catch (cause) {
        setError((cause as Error).message);
      }
    },
  };
}
export const randomUUID = () => '10000000-0000-4000-8000-000000004961';
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
export const Pressable = ({ children, onPress, disabled, accessibilityLabel }: Record<string, unknown> & { children?: ReactNode }) =>
  h('button', { onClick: onPress as () => void, disabled: !!disabled, 'aria-label': accessibilityLabel as string }, children);
export const Icon = () => null;
