// #4865: plain-DOM stand-ins for the UI kit and theme the three heart-rate and cardio Trial screens use, over the group-D stubs
// (the reads are driven by their `control`).
import { createElement as h } from 'react';
export * from './trials-group-d-stubs.ts';
export const useWorkoutResources = () => null;
type Props = Record<string, any>;
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, 'Retry'));
