// Stand-ins for what Card, AppText and Icon import, so the three REAL components render (#5130).
// `world.theme` is the theme each test sets; what was drawn carries its colour in `data-color`.
import { createElement as h, type ReactNode } from 'react';
import { createTheme } from '../../src/shared/theme/theme.ts';

export const world = { theme: createTheme('light', 'green') };
export const useTheme = () => ({ theme: world.theme, allowFontScaling: true });

type Props = { children?: ReactNode; style?: any };
export const View = ({ children }: Props) => h('div', null, children);
export const Text = ({ children, style }: Props) => h('p', { 'data-color': style.color }, children);
export const StyleSheet = { flatten: (s: unknown[]) => Object.assign({}, ...s.flat().filter(Boolean)), absoluteFill: {} };
export const Platform = { OS: 'web', select: (of: { default?: string }) => of.default };
export default function Glyph({ color }: { color?: string }) {
  return h('i', { 'data-color': color });
}

export const Defs = View;
export const LinearGradient = View;
export const Rect = View;
export const Stop = View;
export const BoundedSvgLayer = View;
export const nativeColor = (value: unknown) => (typeof value === 'string' ? value : undefined);
