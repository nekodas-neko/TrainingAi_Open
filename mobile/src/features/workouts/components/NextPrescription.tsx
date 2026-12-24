import { plural } from '@trainingai/shared/format/plural';
import { AppText, Badge, Stack } from '../../../shared/ui';
import { nextPrescriptionSpec } from '../data/models';
import { ResourceCard } from './ResourceCard';
import { LiftCoachMenu } from '../../coach/components/LiftCoachMenu';
import { loadLabel, weightUnitOf } from '../logging/preferences';
import { plannedKg } from '../logging/targets';
import { useWeightUnits } from '../logging/WorkoutJournalProvider';

export function NextPrescription() {
  const units = useWeightUnits();
  return (
    <ResourceCard title="Next workout" spec={nextPrescriptionSpec}>
      {(data) =>
        data.isRestDay ? (
          <AppText>Next up: a rest day</AppText>
        ) : (
          <Stack>
            <AppText variant="label">{data.sessionName}</AppText>
            {data.source === 'pending' && (
              <AppText variant="finePrint" tone="muted">
                Your next plan is made when you start.
              </AppText>
            )}
            {data.source === 'driving' && data.prescriptionSource === 'rules' && (
              <AppText variant="finePrint" tone="muted">
                From your program as written: the AI coach couldn't be reached.
              </AppText>
            )}
            {data.exercises?.map((exercise) => (
              <Stack key={exercise.sessionExerciseId ?? exercise.name} gap="xs">
                <Stack direction="row" align="center" justify="space-between">
                  <AppText variant="caption" style={{ flex: 1 }}>
                    {exercise.name}
                  </AppText>
                  {exercise.sessionExerciseId && (
                    <LiftCoachMenu
                      sessionExerciseId={exercise.sessionExerciseId}
                      name={exercise.name}
                    />
                  )}
                </Stack>
                <Stack direction="row" wrap gap="xs">
                  {exercise.sets.map((set, index) => (
                    <Badge
                      key={index}
                      label={
                        set.weightKg === null ||
                        (exercise.exerciseType === 'bodyweight' && set.weightKg === 0)
                          ? plural(set.reps, 'rep', 'reps')
                          : `${loadLabel(plannedKg(set.weightKg, weightUnitOf(units, exercise.sessionExerciseId)), weightUnitOf(units, exercise.sessionExerciseId))} × ${set.reps}`
                      }
                    />
                  ))}
                </Stack>
              </Stack>
            ))}
          </Stack>
        )
      }
    </ResourceCard>
  );
}
