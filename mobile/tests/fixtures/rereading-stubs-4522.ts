// Stand-ins for the two spinners that mark a figure being read again (#4522).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const world = { said: [] as string[] };
export const AccessibilityInfo = { announceForAccessibility: (text: string) => void world.said.push(text) };
export const View = ({ children }: P) => h('div', { 'data-slot': true }, children);
export const Pressable = ({ children, onPress, accessibilityLabel }: P) =>
  h('button', { onClick: onPress as () => void, 'aria-label': accessibilityLabel as string }, children);
export const IconButton = ({ onPress, label }: P) =>
  h('button', { onClick: onPress as () => void, 'aria-label': label as string });
export const LoadingIndicator = () => h('i', null, 'spinner');
export const AppText = ({ children }: P) => h('p', null, children);
export const AppButton = () => null;
export const Sheet = ({ visible, children }: P) => (visible ? h('dialog', { open: true }, children) : null);
export const useTheme = () => ({ theme: { sizes: {}, spacing: {} } });
