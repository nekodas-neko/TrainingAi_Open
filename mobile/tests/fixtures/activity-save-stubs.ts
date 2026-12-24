// What ActivityEditor imports, for the save-refusal tests (#4960): the shared UI as plain elements
// around the real TextField, and the activity store as an object that saves through the real schema.
import { createElement as h, useState, type ReactNode } from 'react';
import { activityPayload } from '../../src/features/activities/data/models.ts';

export { TextField } from '../../src/shared/ui/TextField.tsx';

type Props = Record<string, unknown> & { children?: ReactNode };
export const Sheet = ({ children }: Props) => h('aside', null, children);
export const StatusIndicator = ({ error }: Props) => h('i', { 'data-ui': 'status' }, (error as string) ?? '');
export const AppButton = ({ title, onPress }: Props) =>
  h('button', { onClick: onPress as () => void }, title as string);

// The text the real TextField draws under its box, keeping whether it is announced.
export const AppText = ({ children, accessibilityLiveRegion }: Props) =>
  h('span', { 'aria-live': accessibilityLiveRegion as 'polite' | undefined }, children);
export const sim: { saved: Record<string, unknown>[]; closed: number; heightCm: number } = {
  saved: [],
  closed: 0,
  heightCm: 160,
};
export const profileSpec = {};
const store = {
  saveRecord: async (payload: unknown) => void sim.saved.push(activityPayload.parse(payload)),
};
export const useActivities = () => ({ ready: true, store });
export const useWorkoutResource = () => ({ data: { user: { heightCm: sim.heightCm } } });
export function useWorkoutDraft<T>(_key: string, _schema: unknown, initial: T) {
  const [value, setValue] = useState(initial);
  return { value, setValue, ready: true, error: null };
}
// As the real hook: a thrown error becomes the header's text.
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
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
