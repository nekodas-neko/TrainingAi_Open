import { createElement, Fragment } from 'react';

// Stand-ins for what the Log Food text boxes draw, so the real boxes mount under react-dom (#4791).
export const counts = { fields: 0, buttons: 0 };
type Input = { label: string; value: string; onChangeText: (t: string) => void };
export const TextField = ({ label, value, onChangeText }: Input) => {
  counts.fields++;
  return createElement('input', {
    'aria-label': label,
    value,
    onChange: (e: { target: { value: string } }) => onChangeText(e.target.value),
  });
};
export const AppButton = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress: () => void }) => {
  counts.buttons++;
  return createElement('button', { disabled, onClick: onPress }, title);
};
export const Disclosure = ({ children }: { children?: unknown }) =>
  createElement(Fragment, null, children as never);
export const NutritionFieldsForm = ({
  value,
  onChange,
}: {
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
}) => {
  counts.fields++;
  return createElement('input', {
    'aria-label': 'Food name',
    value: value.name ?? '',
    onChange: (e: { target: { value: string } }) => onChange({ ...value, name: e.target.value }),
  });
};
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
