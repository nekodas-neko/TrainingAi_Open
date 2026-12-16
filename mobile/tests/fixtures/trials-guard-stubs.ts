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
