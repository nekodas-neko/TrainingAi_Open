// #4768: the hub card's children, printing the props each receives so a test can read the TalkBack ones.
import { createElement as h, type ReactNode } from 'react';
import { drawn as drawnStub } from './props-stubs.ts';

type Props = Record<string, unknown> & { children?: ReactNode };
const shown =
  (name: string) =>
  ({ children, style: _style, ...rest }: Props) =>
    h('div', { 'data-ui': name, 'data-props': JSON.stringify(rest) }, children);
export const View = shown('View');
export const Card = shown('Card');
export const Stack = shown('Stack');
export const AppText = shown('AppText');
export const AppButton = shown('AppButton');
export const SwitchRow = shown('SwitchRow');
export const ChipPicker = shown('ChipPicker');
export const TrialNote = shown('TrialNote');
export const announced: string[] = [];
export const AccessibilityInfo = { announceForAccessibility: (text: string) => void announced.push(text) };
export const useTheme = () => ({ theme: { sizes: { button: 48 }, spacing: { md: 12 } } });
export const drawn = drawnStub;
export const SaveFailedNote = shown('SaveFailedNote');
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
