// Plain-DOM stand-ins for what WalkScreen imports (#4146), with an activity store that records what
// it was asked to start.
import { createElement as h, useState, type ReactNode } from 'react';

type Props = Record<string, any> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export const Card = ({ children }: Props) => h('section', null, children);
export const [Grid, Stack, StableContent] = [box, box, box];
export const AppText = ({ children }: Props) => h('span', null, children);
export const [KeyValueGrid, StatusIndicator] = [() => null, () => null];
export const PageLayout = ({ children, footer }: Props) =>
  h('div', null, h('main', null, children), h('footer', null, footer));
export const AppButton = ({ title, onPress, disabled }: Props) =>
  h('button', { disabled, onClick: onPress }, title);
export const ChipPicker = ({ value, options, onChange }: Props) =>
  h(
    'nav',
    null,
    options.map((option: { label: string; value: string }) =>
      h(
        'button',
        {
          key: option.value,
          'aria-pressed': value === option.value,
          onClick: () => onChange(value === option.value ? null : option.value),
        },
        option.label,
      ),
    ),
  );
export const steppers = new Map<string, Props>();
export const NumericStepper = (props: Props) => {
  steppers.set(props.label, props);
  return h('b', null, props.value);
};
export const SwitchRow = ({ label, onValueChange, value }: Props) =>
  h('button', { onClick: () => onValueChange(!value) }, label);

export const useTheme = () => ({ theme: { sizes: { touchTarget: 48 }, spacing: {} } });
export const useHealthClock = () => ({ today: '2026-11-08' });
export const useWorkoutResource = () => ({ data: null, error: null, refresh: () => {} });
export const [cardioWeekSpec, walkSegmentStatsSpec] = [() => 'week', 'stats'];
export function useWorkoutDraft<T>(_key: string, _schema: unknown, initial: T) {
  const [value, set] = useState(initial);
  return { value, ready: true, error: null, setValue: (next: (old: T) => T) => set(next) };
}
export const useWorkoutAction = () => ({
  busy: false,
  error: null,
  run: (work: () => Promise<void>) => work(),
});
export const started: unknown[][] = [];
const store = {
  start: async (...args: unknown[]) => void started.push(args),
  begin: async () => {},
};
export const useActivities = () => ({ ready: true, session: null, store });
