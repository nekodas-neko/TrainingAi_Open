// Stand-ins for BodyStatus's neighbours, for the body-status test (#4347).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const Stack = ({ children }: P) => h('div', null, children);
export const AppText = ({ children }: P) => h('span', null, children);
export const Notice = ({ title, message, error }: P) =>
  h('p', { role: error ? 'alert' : undefined }, `${title} / ${message}`);
export const AppButton = ({ title, onPress }: P) =>
  h('button', { onClick: onPress as () => void }, title as string);
export const LoadingIndicator = ({ accessibilityLabel }: P) =>
  h('progress', { 'aria-label': accessibilityLabel as string });
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
