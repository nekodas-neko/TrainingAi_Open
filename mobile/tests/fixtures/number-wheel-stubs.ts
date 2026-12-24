// A DOM for the real NumberWheel: what it imports besides React Native, reduced to plain elements.
import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode; title?: string; onPress?: () => void; visible?: boolean };
export const AppText = ({ children }: Props) => h('span', null, children);
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: onPress }, title);
export const NumericStepper = () => h('div', null, 'stepper');
export const Sheet = ({ visible, children }: Props) => (visible ? h('div', null, children) : null);
export const feedback = () => {};
const theme = {
  sizes: { wheelRow: 40 },
  radii: { control: 8 },
  colors: { brandBorder: '#0af', brandSurface: '#012' },
};
export const useTheme = () => ({ theme });
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
