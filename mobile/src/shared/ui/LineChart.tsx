import { memo, useId, useMemo, useState } from 'react';
import { View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  Polygon,
  Polyline,
  Rect,
  Line,
  Stop,
} from 'react-native-svg';
import { AppText } from './AppText';
import { lineChartSpokenLabel } from './chart-spoken';
import { Stack } from './Stack';
import { ChartGuides, YAxisLabels, yAxisColumnWidth } from './ChartGuides';
import {
  drawableTarget,
  guideSummary,
  includeTarget,
  dotMask,
  lastReadingIndex,
  lineSegments,
  isPointAlignedAxis,
  axisLabelBox,
  chartPadY,
  chartViewBoxHeight,
  niceScale,
  type GapMode,
  meetBox,
  pointCentreX,
  niceTicks,
  boundedTicks,
  smoothPath,
  isDenseAxis,
  FADE_FILL_OPACITY,
  tickLabels,
  type ChartTarget,
} from './chartScale';
import { formatFixed } from '@trainingai/shared/format/number';
import { WEB_TREND_Y_AXIS } from '@trainingai/shared/ui/nice-ticks';
import { useTheme } from '../theme/ThemeProvider';
import type { Tone } from '../theme/theme';

// Opt-in readability props (all off by default, so existing screens do not change):
//   readable   12 px full-contrast labels instead of 10 px muted ones
//   gridlines  faint horizontal lines at round values of the plotted range
//   yAxis      value labels in a column left of the plot (implies gridlines)
//   target     { value, label } dashed goal line; widens the range, also when `domain` is passed
//   niceBounds scale the axis out to its round gridline values, so the lowest gridline is the bottom
//              of the plot and the highest the top, as the current app's chart.js cards draw it
//   stretch    x spans the full width and the shape stretches to the box, like the current app's
//              responsive Sparkline (Strength Trend); no side inset, so the line meets both edges
// Weekday labels: pass `axisLabels` with one label per point and '' for the ones to skip; each
// non-blank label is centred under its own point. Any other length is spread across the row.
const AXIS_LABEL_WIDTH = 48;
function LineChartImpl({
  points,
  label,
  unit,
  showLabels = true,
  fill = false,
  height,
  tone = 'brand',
  domain,
  xDomain,
  bands = [],
  boundedAxis = false,
  endGridlines = false,
  series = [],
  markers = [],
  interactive = false,
  onSelect,
  onRelease,
  axisLabels,
  color: accent,
  fillColor,
  fadeFill = false,
  readable = false,
  gridlines = false,
  yAxis = false,
  target: targetProp,
  dots = 'all',
  gaps = 'break',
  compactAxisLabels = false,
  denseAxis: denseProp = false,
  tickCount,
  dotRadius = 3,
  niceBounds = false,
  stretch = false,
  smooth = false,
  tension,
  zone,
  areas = [],
  strip = [],
}: {
  points: readonly { label: string; value: number | null; x?: number }[];
  label: string;
  /** The unit spoken after each value ("bpm"); not drawn. */
  unit?: string;
  showLabels?: boolean;
  fill?: boolean;
  height?: number;
  tone?: Tone;
  domain?: readonly [number, number];
  xDomain?: readonly [number, number];
  bands?: readonly { from: number; to: number; label: string; color: string; opacity?: number }[];
  /** With a fixed `domain`: label both ends of it, as chart.js does with `min` and `max` set. */
  boundedAxis?: boolean;
  /** With a fixed `domain`: exactly two labelled gridlines, its two ends, to one decimal (the weight cards). */
  endGridlines?: boolean;
  series?: readonly {
    label: string;
    color: string;
    points: readonly { x: number; value: number | null }[];
    domain?: readonly [number, number];
    dashed?: boolean;
  }[];
  markers?: readonly { x: number; label: string; color: string }[];
  interactive?: boolean;
  // Told the x of the point a tap selects, so a screen can follow it elsewhere (the route map's
  // marker, #2845).
  onSelect?: (x: number) => void;
  // Told when the touch ends or is taken over, so the marker a tap placed can be cleared.
  onRelease?: () => void;
  axisLabels?: readonly string[];
  color?: string;
  fillColor?: string;
  /** The area under the line fades from the line's colour to transparent (the web Sparkline's `fill`). */
  fadeFill?: boolean;
  readable?: boolean;
  gridlines?: boolean;
  yAxis?: boolean;
  target?: ChartTarget;
  dots?: 'all' | 'isolated' | 'none';
  /** 'break' (default) leaves a gap where a day has no reading; 'connect' draws the line across it. */
  gaps?: GapMode;
  compactAxisLabels?: boolean;
  /** Take the dense axis style (9 px ticks, at most four y ticks) although few labels are drawn: a dated fortnight. */
  denseAxis?: boolean;
  /** About how many gridlines / y labels to aim for on a fixed domain; 3 unless a chart asks for more. */
  tickCount?: number;
  /** Radius of a reading's dot in viewBox units; the newest reading of a connected line is larger. */
  dotRadius?: number;
  niceBounds?: boolean;
  stretch?: boolean;
  /** Curve the line through its readings (chart.js tension 0.4), as the current app's 14-day charts do. */
  smooth?: boolean;
  /** Curve the line at this chart.js tension (the week-in-review sparklines use 0.3); implies `smooth`. */
  tension?: number;
  /** A shaded horizontal band between two values, each edge a gridline named in a left column. */
  zone?: { from: number; to: number; fromLabel: string; toLabel: string };
  /** Filled polygons in data coordinates on the main scale (the stress chart's elevated stretches). */
  areas?: readonly { color: string; points: readonly { x: number; value: number }[] }[];
  /** A thin strip under the plot marking x spans (the stress chart's moving / asleep), clipped to the x range. */
  strip?: readonly { from: number; to: number; color: string }[];
}) {
  const { theme } = useTheme();
  const gradientId = useId().replace(/:/g, '');
  const [selection, setSelection] = useState<number | null>(null);
  const [width, setWidth] = useState(1);
  const labelVariant = readable ? 'caption' : 'micro';
  const labelTone = readable ? 'text' : 'muted';
  // Three-letter weekdays do not fit 14 columns at the readable size, so the x axis can drop to 10 px.
  // A label on every day of a fortnight does not fit at 12 px either, so a dense axis takes the
  // current app's 9 px ticks whether or not the caller asked.
  const denseAxis = isDenseAxis(axisLabels, denseProp);
  const axisVariant = compactAxisLabels || denseAxis ? 'axisTick' : labelVariant;
  const plotHeight = height ?? theme.sizes.chartHeight;
  const target = drawableTarget(targetProp);
  const curve = tension ?? (smooth ? 0.4 : undefined);
  const guides = gridlines || yAxis || zone !== undefined || target !== undefined;
  // Built once per data change: a heart-rate trace is thousands of points.
  const spokenLabel = useMemo(() => lineChartSpokenLabel(label, points, unit), [label, points, unit]);
  // The parts that depend only on the data are rebuilt when it changes, not on every render.
  const valid = useMemo(
    () =>
      points.filter(
        (point): point is typeof point & { value: number } =>
          point.value !== null && Number.isFinite(point.value),
      ),
    [points],
  );
  const all = useMemo(
    () => [
      ...valid.map((point) => point.value),
      ...series
        .filter((s) => !s.domain)
        .flatMap((s) => s.points.flatMap((p) => (p.value != null ? [p.value] : []))),
    ],
    [valid, series],
  );
  const xs = useMemo(() => points.map((point, index) => point.x ?? index), [points]);
  if (!valid.length) {
    return (
      <View
        style={{
          height:
            (height ?? theme.sizes.chartHeight) +
            (showLabels ? theme.typography[labelVariant].lineHeight! : 0) +
            (interactive ? theme.sizes.touchTarget : 0),
          justifyContent: 'center',
        }}
      >
        <AppText variant="caption" tone="muted">
          No recorded data yet
        </AppText>
      </View>
    );
  }
  const [dataMin, dataMax] = includeTarget(
    domain?.[0] ?? Math.min(...all),
    domain?.[1] ?? Math.max(...all),
    target,
  );
  // A caller-fixed domain is kept as given; only a data-derived one is widened to round values.
  // A dense (14-day) chart takes the current app's trend-card y axis: at most four round ticks, the
  // plot scaled out to them.
  const webAxis = denseAxis && (gridlines || yAxis);
  const scale =
    (niceBounds || webAxis) && !domain
      ? niceScale(dataMin, dataMax, webAxis ? WEB_TREND_Y_AXIS.maxTicks : undefined)
      : null;
  const min = scale?.min ?? dataMin;
  const max = scale?.max ?? dataMax;
  // The viewBox x of the first and last point: inset 12 each side, or the full width when stretched.
  const xLo = stretch ? 0 : 12;
  const xSpan = stretch ? 320 : 296;
  const xMin = xDomain?.[0] ?? Math.min(...xs);
  const xMax = xDomain?.[1] ?? Math.max(...xs);
  const ends = endGridlines && domain !== undefined;
  const ticks = gridlines || yAxis ? (ends
      ? [min, max]
      : scale
      ? scale.ticks
      : boundedAxis && domain
        ? boundedTicks(min, max, tickCount)
        : niceTicks(min, max, tickCount)) : [];
  const tickTexts = ends ? ticks.map((tick) => formatFixed(tick, 1)) : tickLabels(ticks);
  // The plot sits right of the y-axis column; overlays are absolute so the Svg and the touch
  // responder below keep their existing layout (locationX is relative to the root View).
  const zoneTicks = zone ? [zone.from, zone.to] : [];
  const zoneTexts = zone ? [zone.fromLabel, zone.toLabel] : [];
  const leftInset = zone
    ? yAxisColumnWidth(zoneTexts)
    : yAxis
      ? yAxisColumnWidth(tickTexts, webAxis)
      : 0;
  const plotWidth = Math.max(1, width - leftInset);
  // The viewBox is as tall as the box, so a taller chart fills it instead of being letterboxed.
  // A stretched chart keeps the 320:90 box, which it stretches to fit.
  const vbHeight = stretch ? 90 : chartViewBoxHeight(plotWidth, plotHeight);
  const padY = stretch ? 12 : chartPadY(vbHeight);
  const xx = (x: number) => (xMin === xMax ? 160 : xLo + ((x - xMin) / (xMax - xMin)) * xSpan);
  const yy = (v: number, bounds: readonly [number, number] = [min, max]) =>
    bounds[0] === bounds[1]
      ? vbHeight / 2
      : vbHeight - padY - ((v - bounds[0]) / (bounds[1] - bounds[0])) * (vbHeight - 2 * padY);
  const coords = points.map((point, index) =>
    point.value === null || !Number.isFinite(point.value)
      ? null
      : { x: xx(xs[index]), y: yy(point.value) },
  );
  const segments = lineSegments(coords, gaps);
  // The area fills down to the bottom of the plot: the lowest gridline when the axis is scaled to
  // its ticks, else the edge of the box.
  const floorY = scale ? yy(min) : vbHeight;
  const color = accent ?? theme.tones[tone].foreground;
  const areaFill = fadeFill ? `url(#${gradientId})` : (fillColor ?? theme.tones[tone].background);
  const readings = coords.map((point) => (point ? 1 : null));
  const showDot = dotMask(readings, dots);
  // A connected line has no gaps to explain, so its newest reading is the one dot made larger.
  const endIndex = gaps === 'connect' ? lastReadingIndex(readings) : -1;
  // Pixel y of a value on the main scale, matching how the Svg is fitted into its box.
  const box = meetBox(plotWidth, plotHeight, 320, vbHeight);
  const toY = (v: number) =>
    stretch ? (plotHeight / vbHeight) * yy(v) : box.offsetY + box.scale * yy(v);
  return (
    <View
      onStartShouldSetResponder={() => interactive}
      onResponderGrant={(event) => {
        const x =
          xMin +
          Math.max(
            0,
            Math.min(
              1,
              (((event.nativeEvent.locationX - leftInset) / plotWidth) * 320 - xLo) / xSpan,
            ),
          ) *
            (xMax - xMin);
        const selected =
          valid.reduce(
            (closest, p) =>
              Math.abs((p.x ?? points.indexOf(p)) - x) <
              Math.abs((closest.x ?? points.indexOf(closest)) - x)
                ? p
                : closest,
            valid[0],
          ).x ?? Math.round(x);
        setSelection(selected);
        onSelect?.(selected);
      }}
      onResponderRelease={() => onRelease?.()}
      onResponderTerminate={() => onRelease?.()}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessible
      accessibilityLabel={`${spokenLabel}${guides ? guideSummary(min, max, target) : ''}`}
    >
      {(yAxis || zone) && width <= 1 ? (
        // Held until measured: before layout the plot would be 1 px wide.
        <View style={{ height: plotHeight }} />
      ) : (
        <Svg
          viewBox={`0 0 320 ${vbHeight}`}
          width={leftInset ? plotWidth : '100%'}
          height={plotHeight}
          preserveAspectRatio={stretch ? 'none' : undefined}
          style={leftInset ? { marginLeft: leftInset } : undefined}
          pointerEvents="none"
        >
          {zone && (
            <Rect
              x={0}
              y={yy(zone.to)}
              width={320}
              height={Math.max(0, yy(zone.from) - yy(zone.to))}
              fill={theme.tones.brand.background}
            />
          )}
          {bands.map((band, index) => (
            <Rect
              key={`band${index}`}
              x={xx(Math.max(xMin, band.from))}
              y={0}
              width={Math.max(0, xx(Math.min(xMax, band.to)) - xx(Math.max(xMin, band.from)))}
              height={vbHeight}
              fill={band.color}
              opacity={band.opacity ?? 0.15}
            />
          ))}
          {markers.map((marker, index) => (
            <Line
              key={`marker${index}`}
              x1={xx(marker.x)}
              x2={xx(marker.x)}
              y1={0}
              y2={vbHeight}
              stroke={marker.color}
              strokeDasharray="3 3"
            />
          ))}
          {areas.map((area, index) => (
            <Polygon
              key={`area${index}`}
              points={area.points.map((p) => `${xx(p.x)},${yy(p.value)}`).join(' ')}
              fill={area.color}
            />
          ))}
          {series.flatMap((s, index) => {
            const segments: { x: number; y: number }[][] = [[]];
            for (const p of s.points) {
              if (p.value != null && Number.isFinite(p.value)) {
                segments.at(-1)!.push({ x: xx(p.x), y: yy(p.value, s.domain) });
              } else if (segments.at(-1)!.length) {
                segments.push([]);
              }
            }
            return segments
              .filter((segment) => segment.length > 1)
              .map((segment, j) => (
                <Polyline
                  key={`series${index}-${j}`}
                  points={segment.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={1.5}
                  strokeDasharray={s.dashed ? '4 3' : undefined}
                />
              ));
          })}
          {fill && fadeFill && (
            <Defs>
              <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={fillColor ?? color} stopOpacity={FADE_FILL_OPACITY[0]} />
                <Stop offset="1" stopColor={fillColor ?? color} stopOpacity={FADE_FILL_OPACITY[1]} />
              </LinearGradient>
            </Defs>
          )}
          {segments
            .filter((segment) => segment.length > 1)
            .map((segment, index) =>
              fill ? (
                curve !== undefined ? (
                  <Path
                    key={'fill' + index}
                    d={`M${segment[0].x},${floorY} L${smoothPath(segment, curve).slice(1)} L${segment.at(-1)!.x},${floorY} Z`}
                    fill={areaFill}
                  />
                ) : (
                  <Polygon
                    key={'fill' + index}
                    points={`${segment[0].x},${floorY} ${segment.map((point) => `${point.x},${point.y}`).join(' ')} ${segment.at(-1)!.x},${floorY}`}
                    fill={areaFill}
                  />
                )
              ) : null,
            )}
          {segments
            .filter((segment) => segment.length > 1)
            .map((segment, index) =>
              curve !== undefined ? (
                <Path
                  key={index}
                  d={smoothPath(segment, curve)}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                />
              ) : (
                <Polyline
                  key={index}
                  points={segment.map((point) => `${point.x},${point.y}`).join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                />
              ),
            )}
          {coords.map(
            (point, index) =>
              point &&
              showDot[index] && <Circle
                  key={index}
                  cx={point.x}
                  cy={point.y}
                  r={index === endIndex ? dotRadius * 1.5 : dotRadius}
                  fill={color}
                />,
          )}
        </Svg>
      )}
      {guides && width > 1 && (
        <>
          <ChartGuides
            height={plotHeight}
            left={leftInset}
            gridYs={(zone ? [...ticks, ...zoneTicks] : ticks).map(toY)}
            target={target ? { y: toY(target.value), label: target.label } : undefined}
          />
          {(yAxis || zone) && (
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0 }}>
              <YAxisLabels
                height={plotHeight}
                compact={webAxis}
                items={
                  zone
                    ? zoneTicks.map((t, i) => ({ y: toY(t), text: zoneTexts[i] }))
                    : ticks.map((t, i) => ({ y: toY(t), text: tickTexts[i] }))
                }
              />
            </View>
          )}
        </>
      )}
      {strip.length > 0 && width > 1 && (
        <Svg
          viewBox="0 0 320 1"
          width={leftInset ? plotWidth : '100%'}
          height={theme.spacing.xs}
          preserveAspectRatio="none"
          style={{ marginLeft: leftInset || undefined, marginTop: theme.spacing.xs }}
          pointerEvents="none"
        >
          <Rect x={0} y={0} width={320} height={1} fill={theme.colors.raised} />
          {strip.map((span, index) => {
            const from = xx(Math.max(xMin, span.from));
            const to = xx(Math.min(xMax, span.to));
            return to > from ? (
              <Rect key={`strip${index}`} x={from} y={0} width={to - from} height={1} fill={span.color} />
            ) : null;
          })}
        </Svg>
      )}
      {interactive && (
        <View style={{ height: theme.sizes.touchTarget, justifyContent: 'center' }}>
          <AppText variant={labelVariant} tone={labelTone}>
            {selection === null
              ? 'Tap the chart to inspect a reading'
              : (() => {
                  const p = valid.find((p) => (p.x ?? points.indexOf(p)) === selection) ?? valid[0];
                  return [
                    `${p.label}: ${p.value}`,
                    ...bands
                      .filter((b) => selection >= b.from && selection <= b.to)
                      .map((b) => b.label),
                  ].join(' · ');
                })()}
          </AppText>
        </View>
      )}
      {showLabels &&
        (axisLabels && isPointAlignedAxis(axisLabels.length, points.length, axisLabels) ? (
          <View style={{ height: theme.typography[axisVariant].lineHeight, width: '100%' }}>
            {axisLabels.map((text, index) =>
              text === '' ? null : (
                <View
                  key={index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    width: AXIS_LABEL_WIDTH,
                    ...axisLabelBox(
                      pointCentreX(xs[index], xMin, xMax, plotWidth, plotHeight, leftInset, stretch),
                      AXIS_LABEL_WIDTH,
                      width,
                    ),
                  }}
                >
                  <AppText variant={axisVariant} tone={labelTone} numberOfLines={1}>
                    {text}
                  </AppText>
                </View>
              ),
            )}
          </View>
        ) : (
          <Stack
            direction="row"
            justify="space-between"
            style={leftInset ? { paddingLeft: leftInset } : undefined}
          >
            {(axisLabels ?? [valid[0].label, valid.at(-1)!.label]).map((label, index) => (
              <AppText key={index} variant={axisVariant} tone={labelTone}>
                {label}
              </AppText>
            ))}
          </Stack>
        ))}
    </View>
  );
}

// Pure in its props, so a parent that re-renders with the same data does not redraw the plot (#4790).
export const LineChart = memo(LineChartImpl);
