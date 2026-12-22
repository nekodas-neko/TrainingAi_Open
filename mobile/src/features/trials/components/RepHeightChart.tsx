import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line, Polyline, Rect } from 'react-native-svg';
import type { RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import { AppText, Card, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { CHART_LABEL, chartSpokenLabel } from '../data/rep-check-result';
import { clipSeconds } from '../data/rep-check-flow';

const HEIGHT = 130;
const TOP = 8;
const BOTTOM = 112;
const BASELINE = 118;
const NUMBER_WIDTH = 24;

/**
 * The height of what the reps were counted from, over the whole clip, with each rep's span numbered under it and
 * the chosen one shaded. A stretch nobody could read is a gap in the line.
 */
export function RepHeightChart({ result, clipMs, selected }: { result: RepCheckResult; clipMs: number; selected: number }) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(326);
  const values = result.heights.map((sample) => sample.heightPx);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const end = Math.max(clipMs, result.heights.at(-1)?.tMs ?? 0, 1);
  const x = (tMs: number) => (tMs / end) * width;
  const y = (heightPx: number) => (span > 0 ? BOTTOM - ((heightPx - low) / span) * (BOTTOM - TOP) : BOTTOM);
  const segments = new Map<number, string[]>();
  for (const sample of result.heights) {
    const points = segments.get(sample.segment) ?? [];
    points.push(`${x(sample.tMs).toFixed(1)},${y(sample.heightPx).toFixed(1)}`);
    segments.set(sample.segment, points);
  }
  const chosen = result.reps[selected];
  return (
    <Card>
      <Stack direction="row" justify="space-between">
        <AppText variant="caption" tone="muted">{CHART_LABEL}</AppText>
        <AppText variant="caption" tone="muted">{`0 to ${clipSeconds(end)}`}</AppText>
      </Stack>
      <View
        accessible
        accessibilityLabel={chartSpokenLabel(result, selected)}
        onLayout={(event) => setWidth(Math.max(1, event.nativeEvent.layout.width))}
      >
        <Svg width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
          {chosen ? (
            <Rect x={x(chosen.startMs)} y={0} width={x(chosen.endMs) - x(chosen.startMs)} height={BASELINE} fill={theme.colors.brandSurface} />
          ) : null}
          <Line x1={0} y1={BASELINE} x2={width} y2={BASELINE} stroke={theme.colors.grid} strokeWidth={1} />
          {[...segments].map(([segment, points]) => (
            <Polyline key={segment} points={points.join(' ')} fill="none" stroke={theme.colors.brand} strokeWidth={2.5} strokeLinecap="round" />
          ))}
        </Svg>
        <View style={{ height: theme.spacing.lg }}>
          {result.reps.map((rep, index) => (
            <AppText
              key={rep.number}
              variant="micro"
              tone={index === selected ? 'text' : 'muted'}
              style={{ position: 'absolute', width: NUMBER_WIDTH, left: x((rep.startMs + rep.endMs) / 2) - NUMBER_WIDTH / 2, textAlign: 'center' }}
            >
              {String(rep.number)}
            </AppText>
          ))}
        </View>
      </View>
    </Card>
  );
}
