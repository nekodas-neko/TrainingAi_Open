// Stand-ins for what the Steps and Water cards read and draw with (#4417). The metric card and the
// chart print what they are handed, so a test reads the card as a person would.
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const MetricCard = (p: P) =>
  h(
    'section',
    null,
    h('h2', null, p.label as string),
    p.value !== undefined && h('p', null, [p.value ?? '—', p.unit].filter(Boolean).join(' ')),
    p.caption
      ? h(
          'small',
          null,
          p.captionChange
            ? [
                `${p.caption} · `,
                h('span', { key: 'change', 'data-color': (p.captionChange as { color?: string }).color }, (p.captionChange as { text: string }).text),
              ]
            : (p.caption as string),
        )
      : null,
    p.onOpen ? h('button', { onClick: p.onOpen as () => void }, `View ${p.label} history`) : null,
    p.onLog ? h('button', { onClick: p.onLog as () => void }, `Log ${p.label}`) : null,
    p.children,
  );
export const LineChart = ({ label }: P) => h('figure', null, `chart of ${label}`);
export const AppText = ({ children }: P) => h('p', null, children);
export const StableContent = ({ children, loading, minHeight }: P) =>
  h('div', null, loading ? h('p', null, `place held: ${(minHeight as number) > 0}`) : null, children);
export const ProgressBar = () => h('p', null, 'goal bar');
export const AppButton = () => null;
export const Card = ({ children }: P) => h('div', null, children);
export const Disclosure = () => null;
export const GradientProgressBar = () => null;
export const Grid = Card;
export const MetricTile = () => null;
export const Stack = Card;
export const useTheme = () => ({
  theme: {
    colors: {}, status: {}, spacing: {}, sizes: { chartHeight: 96 }, anatomy: {},
    typography: { caption: { lineHeight: 16 } },
    tones: { activity: {}, recovery: {} },
  },
});
export const bandColor = () => '';
export const world = { trends: null as unknown, loading: false };
export const useWorkoutResource = (spec: { name?: string }) => ({
  data: spec.name === 'trends' ? world.trends : null,
  loading: world.loading,
  error: null,
  refresh() {},
});
export const trendsSpec = () => ({ name: 'trends' });
export const goalsSpec = {};
export const energySpec = () => ({});
export const ouraStatsSpec = () => ({});
export const ringBatterySpec = {};
export const useHealthClock = () => ({ today: '2026-01-15', timezone: 'Europe/London' });
export const useCueColor = () => (cue: string) => cue;
export const ResourceStatus = () => null;
export const HealthResourceHeader = () => null;
export const metricValue = (value: number | null) => (value === null ? '—' : value.toLocaleString('en-US'));
export const useNutrition = () => ({ view: { totals: null } });
export const useRecordedIntake = () => ({ intake: null });
export const budgetEnergyModel = () => ({ remaining: null });
export const balanceProvenance = () => null;
export const budgetLine = () => '';
export const readingAge = () => '';
export const ringBatteryTone = () => 'ok';
export const ringBatteryWord = () => null;
export const useRingAlertLevel = () => 20;
