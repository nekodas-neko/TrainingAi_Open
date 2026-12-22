// Stand-ins for BulletRow's neighbours, for the bullet-row test (#4347).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const View = ({ children }: P) => h('div', { 'data-row': true }, children);
export const AppText = ({ children, style }: P) =>
  h('span', { 'data-style': JSON.stringify(style ?? {}) }, children);
const anyToken: Record<string, unknown> = new Proxy({}, { get: () => 8 });
export const useTheme = () => ({ theme: { spacing: anyToken } });
