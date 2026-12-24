// Stand-ins for what SetRecapGrid imports (#4155): plain elements that keep the accessible name.
import { createElement as h, type ReactNode } from 'react';

type Props = { children?: ReactNode; accessibilityLabel?: string };
const box = (tag: string) => ({ children, accessibilityLabel }: Props) =>
  h(tag, { 'aria-label': accessibilityLabel }, children);

export const View = box('div');
export const ScrollView = box('div');
export const Pressable = box('button');
export const AppText = box('span');
export const Card = box('section');
export const Stack = box('div');
export const useTheme = () => ({
  textScale: 1,
  theme: { spacing: {}, colors: {}, sizes: { setProgressCard: 110 }, anatomy: { main: '#000000' } },
});
export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
