// #4768: stand-ins for the hub card's children that count how often each card's heading is drawn.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
export const renders: Record<string, number> = {};
export const resetRenders = () => {
  for (const key of Object.keys(renders)) delete renders[key];
};
const box = ({ children }: Props) => h('div', null, children);
export const Card = box;
export const Stack = box;
export const SwitchRow = ({ label }: Props) => h('i', null, String(label));
export const ChipPicker = () => null;
export const AppButton = ({ title }: Props) => h('button', null, String(title));
export const AppText = ({ children, variant }: Props) => {
  if (variant === 'heading') renders[String(children)] = (renders[String(children)] ?? 0) + 1;
  return h('span', null, children);
};
export const useTheme = () => ({ theme: { sizes: { button: 48 }, spacing: { md: 12 } } });
export const TrialNote = () => null;
export const SaveFailedNote = () => null;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
