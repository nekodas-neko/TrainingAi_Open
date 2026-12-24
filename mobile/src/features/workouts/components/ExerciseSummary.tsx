import { plural } from '@trainingai/shared/format/plural';
import { bodyweightRepMax, isEstimatedOneRm, oneRmLabel } from '@trainingai/shared/1rm';
import { View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import { AppText, Card, Icon, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { formatDuration } from '../../../shared/hooks/useClock';
import type { WorkoutExercise, WorkoutRecord } from '../logging/workout';
import { exerciseResult } from '../logging/summary';
import { formatSetLoad } from '../logging/targets';
import { loadLabel, oneRmTextIn } from '../logging/preferences';
import { RestCard } from './WorkoutClocks';
import { EffortQuestion } from './EffortQuestion';
import {
  EFFORT_ANSWER_LABELS,
  summaryEffortQuestions,
  tappedSetEffort,
} from '../logging/effort';
import type { EffortVsPlan } from '@trainingai/shared/workout/effort-vs-plan';

export function ExerciseSummary({
  workout,
  exercise,
  next,
  onEdit,
  onEffort,
  busy = false,
}: {
  workout: WorkoutRecord;
  exercise: WorkoutExercise;
  next?: WorkoutExercise;
  onEdit?: (id: string) => void;
  /** #3745: the answer to "how did it feel?" for one of the exercises this card asks about. */
  onEffort?: (exerciseId: string, value: EffortVsPlan) => void;
  busy?: boolean;
}) {
  const result = exerciseResult(workout, exercise);
  const { theme } = useTheme();
  const previous =
    exercise.exerciseType === 'bodyweight'
      ? bodyweightRepMax({
          storedReps: exercise.prevRepMaxReps,
          oneRm: exercise.estimated1rm,
        })
      : isEstimatedOneRm(exercise.estimated1rm)
        ? exercise.estimated1rm
        : null;
  const current =
    exercise.exerciseType === 'bodyweight' ? result.repMax : result.estimate;
  // As the current app: no change against a baseline test's estimate, or during one (#3671).
  const difference =
    !workout.isBaseline &&
    !exercise.prevFromBaseline &&
    !exercise.deloaded &&
    previous !== null &&
    current !== null
      ? current - previous
      : null;
  const color =
    difference === null
      ? theme.colors.text
      : difference > 0.1
        ? theme.anatomy.main
        : difference < -0.1
          ? theme.anatomy.injured
          : theme.colors.muted;
  const compact = { padding: theme.spacing.md, gap: theme.spacing.sm };
  return (
    <>
      <RestCard workout={workout} controls={false} />
      {onEffort && workout.status === 'active' && (
        <Card style={compact}>
          {summaryEffortQuestions(workout, exercise.id).map((asked) => (
            <EffortQuestion
              key={asked.id}
              name={asked.name}
              value={asked.effortVsPlan}
              disabled={busy}
              onAnswer={(value) => onEffort(asked.id, value)}
            />
          ))}
        </Card>
      )}
      <AppText variant="caption" tone="muted">
        Exercise complete. Continue when you are ready; the next exercise opens
        preparation.
      </AppText>
      {next && (
        <Card style={compact}>
          <AppText variant="eyebrow" tone="muted">
            Up next
          </AppText>
          <Stack direction="row" justify="space-between">
            <AppText variant="label" style={{ flex: 1 }}>
              {next.name}
            </AppText>
            <AppText variant="label" tone="muted">
              {next.exerciseType === 'bodyweight' && Number(next.sets[0].weight) === 0
                ? 'Bodyweight'
                : loadLabel(next.sets[0].weight, next.weightUnit)}
            </AppText>
          </Stack>
        </Card>
      )}
      <Card style={compact}>
        <AppText variant="eyebrow" tone="muted">
          Sets
        </AppText>
        {exercise.sets.map((set, index) => {
          if (set.completedAt === null) return null;
          const felt = tappedSetEffort(exercise, set);
          return (
            <Pressable
              key={set.id}
              accessibilityRole="button"
              accessibilityLabel={`Edit recorded set ${index + 1}${
                felt === null ? '' : `, felt ${EFFORT_ANSWER_LABELS[felt].toLowerCase()}`
              }`}
              onPress={() => onEdit?.(set.id)}
              disabled={!onEdit}
              style={{ minHeight: theme.sizes.touchTarget, justifyContent: 'center' }}
            >
              <Stack direction="row" align="center" justify="space-between">
                <View
                  style={{
                    width: theme.sizes.iconSmall,
                    height: theme.sizes.iconSmall,
                    backgroundColor: theme.colors.brandSurface,
                    borderRadius: theme.radii.pill,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AppText variant="micro" tone="brand">
                    {index + 1}
                  </AppText>
                </View>
                <AppText variant="label" style={{ flex: 1 }}>
                  {formatSetLoad(exercise, set)}
                </AppText>
                {felt !== null && (
                  <AppText variant="caption" tone="muted">
                    {EFFORT_ANSWER_LABELS[felt]}
                  </AppText>
                )}
                {set.startedAt !== null && (
                  <AppText variant="caption" tone="muted">
                    {formatDuration((set.completedAt - set.startedAt) / 1000)}
                  </AppText>
                )}
              </Stack>
            </Pressable>
          );
        })}
        {exercise.sets.some((set) => set.restAfterSec !== null) && (
          <Stack direction="row" justify="space-between">
            <AppText variant="micro" tone="muted">
              Total rest
            </AppText>
            <AppText variant="micro" tone="muted">
              {formatDuration(
                exercise.sets.reduce((sum, set) => sum + (set.restAfterSec ?? 0), 0),
              )}
            </AppText>
          </Stack>
        )}
      </Card>
      <Card style={compact}>
        <Stack direction="row" justify="space-between">
          <AppText variant="eyebrow" tone="muted">
            {oneRmLabel(exercise.exerciseType)}
          </AppText>
          {difference !== null && Math.abs(difference) > 0.1 && (
            <AppText variant="micro" style={{ color }}>
              {difference > 0 ? '+' : ''}
              {exercise.exerciseType === 'bodyweight'
                ? plural(difference, 'rep', 'reps')
                : exercise.weightUnit === 'lb'
                  ? loadLabel(difference, 'lb')
                  : `${difference.toFixed(2)} kg`}
            </AppText>
          )}
        </Stack>
        <Stack direction="row" justify="space-between">
          <Stack gap="xs">
            <AppText variant="micro" tone="muted">
              Previous
            </AppText>
            <AppText variant="heading">
              {previous === null
                ? '—'
                : exercise.exerciseType === 'bodyweight'
                  ? `${previous} RM`
                  : (oneRmTextIn(previous, exercise.exerciseType, exercise.weightUnit) ?? '—')}
            </AppText>
          </Stack>
          {difference !== null && (
            <Icon
              name={difference > 0.1 ? 'up' : difference < -0.1 ? 'down' : 'forward'}
              color={color}
            />
          )}
          <Stack gap="xs" align="flex-start">
            <AppText variant="micro" tone="muted">
              This session
            </AppText>
            <AppText variant="heading" style={{ color }}>
              {result.repMax !== null
                ? `${result.repMax} RM`
                : (oneRmTextIn(result.estimate, exercise.exerciseType, exercise.weightUnit) ?? '—')}
            </AppText>
          </Stack>
        </Stack>
        {difference !== null && Math.abs(difference) <= 0.1 && (
          <AppText variant="finePrint" tone="muted" style={{ textAlign: 'center' }}>
            Consistent — solid work
          </AppText>
        )}
        {exercise.deloaded && (
          <AppText variant="finePrint" tone="muted">
            Deload work · excluded from 1RM estimates
          </AppText>
        )}
      </Card>
    </>
  );
}
