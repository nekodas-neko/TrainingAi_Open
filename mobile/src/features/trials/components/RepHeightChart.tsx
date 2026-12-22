import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line, Polyline, Rect } from 'react-native-svg';
import type { RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import { AppText, Card, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { CHART_LABEL, PATH_CHART_LABEL, chartSpokenLabel, repPathsDrawn } from '../data/rep-check-result';
import { clipSeconds } from '../data/rep-check-flow';
import { RepPathTrace } from './RepPathTrace';

const HEIGHT = 130;
const TOP = 8;
const BOTTOM = 112;
const BASELINE = 118;
const NUMBER_WIDTH = 24;

/**
 * The height of what the reps were counted from, over the whole clip, with each rep's span numbered under it and
 * the chosen one shaded. A stretch nobody could read is a gap in the line. While the path is played, the chosen
 * rep's path is traced over the faded height line.
 */
export function RepHeightChart({ result, clipMs, selected, playing }: { result: RepCheckResult; clipMs: number; selected: number; playing: boolean }) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(326);
  const values = result.heights.map((sample) => sample.heightPx);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const end = Math.max(clipMs, result.heights.at(-1)?.tMs ?? 0, 1);
  const x = (tMs: number) => (tMs / end) * width;
  const y = (heightPx: number) => (span > 0 ? BOTTOM - ((heightPx - low) / span) * (BOTTOM - TOP) : BOTTOM);
  const segments: string[][] = [];
  for (const sample of result.heights) {
    (segments[sample.segment] ??= []).push(`${x(sample.tMs).toFixed(1)},${y(sample.heightPx).toFixed(1)}`);
  }
  const chosen = result.reps[selected];
  const traced = playing ? repPathsDrawn(chosen) : [];
  const tracing = traced.length > 0;
  return (
    <Card>
      <Stack direction="row" justify="space-between">
        <AppText variant="caption" tone="muted">{tracing ? `${PATH_CHART_LABEL}, rep ${chosen!.number}` : CHART_LABEL}</AppText>
        <AppText variant="caption" tone="muted">{tracing ? '' : `0 to ${clipSeconds(end)}`}</AppText>
      </Stack>
      <View
        accessible
        accessibilityLabel={chartSpokenLabel(result, selected, tracing)}
        onLayout={(event) => setWidth(Math.max(1, event.nativeEvent.layout.width))}
      >
        <Svg width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
          {chosen ? (
            <Rect x={x(chosen.startMs)} y={0} width={x(chosen.endMs) - x(chosen.startMs)} height={BASELINE} fill={theme.colors.brandSurface} />
          ) : null}
          <Line x1={0} y1={BASELINE} x2={width} y2={BASELINE} stroke={theme.colors.grid} strokeWidth={1} />
          {segments.map((points, segment) => (
            <Polyline key={segment} points={points.join(' ')} fill="none" stroke={theme.colors.brand} strokeOpacity={tracing ? 0.25 : 1} strokeWidth={2.5} strokeLinecap="round" />
          ))}
          {tracing ? <RepPathTrace key={chosen!.number} paths={traced} width={width} height={BASELINE} /> : null}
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
