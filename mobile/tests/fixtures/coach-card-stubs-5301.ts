// Plain-DOM stand-ins for the shared UI and the Coach context, so the real change card renders with
// react-dom and what it draws can be read (#5301).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export const Stack = ({ children, accessibilityLabel }: Props) =>
  h('div', { 'aria-label': accessibilityLabel as string | undefined }, children);
export const Card = box;
export const AppText = ({ children }: Props) => h('p', null, children);
export const AppButton = ({ title, onPress, disabled }: Props) =>
  h('button', { onClick: onPress as () => void, disabled: !!disabled }, title as string);
export const SwitchRow = ({ label, value, onValueChange }: Props) =>
  h('button', { onClick: () => (onValueChange as (yes: boolean) => void)(!value) }, label as string);
export const DecimalStepper = () => null;
export const Icon = () => null;
export const useTheme = () => ({ theme: { sizes: {}, spacing: {}, colors: {} } });

type Patch = { changes: { field: string }[] };
export const answer: { preview: (patch: Patch) => Promise<unknown> } = { preview: async () => null };
const coach = { actions: { preview: (patch: Patch) => answer.preview(patch) } };
export const useCoach = () => coach;
