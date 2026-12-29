import { useState } from 'react';
import { View } from 'react-native';
import { displayOneRmSeries } from '@trainingai/shared/1rm';
import { kgToLbs } from '@trainingai/shared/workout/units';
import { toAestDay } from '@trainingai/shared/date-utils';
import { isRmPlateau, projectRm } from '@trainingai/shared/health/strength-projection';
import {
  AppText,
  Badge,
  Card,
  IconButton,
  LineChart,
  ListRow,
  PageDots,
  Sheet,
  Stack,
} from '../../shared/ui';
import { useTheme } from '../../shared/theme/ThemeProvider';
import { failureLine } from '../../core/sync/clock.ts';
import { useWorkoutContext } from '../workouts/WorkoutProvider';
import { ResourceStatus } from '../workouts/components/ResourceStatus';
import { useWorkoutResource } from '../workouts/data/WorkoutDataProvider';
import { recordsSpec, strengthSpec, librarySpec } from '../workouts/data/models';
import { ExerciseHistory } from '../workouts/components/ExerciseHistory';
import { strengthChartAccessibility } from './strength-view';
import { oneRmTextIn } from '../workouts/logging/preferences';
import { useWeightUnitsByName } from '../workouts/logging/WorkoutJournalProvider';
import { gainColor } from '../health/progressPresentation';

const MAX_DOTS = 12;

