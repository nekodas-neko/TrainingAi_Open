import type { ComponentProps, ReactNode } from 'react';
import { MetricCard, LineChart, StableContent } from '../../../shared/ui';
import type { Tone } from '../../../shared/theme/theme';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { metricValue } from '../data/models';

// The chart options a card may switch on (the opt-in readability props, weekday labels, a goal
// line). Everything is off unless a card asks, so the other screens keep their charts unchanged.
export type CardChartOptions = Pick<
  ComponentProps<typeof LineChart>,
  'readable' | 'gridlines' | 'yAxis' | 'target' | 'axisLabels' | 'fill' | 'domain' | 'color' | 'dots' | 'gaps' | 'tickCount' | 'height' | 'smooth' | 'denseAxis' | 'endGridlines'
>;
export function HealthMetricCard({
  title,
  titleNote,
  value,
  valueText,
  unit,
  decimals,
  tone = 'neutral',
  accent,
  caption,
  captionChange,
  points,
  chart,
  onOpen,
  openLabel,
  answered,
  onLog,
  children,
  status,
  compactChart = false,
  chartLoading = false,
}: {
  title: string;
  /** Set after the title in its own case (a metric's missing days). */
  titleNote?: string;
  value?: number | null;
  /** Pre-formatted value, for a figure with its own sign or wording. Wins over `value`. */
  valueText?: string;
  unit?: string;
  decimals?: number;
  tone?: Tone;
  accent?: string;
  caption?: string;
  captionChange?: { text: string; color?: string };
  points?: readonly { label: string; value: number | null; x?: number }[];
  chart?: CardChartOptions;
  onOpen?: () => void;
  /** What opening says to a screen reader, when it is not "View <title> history". */
  openLabel?: string;
  /** The read behind this value has answered, so an empty one says "Not recorded" (see MetricCard). */
  answered?: boolean;
  onLog?: () => void;
  children?: ReactNode;
  compact?: boolean;
  status?: ReactNode;
  compactChart?: boolean;
  /** The chart's read is on its way: its place is held, so the page below does not move when it lands. */
  chartLoading?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <MetricCard
      label={title}
      labelNote={titleNote}
      value={valueText ?? (value === undefined ? undefined : metricValue(value, '', decimals))}
      unit={unit}
      tone={tone}
      accent={accent}
      caption={caption}
      captionChange={captionChange}
      onOpen={onOpen}
      openLabel={openLabel}
      answered={answered}
      onLog={onLog}
      status={status}
    >
      {chartLoading ? (
        <StableContent
          loading
          // The chart, plus the lines that arrive with it: its caption above and its day labels below.
          minHeight={theme.sizes.chartHeight + 2 * theme.typography.caption.lineHeight!}
        >
          {null}
        </StableContent>
      ) : (
        points && (
          <LineChart
            points={points}
            label={title}
            tone={tone}
            height={compactChart ? theme.sizes.miniChart : undefined}
            showLabels={!compactChart}
            {...chart}
          />
        )
      )}
      {children}
    </MetricCard>
  );
}
