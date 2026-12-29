// The leaves the real Disclosure draws, as plain DOM (#5343). Made for react-dom.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
export const Stack = ({ children }: P) => h('div', null, children);
export const View = Stack;
export const AppText = ({ children }: P) => h('p', null, children);
export const ExpanderRow = ({ title, expanded, onPress }: P) =>
  h('button', { 'aria-expanded': expanded, onClick: onPress }, title);
export const Pressable = ({ children, onPress }: P) => h('button', { onClick: onPress }, children);
export const IconButton = ({ label, onPress }: P) => h('button', { 'aria-label': label, onClick: onPress });
export const DisclosureIcon = () => null;
export const useTheme = () => ({ theme: { sizes: {}, spacing: {} } });
export const useReducedMotion = () => true;
export const layoutMotion = () => {};
export const PRESSED_OPACITY = 1;
