import { memo, useMemo } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { formatFixed } from '@trainingai/shared/format/number';
import { correctedSpan } from '@trainingai/shared/health/body-fat-display';
import {
  WEIGHT_TREND_WINDOW_DAYS,
  goalProgressPct,
  goalGapText,
  goalRemaining,
} from '@trainingai/shared/health/long-term-goal-progress';
import { AppText, Badge, Disclosure, ProgressBar, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { bodyCardColors } from '../../../shared/theme/tokens';
import { displayFat, metricValue, type BodyRow } from '../data/models';
import {
  WEIGHT_PACE_WINDOW_DAYS,
  goalPairText,
  readingCount,
  signedRate,
  weightAxis,
  weightCaption,
  weightPaceLine,
  weightWindow,
} from '../data/body-view';
import { HealthMetricCard } from './HealthMetricCard';
import { useCueColor } from './RangeBar';

type WeighIn = { date: string; weightKg?: number | null };
type Calibration = { offsetPct: number | null; pairCount: number | null } | null | undefined;

// The body-fat card plots the last seven days of readings; the two weight cards each plot their own rate's window (14 and 30 days). They are oldest first, and
// the axis names the first and last day (the cards are narrow, so a label per point would collide).
function trendPoints<T extends { date: string }>(rows: readonly T[], value: (row: T) => number | null) {
  return [...rows].reverse().map((row) => ({
    label: row.date,
    value: value(row),
    x: Date.parse(row.date),
  }));
}
function endLabels(points: readonly { label: string; value: number | null }[]) {
  const dates = points.filter((p) => p.value !== null).map((p) => p.label);
  return dates.length > 1
    ? [formatDateDisplay(dates[0], 'short'), formatDateDisplay(dates[dates.length - 1], 'short')]
    : undefined;
}

function BodyWeightCardImpl({
  rows,
  weightSeries,
  today,
  weight,
  weightDate,
  targetWeightKg,
  startWeightKg,
  weightRateKgPerWeek,
  onLog,
  onOpen,
}: {
  rows: readonly BodyRow[];
  /** The 30-day weigh-ins (`weightTrend`), or none when that read failed: the chart falls back to `rows`. */
  weightSeries?: readonly { date: string; weightKg: number }[] | null;
  today: string;
  weight: number | null;
  weightDate: string | undefined;
  targetWeightKg: number | null;
  /** The earliest weight ever logged: with the target it says whether this is a loss or a gain goal. */
  startWeightKg?: number | null;
  /** The progress summary's weekly rate: the figure the current app grades the pace with. */
  weightRateKgPerWeek: number | null;
  onLog: () => void;
  onOpen: () => void;
}) {
  const cueColor = useCueColor();
  // The pace is fitted over the last 14 days, so the line is drawn over those 14 days.
  const { drawn, points, chart } = useMemo(() => {
    const drawn = weightWindow<WeighIn>(weightSeries, rows, today, WEIGHT_PACE_WINDOW_DAYS);
    const points = trendPoints(drawn.rows, (row) => row.weightKg ?? null);
    return {
      drawn,
      points,
      chart: {
        readable: true,
        gaps: 'connect',
        axisLabels: endLabels(points),
        yAxis: true,
        endGridlines: true,
        domain: weightAxis(points.map((point) => point.value)),
      } as const,
    };
  }, [weightSeries, rows, today]);
  const gap =
    weight !== null && targetWeightKg !== null ? goalRemaining(weight, targetWeightKg, startWeightKg) : null;
  const pace = weightPaceLine(weight, targetWeightKg, weightRateKgPerWeek);
  return (
    <HealthMetricCard
      title="Body weight"
      value={weight}
      valueText={weight === null ? undefined : formatFixed(weight, 1)}
      unit="kg"
      decimals={1}
      accent={bodyCardColors.weight}
      caption={weightCaption(drawn.days, weightDate, today)}
      onLog={onLog}
      onOpen={onOpen}
      points={points}
      chart={chart}
    >
      {gap && (
        <AppText variant="label" style={{ color: cueColor(gap.reached ? 'good' : 'watch') }}>
          {gap.reached ? '✓ Goal reached' : goalGapText(gap, ' kg')}
        </AppText>
      )}
      {pace && (
        <AppText variant="caption" style={{ color: cueColor(pace.cue) }}>
          {pace.text}
        </AppText>
      )}
    </HealthMetricCard>
  );
}

function WeightTrendCardImpl({
  rows,
  weightSeries,
  today,
  slope,
  weight,
  fat,
  baselineWeightKg,
  baselineBodyFatPct,
  targetWeightKg,
  targetBfPct,
}: {
  rows: readonly BodyRow[];
  /** The 30-day weigh-ins (`weightTrend`), or none when that read failed: the chart falls back to `rows`. */
  weightSeries?: readonly { date: string; weightKg: number }[] | null;
  today: string;
  slope: number | null;
  weight: number | null;
  fat: number | null;
  baselineWeightKg: number | null;
  baselineBodyFatPct: number | null;
  targetWeightKg: number | null;
  targetBfPct: number | null;
}) {
  const { theme } = useTheme();
  // The slope is fitted over the last 30 days, and the line is drawn over the same 30 days.
  const { drawn, shown, chart } = useMemo(() => {
    const drawn = weightWindow<WeighIn>(weightSeries, rows, today, WEIGHT_TREND_WINDOW_DAYS);
    const points = trendPoints(drawn.rows, (row) => row.weightKg ?? null);
    return {
      drawn,
      shown: points.filter((p) => p.value !== null).length >= 2 ? points : undefined,
      chart: {
        readable: true,
        gaps: 'connect',
        axisLabels: endLabels(points),
        yAxis: true,
        endGridlines: true,
        domain: weightAxis(points.map((point) => point.value)),
      } as const,
    };
  }, [weightSeries, rows, today]);
  return (
    <HealthMetricCard
      title="Weight trend"
      valueText={slope === null ? undefined : signedRate(slope)}
      value={slope === null ? null : undefined}
      unit="kg/wk"
      tone="recovery"
      caption={slope === null ? 'Need more data' : (drawn.fallback ? `Chart shows the last ${drawn.days} days` : `Rate over ${drawn.days} days`)}
      points={shown}
      chart={chart}
    >
      <Disclosure title="About this trend">
        <AppText variant="caption" tone="muted">
          Linear regression slope across your weight readings from the last{' '}
          {WEIGHT_TREND_WINDOW_DAYS} days. Positive = gaining, negative = losing. Needs at least 3
          readings to calculate.
        </AppText>
      </Disclosure>
      {weight !== null && baselineWeightKg !== null && targetWeightKg !== null && (
        <Stack gap="xs">
          <Stack direction="row" justify="space-between">
            <AppText variant="caption">Weight</AppText>
            <AppText variant="label">
              {goalPairText(weight, targetWeightKg, 'kg')}
            </AppText>
          </Stack>
          <ProgressBar value={goalProgressPct(baselineWeightKg, weight, targetWeightKg) / 100} />
        </Stack>
      )}
      {fat !== null && baselineBodyFatPct !== null && targetBfPct !== null && (
        <Stack gap="xs">
          <Stack direction="row" justify="space-between">
            <AppText variant="caption">Body fat</AppText>
            <AppText variant="label">
              {goalPairText(fat, targetBfPct, '%')}
            </AppText>
          </Stack>
          <ProgressBar
            value={goalProgressPct(baselineBodyFatPct, fat, targetBfPct) / 100}
            color={theme.tones.activity.foreground}
          />
        </Stack>
      )}
    </HealthMetricCard>
  );
}

function BodyFatCardImpl({
  rows,
  targetBfPct,
  startBfPct,
  calibration,
  onLog,
  onOpen,
}: {
  rows: readonly BodyRow[];
  targetBfPct: number | null;
  startBfPct?: number | null;
  calibration: Calibration;
  onLog: () => void;
  onOpen: () => void;
}) {
  const cueColor = useCueColor();
  const { points, chart } = useMemo(() => {
    const points = trendPoints(rows, displayFat);
    return {
      points,
      chart: { readable: true, fill: true, gaps: 'connect', axisLabels: endLabels(points) } as const,
    };
  }, [rows]);
  const readings = points.filter((p): p is typeof p & { value: number } => p.value !== null);
  const latest = readings.at(-1)?.value ?? null;
  if (latest === null) return null;
  const delta = readings.length >= 2 ? parseFloat((latest - readings[0].value).toFixed(1)) : null;
  const span = correctedSpan(rows);
  const gap = targetBfPct !== null ? goalRemaining(latest, targetBfPct, startBfPct) : null;
  return (
    <HealthMetricCard
      title="Body fat"
      value={latest}
      unit="%"
      decimals={1}
      accent={bodyCardColors.fat}
      onOpen={onOpen}
      onLog={onLog}
      points={points}
      chart={chart}
    >
      {delta !== null && (
        <Badge tone="nutrition" label={`${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`} />
      )}
      <AppText variant="caption" tone="muted">
        {readingCount(readings.length)}
      </AppText>
      {calibration?.offsetPct != null && (
        <AppText variant="caption" tone="muted">
          DEXA-corrected {calibration.offsetPct >= 0 ? '+' : ''}
          {calibration.offsetPct.toFixed(1)}% ·{' '}
          {calibration.pairCount === 1
            ? '1 scan compared'
            : `${calibration.pairCount ?? '—'} scans compared`}
        </AppText>
      )}
      {span.corrected > 0 && span.corrected < span.total && (
        <AppText variant="caption" tone="muted">
          {span.corrected} of {span.total} corrected — earlier readings are on another instrument
        </AppText>
      )}
      {gap && (
        <AppText variant="label" style={{ color: cueColor(gap.reached ? 'good' : 'watch') }}>
          {gap.reached ? '✓ Goal reached' : `${gap.direction === 'gain' ? '↑' : '↓'} ${metricValue(gap.diff, '', 1)}% to go`}
        </AppText>
      )}
    </HealthMetricCard>
  );
}
export const BodyWeightCard = memo(BodyWeightCardImpl);
export const WeightTrendCard = memo(WeightTrendCardImpl);
export const BodyFatCard = memo(BodyFatCardImpl);
