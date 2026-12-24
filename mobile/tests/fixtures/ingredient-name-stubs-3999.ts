import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const AppText = ({ children }: P) => h('span', null, children);
export const Badge = ({ label }: P) => h('b', null, label as string);
export const Stack = ({ children, accessibilityLabel }: P) =>
  h('div', { 'aria-label': accessibilityLabel }, children);
