// #4861: plain-DOM stand-ins for the UI kit and the Trial providers, so the three Trial screens render under react-dom.
// Each Stack that is `accessible` is one TalkBack stop and carries its label; the reads are the group-D stubs' `control`.
import { createElement as h } from 'react';
export * from './trials-group-d-stubs.ts';
type Props = Record<string, any>;
export const Card = ({ children, accessible, accessibilityLabel }: Props) =>
  h('section', { 'data-kind': 'card', 'data-accessible': accessible ? 'true' : undefined, 'aria-label': accessible ? accessibilityLabel : undefined }, children);
export const Stack = ({ children, accessible, accessibilityLabel, style }: Props) =>
  h('div', { 'data-accessible': accessible ? 'true' : undefined, 'aria-label': accessible ? accessibilityLabel : undefined, 'data-style': style ? JSON.stringify(style) : undefined }, children);
export const AppText = ({ children }: Props) => h('p', null, children);
export const useWorkoutContext = () => ({ timezone: zone.current, catalog: null });
export const useWorkoutResources = () => null;
export const zone = { current: 'Australia/Brisbane' as string | null };
