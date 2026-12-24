import { plural } from '@trainingai/shared/format/plural';
import { exerciseRowLabel } from '../logging/logger-copy';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { TouchSurface } from '../../../shared/ui/TouchSurface';
import { AppText, Badge, Card, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { ExercisePreview } from '../catalog';
import { ExerciseThumbnail } from './ExerciseHeading';
import { formatLastSets } from '../logging/targets';
import { supersetBadgeLabel, supersetPartners } from '../logging/superset-label';
import { weightUnitOf } from '../logging/preferences';
import { useWeightUnits } from '../logging/WorkoutJournalProvider';
import { normalizeMuscle } from '@trainingai/shared/muscles';

export function SessionExerciseList({
  exercises,
  onSelect,
  completedIds = [],
  injuredMuscles = [],
  trailing,
  zeroSetsLabel,
  openEnded = false,
}: {
  exercises: readonly ExercisePreview[];
  onSelect?: (exercise: ExercisePreview) => void;
  completedIds?: string[];
  injuredMuscles?: readonly string[];
  /** A control at the row's end, such as the lift's "…" Coach menu (#3896 step 7). */
  trailing?: (exercise: ExercisePreview) => ReactNode;
  /** Said in place of “0 sets”, where `setCount` is what has been logged (#5102). */
  zeroSetsLabel?: string;
  /** #5102: no number of sets is planned, so a row is never read as completed. */
  openEnded?: boolean;
}) {
  const { theme } = useTheme();
  const units = useWeightUnits();
  return (
    <Stack gap="sm">
      {exercises.map((exercise, index) => {
        const completed = completedIds.includes(exercise.id);
        const injured = [
          ...exercise.muscles,
          ...(exercise.mainMuscles ?? []),
          ...(exercise.secondaryMuscles ?? []),
        ].some((muscle) => injuredMuscles.includes(normalizeMuscle(muscle)));
        return (
          <View key={exercise.id}>
            <TouchSurface
              accessibilityRole={onSelect ? 'button' : undefined}
              accessibilityLabel={exerciseRowLabel(exercise.name, completed, openEnded ? exercise.setCount : null)}
              onPress={onSelect ? () => onSelect(exercise) : undefined}
            >
              <Card
                style={{
                  padding: theme.spacing.md,
                  // Room for the trailing control, which sits over the card rather than inside the
                  // row's own touch surface (no control nested in another).
                  ...(trailing && { paddingRight: theme.spacing.md + theme.sizes.touchTarget }),
                  borderColor: completed ? theme.anatomy.main : theme.colors.border,
                }}
              >
                <Stack direction="row" align="center" gap="sm">
                  <AppText variant="micro" tone={completed ? 'brand' : 'muted'}>
                    {completed ? '✓' : index + 1}
                  </AppText>
                  <ExerciseThumbnail compact name={exercise.name} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="label">{exercise.name}</AppText>
                    {onSelect ? (
                      <>
                        <AppText variant="micro" tone="brand">
                          {exercise.setCount === 0 && zeroSetsLabel ? zeroSetsLabel : plural(exercise.setCount, 'set', 'sets')}{exercise.style ? ` · ${exercise.style}` : ''}
                        </AppText>
                        <AppText variant="caption" tone="muted">
                          {exercise.lastReps?.length
                            ? `Last: ${formatLastSets({ ...exercise, weightUnit: weightUnitOf(units, exercise.id) }, exercise.lastWeights, exercise.lastReps)}${exercise.lastDate ? ` · ${formatDateDisplay(exercise.lastDate, 'short')}` : ''}`
                            : 'No previous data'}
                        </AppText>
                      </>
                    ) : (
                      <AppText variant="micro" tone="brand">
                        {(exercise.mainMuscles?.length
                          ? exercise.mainMuscles
                          : exercise.muscles
                        ).join(', ')}
                      </AppText>
                    )}
                    {exercise.deloaded && <Badge label="Deload" />}
                    {(injured || exercise.supersetGroup != null) && (
                      <Stack direction="row" wrap gap="xs">
                        {injured && <Badge label="Injury" tone="heart" />}
                        {exercise.supersetGroup != null && <Badge label={supersetBadgeLabel(supersetPartners(exercise, exercises))} />}
                      </Stack>
                    )}
                  </View>
                </Stack>
              </Card>
            </TouchSurface>
            {trailing && (
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  right: theme.spacing.xs,
                  justifyContent: 'center',
                }}
              >
                {trailing(exercise)}
              </View>
            )}
          </View>
        );
      })}
    </Stack>
  );
}
