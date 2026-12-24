// #4353: stand-ins that print the props a real component passes down, so a test can render the
// component and assert the accessibility props that reach each element (react-dom/server).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const shown =
  (name: string) =>
  ({ children, style: _style, ...rest }: Props) =>
    h('div', { 'data-ui': name, 'data-props': JSON.stringify(rest) }, children);

export const View = shown('View');
export const ActivityIndicator = shown('ActivityIndicator');
export const Pressable = shown('Pressable');
export const AppText = shown('AppText');
export const Card = shown('Card');
export const ConfirmationCard = shown('ConfirmationCard');
export const ScrollView = shown('ScrollView');
export const Stack = shown('Stack');
export const AppButton = shown('AppButton');
export const ListRow = shown('ListRow');
export const TextField = shown('TextField');
export const IconButton = shown('IconButton');
export const LoadingIndicator = shown('LoadingIndicator');
export const Icon = shown('Icon');
export const Sheet = shown('Sheet');
export const feedback = () => {};
export const BEING_READ_AGAIN = 'Being read again';
export const useRereadingAnnouncement = () => {};
export const Linking = { openURL: async () => {} };
export const AccessibilityInfo = { announceForAccessibility: () => {} };
const anyValue: Record<string | symbol, unknown> = new Proxy(
  {},
  { get: (_t, key) => (key === Symbol.toPrimitive ? () => 8 : anyValue) },
);
export const useTheme = () => ({ theme: anyValue });

/** Every element the stubs drew, in order: its component name and the props it was given. */
export function drawn(markup: string): { ui: string; props: Record<string, unknown> }[] {
  return [...markup.matchAll(/data-ui="(\w+)"(?: data-props="([^"]*)")?/g)].map((m) => ({
    ui: m[1],
    props: m[2] ? JSON.parse(m[2].replaceAll('&quot;', '"').replaceAll('&amp;', '&')) : {},
  }));
}
export const Badge = shown('Badge');
export const ProgressBar = shown('ProgressBar');
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
