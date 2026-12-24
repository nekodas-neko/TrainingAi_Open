// Stand-ins for NumericStepper's neighbours: each TextField draws its keyboardType into the DOM.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const Stack = ({ children }: P) => h('div', null, children);
export const AppText = ({ children }: P) => h('span', null, children);
export const AppButton = () => h('button', null);
export const IconButton = () => h('button', null);
export const TextField = ({ keyboardType, label }: P) =>
  h('input', { 'data-label': String(label), 'data-keyboard': String(keyboardType) });
export const feedback = () => {};
const anyToken: Record<string, unknown> = new Proxy({}, { get: () => 8 });
export const useTheme = () => ({ theme: { spacing: anyToken, sizes: anyToken } });
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
