// #4852: plain-DOM stand-ins for the UI kit and theme the Week fit screen and its strip use, over the group-D stubs
// (the reads are driven by their `control`).
import { createElement as h } from 'react';
export * from './trials-group-d-stubs.ts';
type Props = Record<string, any>;
export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole }, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) =>
  h('div', { 'data-accessible': accessible ? 'true' : undefined, 'aria-label': accessible ? accessibilityLabel : undefined }, children);
export const AppButton = ({ title, onPress, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, 'Retry'));
export const useTheme = () => ({
  theme: {
    spacing: { sm: 8, md: 12, lg: 16 },
    sizes: { weekVolumeChart: 100, touchTarget: 48 },
    radii: { pill: 99 },
    colors: { border: '#000', brand: '#0a0' },
  },
});
