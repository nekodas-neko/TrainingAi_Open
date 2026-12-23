// #4996: plain-DOM stand-ins for the kit and the reads of the friend's "This week" card.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export const control = { entries: null as unknown[] | null, error: null as string | null, readAt: 0 as number | null };
const box = ({ children }: Props) => h('div', null, children);
export const Stack = ({ children, accessibilityLabel }: Props) => h('div', { 'aria-label': accessibilityLabel }, children);
export const Card = box;
export const AppText = ({ children }: Props) => h('p', null, children);
export const useWorkoutResource = () => ({
  data: control.entries && { entries: control.entries },
  error: control.error,
  resources: { connection: { timezone: 'Australia/Brisbane' }, readAt: () => control.readAt },
});
