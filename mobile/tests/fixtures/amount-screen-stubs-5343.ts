// The #4791 Nutrition screen stand-ins, with sheets, rows and buttons that work and the real amount
// box (#5343).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, any> & { children?: ReactNode };
export * from './nutrition-screen-stubs-4791.ts';
export const AppButton = ({ title, disabled, onPress }: P) => h('button', { disabled, onClick: onPress }, title);
export const ListRow = ({ title, onPress }: P) => h('button', { onClick: onPress }, title);
export const Sheet = ({ children, visible }: P) => (visible ? h('div', null, children) : null);
export const MealSectionHeader = ({ children }: P) => h('div', null, children);
export { NumericStepper } from '../../src/shared/ui/NumericStepper.tsx';
export const ActiveMealPlan = ({ children }: P) => h('div', null, children);
export const Disclosure = ({ children }: P) => h('div', null, children);
