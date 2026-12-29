// The UI kit as the session editor draws it, keeping what each control was told to mark (#5324).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any> & { children?: ReactNode };
export const marked: { fields: Record<string, string | undefined>; opened: Record<string, number> } = {
  fields: {},
  opened: {},
};
const box = ({ children }: Props) => h('div', null, children);
const field = ({ label, error }: Props) => {
  marked.fields[label] = error;
  return null;
};
export const Card = box;
export const Stack = box;
export const View = box;
export const TextField = field;
export const PickerField = field;
export const Disclosure = ({ title, reveal, children }: Props) => {
  marked.opened[title] = reveal;
  return h('div', null, children);
};
export const SortableStack = ({ order, renderItem }: Props) =>
  h('div', null, ...order.map((id: string) => renderItem(id, null)));
export const useTheme = () => ({ theme: { spacing: {}, sizes: { touchTarget: 1, iconSmall: 1 } } });
const nothing = () => null;
export const [AppButton, AppText, NumericStepper, Picker, IconButton, SwitchRow] = Array(6).fill(nothing);
export const [ExerciseChooser, SessionIconPicker, RepRangeRow] = Array(3).fill(nothing);
export const DEFAULT_SESSION_ICON = 'x';
export const randomUUID = () => '10000000-0000-4000-8000-000000000099';
