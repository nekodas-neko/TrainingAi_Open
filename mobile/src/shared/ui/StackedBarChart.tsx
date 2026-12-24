import Svg, { Rect } from 'react-native-svg';
import { useState } from 'react';
import { PixelRatio, View } from 'react-native';
import { AppText } from './AppText';
import { Stack } from './Stack';
import { ChartGuides, YAxisLabels } from './ChartGuides';
import {
  drawableTarget,
  guideSummary,
  includeTarget,
  coverTicks,
  niceTicks,
  thinnedAxis,
  tickLabels,
  yPixel,
  type ChartTarget,
} from './chartScale';
import { useTheme } from '../theme/ThemeProvider';
import { textScale } from '../theme/text-scale';
// Opt-in readability props (all off by default, so existing screens do not change):
//   readable   12 px full-contrast bar labels instead of 10 px muted ones
//   gridlines  faint horizontal lines at round totals
//   yAxis      value labels in a column left of the bars (implies gridlines)
//   target     { value, label } dashed goal line on the stack total; the scale grows to include it
//   compactAxisLabels  the current app's 9 px chart.js ticks under the bars
//   thinAxis   for more bars than labels fit under: every few, each at its full width (#5134)
// Any of gridlines / yAxis / target also draws the stacks on one exact linear scale.
// Weekday labels: set each bar's `label`, e.g. formatDateDisplay(date, 'weekday'). A label that still
// does not fit its column shrinks (to 70%) rather than being cut to "09-…" (#2934).
export function StackedBarChart({
  label,
  unit,
  bars,
  readable = false,
  gridlines = false,
  yAxis = false,
  target: targetProp,
  tickCount,
  height,
  compactAxisLabels = false,
  thinAxis = false,
}: {
  readable?: boolean;
  compactAxisLabels?: boolean;
  thinAxis?: boolean;
  gridlines?: boolean;
  yAxis?: boolean;
  target?: ChartTarget;
  /**
   * About how many gridlines / y labels to aim for. A chart that passes it (the web's
   * `maxTicksLimit`) also gets its axis rounded up to the next label, as chart.js does; one that
   * does not keeps about three labels and the top at its tallest bar.
   */
  tickCount?: number;
  height?: number;
  label: string;
  unit: string;
  bars: readonly {
    label: string;
    segments: readonly { label: string; value: number; color: string }[];
  }[];
}) {
  const { theme } = useTheme();
  const maximum = Math.max(
    1,
    ...bars.map((bar) => bar.segments.reduce((sum, part) => sum + part.value, 0)),
  );
  const target = drawableTarget(targetProp);
  const guides = gridlines || yAxis || target !== undefined;
  const plotHeight = height ?? theme.sizes.chartHeight;
  const wanted = guides ? includeTarget(0, maximum, target)[1] : maximum;
  const ticks =
    gridlines || yAxis ? tickCount === undefined
      ? niceTicks(0, wanted)
      : coverTicks(niceTicks(0, wanted, tickCount), wanted) : [];
  const top = ticks.length ? Math.max(wanted, ticks[ticks.length - 1]) : wanted;
  const tickTexts = tickLabels(ticks);
  const toY = (v: number) => yPixel(v, 0, top, plotHeight);
  const row = (
    <Stack
      direction="row"
      gap="xxs"
      align="flex-start"
      accessibilityLabel={guides ? label + guideSummary(0, top, target) : label}
      style={guides ? { flex: 1 } : undefined}
    >
      {bars.map((bar) => {
        let y = guides ? plotHeight : 90;
        return (
          <View
            key={bar.label}
            accessibilityLabel={`${bar.label}: ${bar.segments.length ? bar.segments.map((part) => `${part.label} ${part.value.toFixed(1)} ${unit}`).join('; ') : 'not recorded'}`}
            style={{ flex: 1, minWidth: 0 }}
          >
            <Svg
              viewBox={guides ? `0 0 20 ${plotHeight}` : '0 0 20 96'}
              width="100%"
              height={plotHeight}
              preserveAspectRatio={guides ? 'none' : undefined}
            >
              {bar.segments.map((part) => {
                const height = guides
                  ? (part.value / top) * plotHeight
                  : (part.value / maximum) * 84;
                y -= height;
                return (
                  <Rect key={part.label} x={2} y={y} width={16} height={height} fill={part.color} />
                );
              })}
            </Svg>
            {!thinAxis && (
              <AppText
                variant={
                  compactAxisLabels
                    ? 'axisTick'
                    : readable
                      ? 'caption'
                      : 'micro'
                }
                tone={readable ? 'text' : 'muted'}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                style={{ textAlign: 'center' }}
              >
                {bar.label}
              </AppText>
            )}
          </View>
        );
      })}
    </Stack>
  );
  const axis = thinAxis ? (
    <ThinnedAxis
      labels={bars.map((bar) => bar.label)}
      variant={compactAxisLabels ? 'axisTick' : readable ? 'caption' : 'micro'}
      tone={readable ? 'text' : 'muted'}
    />
  ) : null;
  if (!guides) {
    return axis ? (
      <View>
        {row}
        {axis}
      </View>
    ) : (
      row
    );
  }
  return (
    <View style={{ flexDirection: 'row' }}>
      {yAxis && (
        <YAxisLabels
          height={plotHeight}
          items={ticks.map((t, i) => ({ y: toY(t), text: tickTexts[i] }))}
        />
      )}
      <View style={{ flex: 1 }}>
        <ChartGuides part="grid" height={plotHeight} gridYs={gridlines || yAxis ? ticks.map(toY) : []} />
        {row}
        {axis}
        {target && (
          <ChartGuides part="target" height={plotHeight} target={{ y: toY(target.value), label: target.label }} />
        )}
      </View>
    </View>
  );
}

/** The thinned labels under the columns. The columns speak their own, so these are pictures. */
function ThinnedAxis({
  labels,
  variant,
  tone,
}: {
  labels: readonly string[];
  variant: 'axisTick' | 'caption' | 'micro';
  tone: 'text' | 'muted';
}) {
  const { theme } = useTheme();
  const [width, setWidth] = useState(0);
  const scale = textScale(PixelRatio.getFontScale());
  // About 7 px a character at caption size, as the y-axis column allows.
  const size = theme.typography[variant].fontSize! / theme.typography.caption.fontSize!;
  const boxWidth = Math.ceil(Math.max(0, ...labels.map((text) => text.length)) * 7 * size * scale) + 4;
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* Holds the row's height at any text size. */}
      <AppText variant={variant}> </AppText>
      {thinnedAxis(labels.length, width, theme.spacing.xxs, boxWidth).map((item) => (
        <View
          key={item.index}
          style={{ position: 'absolute', top: 0, left: item.left, width: boxWidth, alignItems: item.alignItems }}
        >
          <AppText variant={variant} tone={tone} numberOfLines={1}>
            {labels[item.index]}
          </AppText>
        </View>
      ))}
    </View>
  );
}
