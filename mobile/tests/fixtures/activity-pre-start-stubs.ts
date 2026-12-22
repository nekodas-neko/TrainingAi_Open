// Stand-ins for the shared UI the activity start screen draws, keeping each style as data
// (layout-render-stubs.ts). react-dom/server does no layout: this shows which box carries which
// style key, not how the phone draws it.
import { createElement as h, type ReactNode } from 'react';
import { flatten } from './layout-render-stubs.ts';

export { Stack, AppText, AppButton, useTheme } from './layout-render-stubs.ts';
type Props = Record<string, unknown> & { children?: ReactNode };
const style = (value: unknown) => JSON.stringify(flatten(value));

export const View = ({ style: s, children }: Props) =>
  h('div', { 'data-ui': 'View', 'data-style': style(s) }, children);
export const Icon = () => h('i', { 'data-ui': 'Icon' });
/** Takes the same `containerStyle` the real field spreads after its own `{ flex: 1 }`. */
export const TextField = ({ containerStyle }: Props) =>
  h('div', { 'data-ui': 'TextField', 'data-style': style([{ flex: 1 }, containerStyle]) });
