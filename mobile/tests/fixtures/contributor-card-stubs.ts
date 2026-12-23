// Plain-DOM stand-ins for what ContributorCard draws with (#4349).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export const Card = box;
export const Stack = box;
export const AppText = ({ children }: Props) => h('span', null, children);
export const Icon = () => null;
export const Legend = () => null;
export const ProgressBar = ({ value }: Props) => h('i', { 'data-bar': String(value) });
export const Pressable = ({ children, accessibilityLabel }: Props) =>
  h('button', { 'aria-label': accessibilityLabel as string }, children);
export const useHealthAnchor = () => () => {};
export const ExplainerCard = ({ label, meaning, footer }: Props) =>
  h('article', { 'data-label': label as string }, `${meaning}|${footer ?? ''}`);
export const useTheme = () => ({
  textScale: 1,
  theme: {
    spacing: { xs: 4 },
    sizes: { touchTarget: 48 },
    radii: { pill: 99 },
    colors: { muted: '#888' },
    anatomy: { main: '#0a0', secondary: '#aa0', injured: '#a00' },
  },
});
