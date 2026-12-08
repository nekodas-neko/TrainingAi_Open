// Stand-ins for what TextField imports, keeping the container's style as data
// (layout-render-stubs.ts). react-dom/server does no layout.
import { createElement as h, type ReactNode } from 'react';

export { Stack, AppText } from './layout-render-stubs.ts';
type Props = Record<string, unknown> & { children?: ReactNode };
export const View = ({ children }: Props) => h('div', null, children);
export const TextInput = () => h('input');
export const Icon = () => h('i');
export const useTheme = () => ({
  theme: {
    colors: { muted: '#888', brand: '#0af', danger: '#f00', border: '#333', text: '#fff', raised: '#111' },
    sizes: { touchTarget: 48, iconSmall: 16 },
    radii: { control: 8 },
    spacing: { sm: 8, md: 12 },
    typography: { input: {} },
  },
  allowFontScaling: true,
});
export const MAX_TEXT_SCALE = 1.3;
export const withGeist = (style: object) => style;
export const fieldMessageLiveRegion = () => undefined;
export const textLiveRegion = () => undefined;
