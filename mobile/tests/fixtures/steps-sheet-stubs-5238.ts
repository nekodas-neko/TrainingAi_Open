import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode };
/** What the sheet asked the store to save. */
export const logged: unknown[][] = [];
/** The field's change handler, so a test can type into it. */
export const field: { type: (text: string) => void } = { type: () => {} };
export const AppText = ({ children }: Props) => h('p', null, children);
export const Sheet = ({ children }: Props) => h('div', null, children);
export const Grid = Sheet;
export const Notice = () => null;
export const TextField = ({ onChangeText }: { onChangeText: (text: string) => void }) => {
  field.type = onChangeText;
  return null;
};
export const AppButton = ({ title, onPress }: { title: string; onPress: () => void }) =>
  h('button', { onClick: onPress }, title);
const health = {
  today: '2026-11-08',
  ready: true,
  body: null,
  store: {
    logMetric: async (...args: unknown[]) => {
      logged.push(args);
    },
  },
};
export const useHealthData = () => health;
export const useHealthSelector = () => null;
export const useUndo = () => ({ perform: async () => true });
