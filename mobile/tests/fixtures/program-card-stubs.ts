// Plain-DOM stand-ins for the UI kit a program row draws, with the row already open.
import { createElement as h } from 'react';

type Props = Record<string, any>;
const box = ({ children }: Props) => h('div', null, children);
export const Card = box;
export const Stack = box;
export const AppText = box;
export const Disclosure = ({ children, trailing }: Props) => h('div', null, h('header', null, trailing), children);
export const IconButton = ({ icon, label }: Props) => h('i', { 'data-icon': icon }, label);
export const AppButton = ({ title, onPress, accessibilityLabel }: Props) =>
  h('button', { onClick: () => onPress?.(), 'aria-label': accessibilityLabel }, title);
export const useTheme = () => ({ theme: { spacing: { sm: 8 } } });
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
