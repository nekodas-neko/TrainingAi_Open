import { formatKg } from '@trainingai/shared/format/units';
import { dayScoreRows, dayScoresSettled } from '../data/day-scores';
import {
  TEMPERATURE_DEVIATION_LABEL,
  TEMPERATURE_DEVIATION_NOTE,
  formatTemperatureC,
  formatTemperatureDeviation,
  ouraTemperatureDeviationRow,
} from '@trainingai/shared/format/temperature-deviation';
import { useMemo, useState } from 'react';
import { PanResponder, View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import {
  shiftDateStr,
  weekStartForDay,
  formatDateDisplay,
  clockSkipOnDay,
  dateStrMidnightInTz,
} from '@trainingai/shared/date-utils';
import {
  AppText,
  Card,
  Grid,
  KeyValueGrid,
  LineChart,
  PageLayout,
  Stack,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { HistoryDay } from '../../workouts/screens/WorkoutHistoryScreen';
import { useLocalOnlyWorkouts } from '../../workouts/data/useWorkoutView';
import { hrTracePoints } from '../data/hr-trace';
import { useHealthClock } from '../data/HealthDataProvider';
import {
  energySpec,
  foodTimelineSpec,
  healthDaySpec,
  healthDaySchema,
  hrProfileSpec,
  displayFat,
  metricValue,
  stressSpec,
} from '../data/models';
import { HealthViewReady } from '../components/HealthViewReady';
import { SleepNight } from '../components/SleepNight';
import { StressDayCard } from '../components/StressDayCard';
import { ActivityDay } from '../components/ActivityDay';
import { EnergyDay } from '../components/EnergyDay';
export function HealthDayScreen({
  initialDate,
  onBack,
}: {
  initialDate: string;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const dayScoreColors = {
    Readiness: theme.colors.brand,
    HR: theme.tones.heart.foreground,
    Sleep: theme.tones.sleep.foreground,
    Activity: theme.tones.nutrition.foreground,
  };
  const { today } = useHealthClock();
  const [date, setDate] = useState(initialDate);
  const state = useWorkoutResource(healthDaySpec(date));
  // Parsed when the payload changes, not on every render (#4790).
  const data = useMemo(() => {
    const parsed = healthDaySchema.safeParse(state.data);
    return parsed.success ? parsed.data : null;
  }, [state.data]);
  const days = Array.from({ length: 7 }, (_, i) => shiftDateStr(weekStartForDay(date), i));
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > 25 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
        onPanResponderRelease: (_, gesture) => {
          if (Math.abs(gesture.dx) > 50) {
            setDate((previous) => {
              const next = shiftDateStr(previous, gesture.dx < 0 ? 1 : -1);
              return next <= today ? next : previous;
            });
          }
        },
      }),
    [today],
  );
  return (
    <PageLayout
      title={formatDateDisplay(date, 'weekday-date-long')}
      onBack={onBack}
      backLabel="Back to Health"
      actions={
        <StatusIndicator
          label="Day records"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      }
    >
      <Stack direction="row" gap="xs" style={{ paddingHorizontal: theme.spacing.lg }}>
        {days.map((day, i) => (
          <Pressable
            key={day}
            feedback="none"
            disabled={day > today}
            accessibilityRole="button"
            accessibilityLabel={formatDateDisplay(day, 'weekday-date-long')}
            accessibilityState={{ selected: day === date, disabled: day > today }}
            onPress={() => setDate(day)}
            style={{
              flex: 1,
              minHeight: theme.sizes.button,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: theme.radii.control,
              backgroundColor: day === date ? theme.colors.raised : 'transparent',
              borderWidth: 1,
              borderColor: day === date ? theme.off.dayEdge : 'transparent',
              opacity: day > today ? 0.3 : 1,
            }}
          >
            <AppText variant="micro" tone="muted">
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}
            </AppText>
            <AppText variant="label">{Number(day.slice(8))}</AppText>
          </Pressable>
        ))}
      </Stack>
      <View style={{ paddingHorizontal: theme.spacing.lg }}>
        <Grid columns={4}>
          {dayScoreRows(data, dayScoresSettled(state)).map((tile) => {
            return (
            <Stack key={tile.label} align="center">
              {tile.muted ? (
                <View style={{ minHeight: theme.typography.title.lineHeight, justifyContent: 'center' }}>
                  <AppText variant="label" tone="muted" numberOfLines={1}>
                    {tile.text}
                  </AppText>
                </View>
              ) : (
                <AppText variant="title" style={{ color: dayScoreColors[tile.label] }}>
                  {tile.text}
                </AppText>
              )}
              <AppText variant="micro" tone="muted">
                {tile.label}
              </AppText>
            </Stack>
            );
          })}
        </Grid>
      </View>
      <View style={{ flex: 1, paddingHorizontal: theme.spacing.lg }} {...swipe.panHandlers}>
        <TabPanel key={date} refreshing={state.refreshing} onRefresh={state.refresh}>
          <HealthViewReady
            view="day"
            requests={[
              healthDaySpec(date),
              energySpec(date),
              foodTimelineSpec(date),
              hrProfileSpec,
              ...(date <= today ? [stressSpec(date)] : []),
            ]}
          >
            <DayReadThrough date={date} />
          </HealthViewReady>
        </TabPanel>
      </View>
    </PageLayout>
  );
}
export function DayReadThrough({
  date,
  readOnly = false,
}: {
  date: string;
  readOnly?: boolean;
}) {
  const { today, timezone } = useHealthClock();
  const state = useWorkoutResource(healthDaySpec(date));
  const energy = useWorkoutResource(energySpec(date));
  // Parsed when the payload changes, not on every render (#4790).
  const data = useMemo(() => {
    const parsed = healthDaySchema.safeParse(state.data);
    return parsed.success ? parsed.data : null;
  }, [state.data]);
  const body = data?.bodyMeta;
  // A workout finished on this phone shows on its day before it uploads (#3880).
  const day = date.replace(/\//g, '-');
  const localWorkout = useLocalOnlyWorkouts().some((workout) => workout.date === day);
  if (!data) {
    return (
      <>
        <AppText tone="muted">
          The day's server records could not be loaded. Use the header to retry.
        </AppText>
        {localWorkout && <HistoryDay compact readOnly={readOnly} embedded date={date} />}
        <ActivityDay logs={[]} date={date} />
      </>
    );
  }
  const rows = body
    ? (
        [
          ['bodyFatCorrected', 'Body fat', '%'],
          ['skeletalMusclePct', 'Skeletal muscle', '%'],
          ['muscleMassKg', 'Muscle mass', 'kg'],
          ['bodyWaterPct', 'Body water', '%'],
          ['visceralFatIndex', 'Visceral fat', ''],
          ['boneMassKg', 'Bone mass', 'kg'],
          ['proteinPct', 'Protein', '%'],
          ['bmrKcal', 'BMR', 'kcal'],
          ['metabolicAge', 'Metabolic age', 'yr'],
          ['subcutaneousFatPct', 'Subcut. fat', '%'],
          ['fatFreeMassKg', 'Fat-free mass', 'kg'],
        ] as const
      ).flatMap(([key, label, unit]) => {
        const value = key === 'bodyFatCorrected' ? displayFat(body) : body[key];
        return value != null
          ? [
              {
                label,
                value: metricValue(value, unit, key === 'bmrKcal' ? 0 : 1),
              },
            ]
          : [];
      })
    : [];
  // Resting HR, HRV, SpO₂, steps and distance are not body composition, so they get their own card.
  const vitals = body
    ? (
        [
          ['restingHeartRate', 'Resting HR', 'bpm'],
          ['hrvMs', 'HRV', 'ms'],
          ['spo2Pct', 'SpO₂', '%'],
          ['steps', 'Steps', ''],
          ['distanceKm', 'Distance', 'km'],
        ] as const
      ).flatMap(([key, label, unit]) => {
        const value = body[key];
        return value != null
          ? [{ label, value: metricValue(value, unit, key === 'steps' ? 0 : 1) }]
          : [];
      })
    : [];
  // The trace is on wall-clock minutes (#3442); a spring-forward day's skipped hour is not a gap (#3445).
  const skip = clockSkipOnDay(dateStrMidnightInTz(date, timezone).getTime(), timezone);
  const points = hrTracePoints(
    data.hr.map((p) => ({ x: p.minute, y: p.bpm })),
    skip,
  );
  const tempDeviation = ouraTemperatureDeviationRow(data.bodyTemp);
  return (
    <>
      {(!!data.exercises.length || localWorkout) && (
        <HistoryDay
          compact
          readOnly={readOnly}
          embedded
          date={date}
          sessionEnergy={energy.data?.activeBreakdown?.workoutKcalBySession}
        />
      )}
      <ActivityDay logs={data.activityLogs} date={date} />
      <EnergyDay date={date} energy={energy.data} hr={data.hr} />
      {data.sleep && (
        <SleepNight
          compact
          // #4254: the day's stored night HRV, the HRV card's number, over the source's own average.
          night={{ ...data.sleep, date, overnightHrvMs: data.sleep.overnightHrvMs ?? data.bodyMeta?.hrvMs ?? null }}
        />
      )}
      {tempDeviation && (
        <Card>
          <KeyValueGrid
            rows={[
              {
                label: TEMPERATURE_DEVIATION_LABEL,
                value: tempDeviation.value,
              },
            ]}
          />
          <AppText variant="caption" tone="muted">
            {TEMPERATURE_DEVIATION_NOTE}
          </AppText>
        </Card>
      )}
      {data.bodyTemp?.meanC != null && (
        <Card>
          <KeyValueGrid
            rows={[
              { label: 'Body temp', value: formatTemperatureC(data.bodyTemp.meanC) },
              ...(data.bodyTemp.devC != null
                ? [{ label: 'vs usual', value: formatTemperatureDeviation(data.bodyTemp.devC) ?? '—' }]
                : []),
            ]}
          />
        </Card>
      )}
      {data.hr.length > 1 && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Heart rate through the day
          </AppText>
          <LineChart
            points={points}
            xDomain={[0, 1440]}
            axisLabels={['00:00', '12:00', '24:00']}
            label="Day heart rate"
            tone="heart"
          />
          <KeyValueGrid
            rows={[
              {
                label: 'Low',
                value: metricValue(Math.min(...data.hr.map((p) => p.bpm)), 'bpm'),
              },
              {
                label: 'High',
                value: metricValue(Math.max(...data.hr.map((p) => p.bpm)), 'bpm'),
              },
            ]}
          />
          <AppText variant="finePrint" tone="muted">
            15-minute averages
          </AppText>
        </Card>
      )}
      {body && (body.weightKg != null || rows.length > 0) && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Body composition
          </AppText>
          {body.weightKg != null && (
            <AppText variant="title">{formatKg(body.weightKg)}</AppText>
          )}
          <KeyValueGrid rows={rows} />
        </Card>
      )}
      {vitals.length > 0 && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Daily vitals
          </AppText>
          <KeyValueGrid rows={vitals} />
        </Card>
      )}
      {!data.exercises.length &&
        !localWorkout &&
        !data.activityLogs.length &&
        !body &&
        !data.sleep &&
        !data.hr.length && <AppText tone="muted">Nothing logged on this day.</AppText>}
      <StressDayCard date={date} enabled={date <= today} />
    </>
  );
}
