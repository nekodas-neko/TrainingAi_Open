// The leaves of the review's heart-rate card as plain DOM (#5345).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
const box = ({ children }: P) => h('div', null, children);
export const [Card, Stack] = [box, box];
export const AppText = ({ children }: P) => h('p', null, children);
export const MetricTile = ({ label, value, unit }: P) => h('p', null, `${label} ${value} ${unit}`);
export const [LineChart, ProgressBar] = [() => null, () => null];
export const useTheme = () => ({ theme: { hrZoneColors: [], spacing: {}, radii: {} } });
