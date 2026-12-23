// Plain-DOM stand-ins for what the real BarChart draws with, so its spoken labels can be read under react-dom.
import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode; accessibilityLabel?: string };
export const AppText = ({ children }: Props) => h('p', null, children);
export const Stack = ({ children, accessibilityLabel }: Props) => h('div', { 'aria-label': accessibilityLabel }, children);
export const ChartGuides = () => null;
export const YAxisLabels = () => null;
export default () => null;
export const Defs = () => null;
export const Pattern = () => null;
export const Rect = () => null;
export const useTheme = () => ({ theme: { spacing: { xs: 4, md: 12 }, colors: { brand: '#0f0', border: '#000', surface: '#111' } } });
