// The #3999 sheet stand-ins, with the real amount boxes and buttons that can be disabled (#5343).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
export * from './ingredient-sheets-stubs-3999.ts';
export const AppButton = ({ title, disabled, onPress }: P) => h('button', { disabled, onClick: onPress }, title);
export const SheetFooter = ({ children }: P) => h('div', null, children);
export const Sheet = ({ children, visible, footer }: P) =>
  visible === false ? null : h('div', null, children, footer);
export const Stack = ({ children }: P) => h('div', null, children);
export { NumericStepper } from '../../src/shared/ui/NumericStepper.tsx';
export { DecimalStepper } from '../../src/shared/ui/DecimalStepper.tsx';
