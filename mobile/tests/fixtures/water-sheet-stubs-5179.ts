import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode };
/** What a test sets before drawing the sheet. */
export const world: { state: object } = { state: {} };
export const AppText = ({ children }: Props) => h('p', null, children);
export const Sheet = ({ children }: Props) => h('div', null, children);
export const Grid = Sheet;
export const AppButton = () => null;
export const Notice = () => null;
export const TextField = () => null;
export const useHealthData = () => ({ today: '2026-11-08', ready: true, store: null, body: null });
export const useHealthSelector = (select: (s: object, c: object) => unknown) =>
  select(world.state, { today: '2026-11-08', timezone: 'Australia/Brisbane' });
export const useUndo = () => ({ perform: async () => true });
