// Stand-ins for TierChain's imports (#4345): text and wrapper views keep the props the test reads.
import { createElement as h, type ReactNode } from 'react';
import { spacing, sizes, radii } from '../../src/shared/theme/tokens.ts';

type Props = Record<string, unknown> & { children?: ReactNode };
const theme = { spacing, sizes, radii, colors: { muted: '#777777' } };
export const useTheme = () => ({ theme });
export const scaleAlpha = (color: string) => color;
export const AppText = ({ children, variant, tone }: Props) =>
  h('span', { 'data-ui': 'AppText', 'data-variant': variant as string, 'data-tone': (tone as string) ?? 'default' }, children);
export const View = ({ children, style }: Props) =>
  h('div', { 'data-opacity': String((style as { opacity?: number } | undefined)?.opacity ?? '') }, children);
export const CatSprite = (_: Props) => h('i', { 'data-sprite': '1' });
