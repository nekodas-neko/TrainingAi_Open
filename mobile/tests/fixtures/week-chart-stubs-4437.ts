// Plain-DOM stand-ins for BarChart that keep the bars it draws and the label's tone (#4437).
import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode; accessibilityLabel?: string; tone?: string };
export const AppText = ({ children, tone }: Props) => h('p', { 'data-tone': tone }, children);
export const Stack = ({ children, accessibilityLabel }: Props) => h('div', { 'aria-label': accessibilityLabel }, children);
export const ChartGuides = () => null;
export const YAxisLabels = () => null;
export default ({ children }: Props) => h('svg', null, children);
export const Defs = () => null;
export const Pattern = () => null;
export const Rect = () => h('rect');
export const useTheme = () => ({ theme: { spacing: { xs: 4, md: 12 }, colors: { brand: '#0f0', border: '#000', surface: '#111' } } });
