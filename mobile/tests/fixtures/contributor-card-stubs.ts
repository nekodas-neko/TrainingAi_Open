// Plain-DOM stand-ins for what ContributorCard, ExplainerCard and HeartFactors draw with (#4349, #4146).
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export const Card = ({ children }: Props) => h('section', null, children);
export const Stack = box;
export const AppText = ({ children }: Props) => h('span', null, children);
export const Icon = () => null;
export const Legend = () => null;
export const ZoneGauge = () => null;
export const DisclosureIcon = () => null;
export const ProgressBar = ({ value }: Props) => h('i', { 'data-bar': String(value) });
export const Pressable = ({ children, accessibilityLabel, accessibilityState, onPress }: Props) =>
  h(
    'button',
    {
      'aria-label': accessibilityLabel as string,
      'aria-expanded': (accessibilityState as { expanded?: boolean } | undefined)?.expanded,
      onClick: onPress as () => void,
    },
    children,
  );
/** Every node the screen was asked to bring into view. */
export const jumps: unknown[] = [];
const jump = (node: unknown) => jumps.push(node);
export const useHealthAnchor = () => jump;
export const useTheme = () => ({
  textScale: 1,
  theme: {
    spacing: { xxs: 2, xs: 4, snug: 6, sm: 8, lg: 16 },
    sizes: { touchTarget: 48 },
    radii: { pill: 99 },
    colors: { muted: '#888888' },
    status: { success: '#0a0', warning: '#aa0', danger: '#a00' },
    anatomy: { main: '#0a0', secondary: '#aa0', injured: '#a00' },
  },
});
// HeartFactors sits in a file with the heart screen's other parts.
export const useWorkoutResource = () => ({ data: null });
export const [hrProfileSpec, readinessSpec] = ['hr', 'readiness'];
export const metricValue = (value: unknown, unit?: string) =>
  value == null ? '—' : `${value}${unit ? ` ${unit}` : ''}`;
export const HealthMetricCard = () => null;
export const useReadableCueColor = () => () => '#000';