// Drawn inside the Progress panel (trend) and the profile overview (records); it has no screen of
// its own.
export function StrengthScreen({ section }: { section: 'trend' | 'records' }) {
  const { timezone } = useWorkoutContext();
  const { theme } = useTheme();
  const strength = useWorkoutResource(strengthSpec);
  const records = useWorkoutResource(recordsSpec, section !== 'trend');
  const library = useWorkoutResource(librarySpec, section !== 'trend');
  const unitOfLift = useWeightUnitsByName();
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const exercises = strength.data?.exercises ?? [];
  const currentIndex = Math.min(index, Math.max(0, exercises.length - 1));
  const exercise = exercises[currentIndex];
  // A pound lift reads in pounds everywhere on the card, chart included (#4226).
  const unit = exercise ? unitOfLift(exercise.name) : 'kg';
  const pounds = unit === 'lb' && exercise?.exerciseType !== 'bodyweight';
  const values = exercise
    ? displayOneRmSeries(
        exercise.history.map((point) => point.rm),
        exercise.exerciseType,
      ).map((value) => (pounds ? kgToLbs(value) : value))
    : [];
  const chart = exercise
    ? strengthChartAccessibility(exercise.name, exercise.exerciseType, pounds ? 'lb' : 'kg')
    : null;
  const projection =
    exercise && exercise.history.length >= 4
      ? projectRm(
          exercise.history.map((point) => ({ ...point, date: point.date.replace(/\//g, '-') })),
        )
      : null;
  const projectedText =
    exercise && projection ? oneRmTextIn(projection.projectedRm, exercise.exerciseType, unit) : null;
  return (
    <>
      {section !== 'records' && (
        <>
          {exercise ? (
            <Card>
              <Stack direction="row" justify="space-between" align="center">
                <AppText
                  variant="cardTitle"
                  tone="muted"
                >
                  Strength trend
                </AppText>
                <Stack direction="row" align="center" gap="none">
                  <AppText variant="micro" tone="muted" style={{ fontWeight: '400' }}>
                    90 days
                  </AppText>
                  {/* The status slot is 48 px even when idle, which made this card's title row three
                      times the current app's and pushed "90 days" in from the edge. */}
                  <ResourceStatus
                    inline
                    whenActive
                    label="Strength trend"
                    state={strength}
                    refresh={strength.refresh}
                  />
                </Stack>
              </Stack>
              <Stack direction="row" align="center" justify="space-between">
                <IconButton
                  icon="back"
                  label={`Previous exercise, showing ${currentIndex + 1} of ${exercises.length}`}
                  onPress={currentIndex > 0 ? () => setIndex(currentIndex - 1) : undefined}
                />
                <Stack align="center" style={{ flex: 1, minWidth: 0 }}>
                  <AppText variant="subheading" numberOfLines={1}>
                    {exercise.name}
                  </AppText>
                  <Stack direction="row" align="center" justify="center">
                    <AppText variant="trendValue" tone="brand" style={{ fontVariant: ['tabular-nums'] }}>
                      {oneRmTextIn(exercise.currentRm, exercise.exerciseType, unit) ?? '—'}
                    </AppText>
                    {exercise.gainPct !== null && (
                      <AppText
                        variant="caption"
                        style={{
                          fontWeight: '600',
                          fontVariant: ['tabular-nums'],
                          color: gainColor(exercise.gainPct, theme.status) ?? theme.colors.muted,
                        }}
                      >
                        {(exercise.gainPct > 0 ? '+' : '') + exercise.gainPct + '%'}
                      </AppText>
                    )}
                  </Stack>
                  {projectedText && (
                    <AppText variant="micro" tone="muted">
                      → ~{projectedText} in
                      30d
                    </AppText>
                  )}
                  {projection &&
                    isRmPlateau(
                      exercise.history.map((point) => ({
                        ...point,
                        date: point.date.replace(/\//g, '-'),
                      })),
                    ) && <Badge label="Plateau" tone="recovery" />}
                </Stack>
                <IconButton
                  icon="forward"
                  label={`Next exercise, showing ${currentIndex + 1} of ${exercises.length}`}
                  onPress={
                    currentIndex < exercises.length - 1
                      ? () => setIndex(currentIndex + 1)
                      : undefined
                  }
                />
              </Stack>
              {/* The current app's responsive Sparkline: 64 px tall, line edge to edge across the
                  card, no gridlines and no dots. */}
              <View>
                <LineChart
                  label={chart?.label ?? ''}
                  unit={chart?.unit}
                  height={theme.sizes.sparkline}
                  showLabels={false}
                  fill
                  fadeFill
                  stretch
                  dots="none"
                  points={exercise.history.map((point, index) => ({
                    label: point.date,
                    value: values[index],
                  }))}
                />
              </View>
              <Stack direction="row" justify="space-between">
                <AppText variant="micro" tone="muted">
                  90d low:{' '}
                  {exercise.history.length
                    ? (oneRmTextIn(
                        Math.min(...exercise.history.map((point) => point.rm)),
                        exercise.exerciseType,
                        unit,
                      ) ?? '—')
                    : '—'}
                </AppText>
                <AppText variant="micro" tone="muted">
                  Peak: {oneRmTextIn(exercise.peakRm, exercise.exerciseType, unit) ?? '—'}
                </AppText>
              </Stack>
              {/* #4441: more dots than this wrap into rows nobody can count, so the position is written. */}
              {exercises.length > MAX_DOTS ? (
                <AppText
                  variant="caption"
                  tone="muted"
                  accessibilityLabel={`Lift ${currentIndex + 1} of ${exercises.length}`}
                  style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}
                >
                  {currentIndex + 1} of {exercises.length}
                </AppText>
              ) : exercises.length > 1 ? (
                <PageDots
                  labels={exercises.map((exercise) => 'Go to ' + exercise.name)}
                  selectedIndex={currentIndex}
                  onSelect={setIndex}
                  variant="horizontal"
                  decorative
                />
              ) : null}
            </Card>
          ) : (
            <Card>
              <Stack direction="row" align="center" justify="space-between">
                <AppText variant="cardTitle" tone="muted">
                  Strength trend
                </AppText>
                <ResourceStatus
                  inline
                  whenActive
                  label="Strength trend"
                  state={strength}
                  refresh={strength.refresh}
                />
              </Stack>
              <AppText variant="caption" tone="muted">
                {strength.data
                  ? 'Log a workout to see how your strength changes.'
                  : failureLine(strength.error, 'Your strength history is unavailable.')}
              </AppText>
            </Card>
          )}
        </>
      )}
      {section !== 'trend' && (
        <>
          <AppText variant="eyebrow" tone="muted">
            Personal records
          </AppText>
          <ResourceStatus state={records} refresh={records.refresh} />
          {records.data?.records.length === 0 && (
            <AppText tone="muted">No personal records yet.</AppText>
          )}
          {records.data?.records.map((record) => {
            // By id when the server sent one (a renamed exercise keeps its records), else by name.
            const type = library.data?.exercises.find((exercise) =>
              record.exerciseId ? exercise.id === record.exerciseId : exercise.name === record.exerciseName,
            )?.exerciseType;
            const achievedAt = new Date(record.achievedAt);
            const date = Number.isFinite(achievedAt.getTime())
              ? toAestDay(achievedAt, timezone)
              : record.achievedAt;
            return (
              <ListRow
                key={record.exerciseId ?? record.exerciseName}
                title={record.exerciseName}
                subtitle={
                  (type
                    ? (oneRmTextIn(record.estimated1rm, type, unitOfLift(record.exerciseName)) ?? '—')
                    : 'Load type unavailable') +
                  ' · ' +
                  date
                }
                onPress={() => setSelected(record.exerciseName)}
              />
            );
          })}
        </>
      )}
      <Sheet
        visible={selected !== null}
        title={selected ?? 'History'}
        onClose={() => setSelected(null)}
      >
        {selected && <ExerciseHistory name={selected} />}
      </Sheet>
    </>
  );
}
