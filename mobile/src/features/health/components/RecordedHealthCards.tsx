import { View } from 'react-native';
import { HealthResourceHeader } from './HealthResourceHeader';
import { useState, memo } from 'react';
import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { computeHrZones } from '@trainingai/shared/health/hr-zones';
import { maxHrSourceNote } from '@trainingai/shared/health/hr-source-copy';
import { plural } from '@trainingai/shared/format/plural';
import {
  AppText,
  Card,
  Grid,
  Legend,
  MetricTile,
  ProgressBar,
  SegmentedControl,
  StackedBarChart,
  Stack,
  StableContent,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { ResourceStatus } from '../../workouts/components/ResourceStatus';
import { useHealthClock } from '../data/HealthDataProvider';
import { zoneSpec, sleepCorrelationSpec, hrProfileSpec, metricValue } from '../data/models';
import { isWithheld } from '../progressPresentation';
import { hrProfileTail, OBSERVED_MAX_LABEL } from '../data/hr-profile-line';
import { zoneLegend } from '../../activities/data/cardio-view';
import { timeInZoneRows, zoneCoverageNote, zoneWindowDays } from '../data/zone-rows';
import { HealthMetricCard } from './HealthMetricCard';

function TimeInZoneCardImpl() {
  const { theme } = useTheme();
  const { today } = useHealthClock();
  const [window, setWindow] = useState<'day' | 'week' | 'month'>('week');
  const length = window === 'day' ? 1 : window === 'week' ? 7 : 30;
  const state = useWorkoutResource(zoneSpec(shiftDateStr(today, 1 - length), today));
  // Every day of the window gets a position; the server returns only days with heart rate.
  const days = zoneWindowDays(today, length, state.data?.days ?? []);
  const zones = state.data ? computeHrZones(state.data.profile) : [];
  const sums = [0, 0, 0, 0, 0];
  for (const day of state.data?.days ?? []) {
    day.seconds.forEach((seconds, index) => {
      sums[index] += seconds;
    });
  }
  const rows = timeInZoneRows(zones, sums, theme.hrZoneColors);
  return (
    <Card>
      <HealthResourceHeader
        title={'Time in Zones'}
        state={state}
        refresh={state.refresh}
        trailing={
          <View style={{ width: theme.sizes.zonePeriodToggle }}>
            <SegmentedControl
              appearance="tabs"
              size="xs"
              label="Heart-rate zone period"
              options={[
                { label: 'Day', value: 'day' },
                { label: 'Week', value: 'week' },
                { label: 'Month', value: 'month' },
              ]}
              value={window}
              onChange={setWindow}
            />
          </View>
        }
      />

      {state.data?.profile.maxHrSource === 'cooper-blend' && (
        <AppText variant="caption" tone="muted">
          Zone boundaries use your Cooper test peak blended with your age estimate.
        </AppText>
      )}
      <StableContent loading={state.data === null && state.loading}>
        {state.data && state.data.hasHrSource !== false && (
          <StackedBarChart
            label="Recorded heart-rate zone minutes"
            unit="min"
            readable
            gridlines
            yAxis
            bars={days.map((day, index) => ({
              // Weekday names read at a glance; a month of bars would collide, so every
              // seventh bar carries its date and the rest stay blank.
              label:
                window === 'month'
                  ? index % 7 === 0
                    ? formatDateDisplay(day.day, 'short')
                    : ''
                  : formatDateDisplay(day.day, 'weekday'),
              segments: zones.map((zone, index) => ({
                label: zone.name,
                value: day.seconds[index] / 60,
                color: theme.hrZoneColors[index] ?? zone.color,
              })),
            }))}
          />
        )}
        {state.data && state.data.hasHrSource !== false && (
          <Legend items={zoneLegend(theme.hrZoneColors)} />
        )}
        {state.data && state.data.hasHrSource !== false && zoneCoverageNote(days) && (
          <AppText variant="caption" tone="muted">
            {zoneCoverageNote(days)}
          </AppText>
        )}
        {state.data?.hasHrSource === false ? (
          <AppText variant="caption" tone="muted">
            No heart-rate source recorded for this profile.
          </AppText>
        ) : (
          state.data &&
          rows.map((row) => (
            <Stack key={row.id}>
              <Stack direction="row" justify="space-between">
                <AppText variant="caption">
                  {row.name} · {row.range}
                </AppText>
                <AppText variant="caption">{metricValue(row.minutes, 'min')}</AppText>
              </Stack>
              <ProgressBar value={row.fraction} color={row.color} />
            </Stack>
          ))
        )}
      </StableContent>
    </Card>
  );
}
function SleepPerformanceCardImpl() {
  const state = useWorkoutResource(sleepCorrelationSpec);
  const withheld = isWithheld(state.data);
  if (state.data && !state.data.hasSufficientData) {
    return null;
  }
  return (
    <HealthMetricCard
      title="Sleep vs Performance"
      caption={state.data && !withheld ? '% change against your own baseline' : undefined}
      points={
        withheld
          ? undefined
          : state.data?.buckets.map((bucket) => ({
              label: `${bucket.label} (n=${bucket.count})`,
              value: bucket.avgPctChange,
            }))
      }
      chart={{ readable: true, gridlines: true, yAxis: true }}
      status={
        <ResourceStatus
          inline
          whenActive
          label="Sleep vs Performance"
          state={state}
          refresh={state.refresh}
        />
      }
    >
      {state.data && (
        <AppText variant="caption" tone="muted">
          {state.data.insight}
        </AppText>
      )}
    </HealthMetricCard>
  );
}
export function ObservedHeartCard() {
  const state = useWorkoutResource(hrProfileSpec);
  const { theme } = useTheme();
  const profile = state.data;
  const observed = profile?.observed;
  // Stand-in notices are amber in the current app: a number worth a second look, not an error.
  const warning = { color: theme.tones.checkin.foreground };
  const maxNote = maxHrSourceNote(
    profile?.workingMaxSource as Parameters<typeof maxHrSourceNote>[0],
  );
  const rejected = observed?.outOfBandRejected ?? 0;
  return (
    <Card>
      <HealthResourceHeader
        title="Heart-rate profile"
        icon="cardio"
        iconColor={theme.colors.text}
        caption="last 90 days"
        state={state}
        refresh={state.refresh}
      />

      {profile && observed && (
        <>
          <Grid columns={3}>
            <MetricTile
              label={OBSERVED_MAX_LABEL}
              emphasize
              value={metricValue(observed.max)}
              unit="bpm"
              stat
            />
            <MetricTile
              label="Average"
              value={metricValue(observed.avg)}
              unit="bpm"
              stat
            />
            <MetricTile
              label="Min"
              value={metricValue(observed.min)}
              unit="bpm"
              stat
            />
          </Grid>
          {/* observed-hr-card.tsx: border-t border-border pt-3 above the notes. */}
          <Stack
            gap="xs"
            style={{
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              paddingTop: theme.spacing.md,
            }}
          >
            <AppText variant="caption" tone="muted">
              Working max{' '}
              <AppText variant="caption">{metricValue(profile.workingMax, 'bpm')}</AppText> (
              {maxNote.label}). {hrProfileTail(profile)}
            </AppText>
            {maxNote.detail && (
              <AppText variant="caption" style={warning}>
                {maxNote.detail}
              </AppText>
            )}
            {!observed.isReliable && !maxNote.standIn && (
              <AppText variant="caption" style={warning}>
                Not enough monitored heart-rate data yet for a confident max — a few harder
                sessions with heart rate recorded will sharpen it. Using the age estimate for
                now.
              </AppText>
            )}
            {observed.isReliable &&
              observed.highestPlausible != null &&
              observed.max != null && (
                <AppText variant="caption" tone="muted">
                  Your max is a level you’ve reached repeatedly, not a one-off blip
                  {observed.highestPlausible > observed.max
                    ? ` — the single highest reading was ${observed.highestPlausible} bpm`
                    : ''}
                  .
                </AppText>
              )}
            {rejected > 0 && (
              <AppText variant="caption" style={warning}>
                {plural(rejected, 'reading was', 'readings were')} discarded as impossible
                (outside 30–220 bpm) — worth a look if that count keeps climbing.
              </AppText>
            )}
          </Stack>
        </>
      )}
    </Card>
  );
}
export const TimeInZoneCard = memo(TimeInZoneCardImpl);
export const SleepPerformanceCard = memo(SleepPerformanceCardImpl);
