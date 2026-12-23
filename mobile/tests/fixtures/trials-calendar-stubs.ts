// #4867, #4612: plain-DOM stand-ins for the UI kit and theme the Step calendar and When the night breaks screens render with.
import { createElement, type ReactNode } from 'react';
// The reads and the gate are the group-D stubs' `control`; a Stack that is `accessible` is one TalkBack stop with its label.
export * from './trials-wear-steps-stubs.ts';
export const useTheme = () => ({
  theme: {
    spacing: { xs: 4, lg: 16 },
    radii: { small: 8 },
    sizes: { weekVolumeChart: 100, calendarCellBorder: 3 },
    colors: { border: '#333333', brand: '#3366ff' },
  },
});
/** A tappable day: one TalkBack stop, as a Stack that is `accessible` is, and a button a test can press. */
export const Pressable = ({ children, onPress, disabled, style, accessibilityLabel, accessibilityState }: {
  children?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  style?: object;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
}) =>
  createElement(
    'button',
    {
      'data-accessible': true,
      'data-style': JSON.stringify(style),
      'aria-label': accessibilityLabel,
      'aria-pressed': !!accessibilityState?.selected,
      disabled,
      onClick: onPress,
    },
    children,
  );
