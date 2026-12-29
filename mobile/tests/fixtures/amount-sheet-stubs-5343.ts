// The #3999 sheet stand-ins, with the real amount boxes and buttons that can be disabled (#5343).
import { createElement as h, type ReactNode } from 'react';
import { useNutrition as baseNutrition, world } from './ingredient-sheets-stubs-3999.ts';

type P = Record<string, any> & { children?: ReactNode };
export * from './ingredient-sheets-stubs-3999.ts';
// A saved-meal list a test can give, with a store so a save gets as far as the duplicate check.
export const useNutrition = () => {
  const n = baseNutrition();
  const meals = (world as { meals?: unknown[] }).meals;
  return meals ? { ...n, store: {}, view: { ...n.view, meals } } : n;
};
export const AppButton = ({ title, disabled, onPress }: P) => h('button', { disabled, onClick: onPress }, title);
export const SheetFooter = ({ children }: P) => h('div', null, children);
export const Sheet = ({ children, visible, footer }: P) =>
  visible === false ? null : h('div', null, children, footer);
export const Stack = ({ children }: P) => h('div', null, children);
export { NumericStepper } from '../../src/shared/ui/NumericStepper.tsx';
export { DecimalStepper } from '../../src/shared/ui/DecimalStepper.tsx';
export { AmountDisclosure } from '../../src/shared/ui/AmountDisclosure.tsx';
