// Chasing the same trophy: the resource stubs plus the quiet gate and the shared Retry, so the profile section renders under react-dom.
import { createElement as h } from 'react';
export * from './trials-resource-stubs.ts';
type Props = Record<string, any>;
export const gate = { current: 'on' as 'on' | 'off' };
export const useTrialGateQuiet = () => gate.current;
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': `Retry ${what}`, onClick: () => onRetry() }, 'Retry'));
