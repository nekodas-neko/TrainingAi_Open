// Stand-ins for the providers and shared UI that Home's readiness card pulls in (#4244), so the real
// ReadinessPromptCard and SleepRatingRow render with react-dom/server.
import { createElement as h, type ReactNode } from 'react';
import { spacing, sizes, radii } from '../../src/shared/theme/tokens.ts';

type Props = Record<string, unknown> & { children?: ReactNode };
export const state: { mood: unknown } = { mood: null };
const theme = {
  spacing,
  sizes,
  radii,
  colors: { raised: '#111111', border: '#222222', brand: '#333333' },
  scores: { sleep: '#444444' },
};
export const useTheme = () => ({ theme });
export const useHome = () => ({ mood: state.mood });
export const useReadinessQuestion = () => ({ prompt: { kind: 'silent' } });
export const AppText = ({ children, variant }: Props) =>
  h('span', { 'data-ui': 'AppText', 'data-variant': variant as string }, children);
export const Stack = ({ children }: Props) => h('div', { 'data-ui': 'Stack' }, children);
export const Icon = ({ name }: Props) => h('i', { 'data-icon': name as string });
export const Pressable = ({ children, accessibilityLabel }: Props) =>
  h('button', { 'aria-label': accessibilityLabel as string }, children);
export const View = ({ children }: Props) => h('div', null, children);
