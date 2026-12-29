import { failureLine } from '../../../core/sync/clock';
import { memo, useMemo } from 'react';
import { hrChartDomain } from '@trainingai/shared/health/hr-smoothing';
import {
  clockSkipOnDay,
  dateStrMidnightInTz,
  wallClockMinuteReader,
} from '@trainingai/shared/date-utils';
import { bedtimeToMinuteWindow } from '@trainingai/shared/health/hr-sleep-band';
import { noHrDataCopy } from '@trainingai/shared/health/hr-source-copy';
import { stressRuns } from '@trainingai/shared/health/stress-day-line';
import { HealthResourceHeader } from './HealthResourceHeader';
import { AppText, Card, Legend, LineChart } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { scaleAlpha } from '../../../shared/theme/alpha';
import { hrDayChartColors } from '../../../shared/theme/tokens';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { daySessionsSpec } from '../../workouts/data/models';
import { useHealthClock, useHealthSleep } from '../data/HealthDataProvider';
import {
  hrDayBuckets,
  hrEstimatedPoints,
  hrTracePoints,
  hrWorkoutLabel,
  hrWorkoutWindows,
} from '../data/hr-trace';
import { hrSpec, stressSpec } from '../data/models';
// hr-day-chart.tsx windowDefs: the sleep window is drawn at 14%, the workout window at 22%.
const HR_SLEEP_BAND_OPACITY = 0.14;
const HR_WORKOUT_BAND_OPACITY = 0.22;
// Module constants, so the memoised chart sees the same props every render.
const DAY_X_DOMAIN = [0, 1440] as const;
const DAY_AXIS_LABELS = ['12am', '6am', '12pm', '6pm', '12am'];
function HrDayCardImpl({
  embedded = false,
  color,
  title = 'Heart rate · Today',
  showEstimated = false,
  emptyText,
}: {
  embedded?: boolean;
  color?: string;
  title?: string;
  /** Bridge gaps of 20 to 120 minutes with a dashed "Estimated" line: Home's card only, as in the current app. */
  showEstimated?: boolean;
  /** What the card says when the day has no readings, in place of the shared one-liner (Body). */
  emptyText?: string;
} = {}) {
  const { today, timezone } = useHealthClock();
  const sleep = useHealthSleep();
  const { theme } = useTheme();
  const state = useWorkoutResource(hrSpec(today));
  const stress = useWorkoutResource(stressSpec(today));
  const workouts = useWorkoutResource(daySessionsSpec(today));
  // The day's geometry is rebuilt only when the day, the readings, the workouts or the stress series
  // change, not on every render: 17,280 readings cost milliseconds each time on a phone (#4790).
  const clock = useMemo(() => {
    const midnight = dateStrMidnightInTz(today, timezone).getTime();
    // Wall-clock minutes of the day, so the axis is the clock face on a 23- or 25-hour day too (#3445).
    const wallMinute = wallClockMinuteReader(midnight, timezone);
    return {
      midnight,
      wallMinute,
      skip: clockSkipOnDay(midnight, timezone),
      minute: (at: string | number) => wallMinute(typeof at === 'string' ? Date.parse(at) : at),
    };
  }, [today, timezone]);
  const readings = useMemo(() => state.data?.readings ?? [], [state.data?.readings]);
  const { buckets, points } = useMemo(() => {
    const buckets = hrDayBuckets(readings, clock.midnight, timezone);
    return { buckets, points: hrTracePoints(buckets, clock.skip) };
  }, [readings, clock, timezone]);
  const night = sleep.find((n) => n.date === today);
  const sleepStart = night?.sleepStart;
  const sleepEnd = night?.sleepEnd;
  const storedWindow = state.data?.sleep;
  const sleepWindow = useMemo(
    () =>
      storedWindow ??
      (sleepStart && sleepEnd
        ? bedtimeToMinuteWindow(new Date(sleepStart), new Date(sleepEnd), today, timezone)
        : null),
    [storedWindow, sleepStart, sleepEnd, today, timezone],
  );
  const sleepColor = theme.tones.sleep.foreground;
  const sessions = workouts.data?.sessions;
  const bands = useMemo(
    () => [
      ...(sleepWindow
        ? [
            {
              from: sleepWindow.startMin,
              to: sleepWindow.endMin,
              label: 'Sleep',
              color: sleepColor,
              opacity: HR_SLEEP_BAND_OPACITY,
            },
          ]
        : []),
      ...hrWorkoutWindows(sessions ?? [], clock.wallMinute).map((window) => ({
        ...window,
        label: hrWorkoutLabel(window.name),
        color: hrDayChartColors.workoutBand,
        opacity: HR_WORKOUT_BAND_OPACITY,
      })),
    ],
    [sleepWindow, sleepColor, sessions, clock],
  );
  // Negated, so stress points up as on "When the day ran stressed" (#3935).
  const stressSeries = stress.data?.series;
  const stressPoints = useMemo(
    () =>
      stressRuns(stressSeries ?? []).flatMap((run, i) => [
        ...(i ? [{ x: clock.minute(run[0].t) - 1, value: null }] : []),
        ...run.map((p) => ({ x: clock.minute(p.t), value: 0 - p.level })),
      ]),
    [stressSeries, clock],
  );
  const estimated = useMemo(
    () => (showEstimated ? hrEstimatedPoints(buckets, clock.skip) : []),
    [showEstimated, buckets, clock],
  );
  const estimatedColor = scaleAlpha(
    theme.mode === 'dark' ? hrDayChartColors.estimated.dark : hrDayChartColors.estimated.light,
    0.6,
  );
  const recoveryColor = theme.tones.recovery.foreground;
  const series = useMemo(
    () => [
      ...(estimated.length
        ? [{ label: 'Estimated', color: estimatedColor, dashed: true, points: estimated }]
        : []),
      ...(stressPoints.length
        ? [
            {
              label: 'Estimated stress',
              color: recoveryColor,
              domain: [-1, 1] as const,
              points: stressPoints,
            },
          ]
        : []),
    ],
    [estimated, estimatedColor, stressPoints, recoveryColor],
  );
  // Fitted to the day with 10 bpm of headroom either side, as the current app's chart is.
  const domain = useMemo(() => hrChartDomain(buckets.map((p) => p.y)), [buckets]);
  // With nothing to draw the card is a heading and one line, as the current app's is: no plot box,
  // legend or footnote. The tall plot returns once readings arrive (Home needs two for a line).
  const waiting = state.loading && !state.data;
  const failed = state.error && !state.data;
  if (embedded && readings.length < 2) {
    return (
      <AppText variant="caption" tone="muted">
        {waiting ? ' ' : failed ? failureLine(state.error, 'Couldn’t load heart rate') : 'No heart-rate data today'}
      </AppText>
    );
  }
  if (!embedded && readings.length === 0) {
    return (
      <Card>
        <HealthResourceHeader
          title={title}
          state={state}
          refresh={state.refresh}
        />
        <AppText variant="caption" tone="muted">
          {waiting ? ' ' : failed ? failureLine(state.error, 'Couldn’t load today’s heart rate') : (emptyText ?? noHrDataCopy(null, 'day'))}
        </AppText>
      </Card>
    );
  }
  const lineColor = color === 'transparent' ? undefined : color;
  // hr-day-chart.tsx: with no card colour the line is neutral, white at 75% on dark, slate at 70% on light.
  const hrColor =
    lineColor ?? scaleAlpha(theme.colors.text, theme.mode === 'dark' ? 0.75 : 0.7);
  const workoutBands = bands.filter((b) => b.label !== 'Sleep');
  // The legend names what the chart draws, as the current app's does; it carries no source chips.
  const legend = [
    ...(sleepWindow ? [{ label: 'Sleep', color: theme.tones.sleep.foreground }] : []),
    ...[...new Set(workoutBands.map((b) => b.label))].map((label) => ({
      label,
      color: hrDayChartColors.workoutBand,
    })),
    { label: 'Heart rate', color: hrColor },
    ...(stressPoints.length
      ? [{ label: 'Stress (−1 to +1)', color: theme.tones.recovery.foreground }]
      : []),
    ...(estimated.length ? [{ label: 'Estimated', color: estimatedColor }] : []),
  ];
  return (
    <Card
      padded={!embedded}
      style={embedded ? { borderWidth: 0, backgroundColor: 'transparent' } : undefined}
    >
      {!embedded && (
        <HealthResourceHeader
          title={title}
          state={state}
          refresh={state.refresh}
        />
      )}
      <LineChart
        color={hrColor}
        points={points}
        xDomain={DAY_X_DOMAIN}
        domain={domain}
        axisLabels={DAY_AXIS_LABELS}
        readable
        gridlines
        yAxis
        dots="none"
        height={theme.sizes.hrChartHeight}
        tickCount={4}
        boundedAxis
        label="24h heart rate in bpm"
        tone="heart"
        bands={bands}
        interactive={!embedded}
        series={series}
      />
      <Legend items={legend} />
      {!embedded && (
        <AppText variant="finePrint" tone="muted">
          Averaged in 10-minute buckets. Gaps mean no recording.
        </AppText>
      )}
    </Card>
  );
}
export const HrDayCard = memo(HrDayCardImpl);
