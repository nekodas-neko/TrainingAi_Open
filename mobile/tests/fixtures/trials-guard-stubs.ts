// #4827: the UI kit, theme and providers a Trial's host guard reads, over a phone whose storage can be made to throw on `get`.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export * from './trials-stored-stubs.ts';

export const PageLayout = ({ children, title }: Props) => h('main', { 'data-title': title }, children);
export const TabPanel = ({ children }: Props) => h('div', null, children);
export const Stack = ({ children }: Props) => h('div', null, children);
export const StateCard = ({ title, message, action, onAction }: Props) =>
  h('section', { 'data-ui': 'StateCard' }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const useTheme = () => ({ theme: { spacing: { lg: 16 } } });
export const useWorkoutResources = () => ({});
export const forgetTrialViews = async () => {};
export const AppButton = ({ title, onPress, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const Sheet = ({ visible, title, children }: Props) => (visible ? h('div', { 'data-ui': 'Sheet', 'data-title': title }, children) : null);
export const ConfirmationCard = ({ message, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) =>
  h('div', { 'data-ui': 'Confirm' }, h('p', null, message), h('button', { onClick: () => onConfirm() }, confirmLabel), h('button', { onClick: () => onCancel() }, cancelLabel));
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
