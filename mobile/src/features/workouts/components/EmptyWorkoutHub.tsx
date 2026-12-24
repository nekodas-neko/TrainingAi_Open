import { useCallback, useState } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppButton, AppText, IconButton, Stack } from '../../../shared/ui';
import { recordedSets, type WorkoutRecord } from '../logging/workout';
import { liftKey } from '../logging/preferences';
import { useWorkoutJournal } from '../logging/WorkoutJournalProvider';
import { loadLiftHistory } from '../data/lift-history';
import { useWorkoutResource } from '../data/WorkoutDataProvider';
import { useWorkoutAction } from '../data/useWorkoutAction';
import { recordsSpec, type LibraryExercise } from '../data/models';
import { ExerciseLibraryScreen } from '../screens/ExerciseLibraryScreen';
import { WorkoutLayout } from './WorkoutLayout';
import { SessionExerciseList } from './SessionExerciseList';
import { WorkoutSaveNotice } from './WorkoutSaveNotice';

const HISTORY_WAIT_MS = 3_000;

/**
 * #5102: an empty workout's own screen: the lifts added so far, and the way to add one. A lift opens
 * the normal logger.
 */
export function EmptyWorkoutHub({
  workout,
  onLeave,
  onOptions,
  onMinimize,
}: {
  workout: WorkoutRecord;
  onLeave: () => void;
  onOptions: () => void;
  onMinimize: () => void;
}) {
  const journal = useWorkoutJournal();
  const records = useWorkoutResource(recordsSpec);
  const action = useWorkoutAction();
  const [picking, setPicking] = useState(false);
  const closePicker = useCallback(() => setPicking(false), []);
  async function add(lift: LibraryExercise) {
    setPicking(false);
    await action.run(async () => {
      const { normal: _, ...done } = await loadLiftHistory(records.resources, lift.name, HISTORY_WAIT_MS);
      const muscles = (role: 'main' | 'secondary') =>
        lift.muscles.filter((item) => item.role === role).map((item) => item.muscle);
      const saved = await journal.controller?.addLift(workout.id, {
        name: lift.name,
        muscles: lift.muscles.map((item) => item.muscle),
        mainMuscles: muscles('main'),
        secondaryMuscles: muscles('secondary'),
        equipment: lift.equipment,
        instructions: lift.instructions ?? null,
        exerciseType: lift.exerciseType,
        allTimePr1rm:
          records.data?.records.find((row) => liftKey(row.exerciseName) === liftKey(lift.name))
            ?.estimated1rm || null,
        ...done,
      });
      if (!saved) {
        throw new Error('Could not add this lift. Try again.');
      }
    });
  }
  if (picking) {
    return <ExerciseLibraryScreen onBack={closePicker} onPick={(lift) => void add(lift)} />;
  }
  const logged = (id: string) =>
    workout.exercises
      .find((exercise) => exercise.id === id)!
      .sets.filter((set) => set.completedAt !== null).length;
  const exercises = workout.exercises.map((exercise) => ({
    ...exercise,
    setCount: logged(exercise.id),
    sets: [],
  }));
  const empty = !exercises.length;
  const addButton = (
    <AppButton
      title="Add a lift"
      icon="plus"
      variant={empty ? 'primary' : 'surface'}
      busy={action.busy}
      onPress={() => setPicking(true)}
    />
  );
  return (
    <WorkoutLayout
      title={workout.sessionName}
      subtitle={formatDateDisplay(workout.date, 'long')}
      onBack={onLeave}
      backLabel="Back to Workout"
      workout={workout}
      actions={
        <Stack direction="row" gap="sm">
          <IconButton icon="down" label="Minimize workout" onPress={onMinimize} />
          <IconButton icon="more" label="Workout options" onPress={onOptions} />
        </Stack>
      }
      footer={
        empty ? (
          addButton
        ) : (
          <AppButton
            title="Finish workout"
            busy={journal.busy}
            disabled={!recordedSets(workout).length || !!workout.runningSet}
            onPress={() => {
              void journal.controller?.finish(workout.id);
            }}
          />
        )
      }
    >
      <WorkoutSaveNotice />
      {action.error && <AppText tone="muted">{action.error}</AppText>}
      {empty ? (
        <AppText tone="muted">Nothing here yet. Add the first lift you are going to do.</AppText>
      ) : (
        <>
          <SessionExerciseList
            zeroSetsLabel="Nothing logged yet"
            openEnded
            exercises={exercises}
            completedIds={exercises.filter((x) => x.setCount > 0).map((x) => x.id)}
            onSelect={(exercise) => {
              void journal.controller?.chooseExercise(workout.id, exercise.id);
            }}
            trailing={(exercise) =>
              exercise.setCount === 0 && workout.runningSet?.exerciseId !== exercise.id ? (
                <IconButton
                  icon="close"
                  label={`Remove ${exercise.name}`}
                  onPress={() => {
                    void journal.controller?.removeLift(workout.id, exercise.id);
                  }}
                />
              ) : null
            }
          />
          {addButton}
        </>
      )}
    </WorkoutLayout>
  );
}
