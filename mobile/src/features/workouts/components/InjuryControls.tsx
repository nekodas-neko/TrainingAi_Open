import { useMemo, useRef, useState } from 'react';
import { activeInjuredMuscles } from '@trainingai/shared/workout/injury-context';
import { injurySafeAlternatives } from '@trainingai/shared/workout/injury-substitution';
import { normalizeMuscle } from '@trainingai/shared/muscles';
import { AppButton, AppText, Card, ListRow, Notice, Sheet } from '../../../shared/ui';
import { useWorkoutResource } from '../data/WorkoutDataProvider';
import {
  exerciseHistorySpec,
  injurySpec,
  librarySpec,
  type LibraryExercise,
} from '../data/models';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectController } from '../logging/journal-selectors';
import type { WorkoutExercise, WorkoutRecord } from '../logging/workout';
import { lastNormalSession, type NormalSession } from '../logging/swap-plan';
import { useWorkoutAction } from '../data/useWorkoutAction';
import { ResourceStatus } from './ResourceStatus';

export function InjuryControls({
  workout,
  exercise,
  compact = false,
  onSkip,
}: {
  workout: WorkoutRecord;
  exercise: WorkoutExercise;
  compact?: boolean;
  onSkip: () => void;
}) {
  const injuries = useWorkoutResource(injurySpec);
  const controller = useJournalSelector(selectController);
  const action = useWorkoutAction();
  const [open, setOpen] = useState(false);
  // The library is only needed to list swaps, so it loads once the swap sheet opens.
  const library = useWorkoutResource(librarySpec, open);
  const pendingSkip = useRef(false);
  const injured = useMemo(
    () => new Set(activeInjuredMuscles(injuries.data ?? []).map(normalizeMuscle)),
    [injuries.data],
  );
  const mainMuscles = exercise.mainMuscles.length ? exercise.mainMuscles : exercise.muscles;
  const muscles = useMemo(
    () =>
      [
        ...new Set([...mainMuscles, ...exercise.secondaryMuscles].map(normalizeMuscle)),
      ].filter((muscle) => injured.has(muscle)),
    [mainMuscles, exercise.secondaryMuscles, injured],
  );
  const alternatives = useMemo(
    () =>
      muscles.length
        ? injurySafeAlternatives(
            { name: exercise.name, mainMuscles: mainMuscles.map(normalizeMuscle) },
            [...injured],
            library.data?.exercises ?? [],
          )
        : [],
    [muscles, exercise.name, mainMuscles, injured, library.data],
  );
  async function swap(alternative: LibraryExercise) {
    await action.run(async () => {
      let estimated1rm: number | null = null;
      let lastReps: number[] = [];
      let lastWeights: number[] = [];
      let lastDate: string | null = null;
      let normal: NormalSession | null = null;
      if (library.resources) {
        const spec = exerciseHistorySpec(alternative.name);
        await library.resources.load(spec);
        const history = library.resources.state(spec).data;
        const latest = history?.entries[0];
        normal = history ? lastNormalSession(history.entries) : null;
        if (latest) {
          estimated1rm = latest.estimated1rm;
          lastReps = latest.reps;
          lastWeights = latest.weightKg;
          lastDate = latest.date.split(' ')[0].replace(/\//g, '-');
        }
      }
      const saved = await controller?.swapExercise(workout.id, exercise.id, {
        name: alternative.name,
        muscles: alternative.muscles.map((muscle) => muscle.muscle),
        mainMuscles: alternative.muscles
          .filter((muscle) => muscle.role === 'main')
          .map((muscle) => muscle.muscle),
        secondaryMuscles: alternative.muscles
          .filter((muscle) => muscle.role === 'secondary')
          .map((muscle) => muscle.muscle),
        equipment: alternative.equipment,
        instructions: alternative.instructions ?? null,
        exerciseType: alternative.exerciseType,
        estimated1rm,
        lastReps,
        lastWeights,
        lastDate,
      }, normal);
      if (!saved) {
        throw new Error(
          'Could not save the exercise swap. Your existing sets are unchanged.',
        );
      }
      setOpen(false);
    });
  }
  // The library failed, or there is no account to read it with: no swap can be listed.
  const libraryUnavailable =
    library.data === null && (!!library.error || library.connected === false);
  // The skip runs once the sheet has closed (onDismiss), so the screen changes under no open sheet.
  const skip = () => {
    pendingSkip.current = true;
    setOpen(false);
  };
  if (injuries.error && injuries.data === null) {
    return <Notice title="Injury warnings unavailable" message={injuries.error} />;
  }
  if (!muscles.length) {
    return null;
  }
  return (
    <>
      <Card tone="heart">
        <AppText variant={compact ? 'micro' : 'label'}>
          Injury: {muscles.join(', ')}
        </AppText>
        {!compact && (
          <AppText variant="caption" tone="muted">
            Recorded injury involves this exercise&apos;s muscles.
          </AppText>
        )}
        <AppButton
          title="Swap"
          variant="ghost"
          disabled={!!workout.runningSet}
          onPress={() => setOpen(true)}
        />
      </Card>
      <Sheet
        visible={open}
        title="Swap exercise"
        onClose={() => setOpen(false)}
        onDismiss={() => {
          if (pendingSkip.current) {
            pendingSkip.current = false;
            onSkip();
          }
        }}
      >
        {action.error && <Notice title="Swap not saved" message={action.error} />}
        {library.data === null ? (
          <>
            {/* Opened with nothing saved, the read has not published "loading" yet on the first
                frame: until it fails, an unloaded library is loading, never "unavailable". */}
            <ResourceStatus
              state={libraryUnavailable ? library : { ...library, loading: true }}
              refresh={library.refresh}
            />
            {libraryUnavailable && (
              <>
                <AppText tone="muted">
                  Swaps cannot be listed without the exercise library. You can still skip this
                  exercise today.
                </AppText>
                <AppButton title="Skip exercise" onPress={skip} />
              </>
            )}
          </>
        ) : library.error ? (
          <Notice title="Exercise library" message={library.error} />
        ) : null}
        {library.data === null ? null : alternatives.length ? (
          alternatives.map((alternative) => (
            <ListRow
              key={alternative.id}
              title={alternative.name}
              subtitle={`${alternative.muscles
                .filter((muscle) => muscle.role === 'main')
                .map((muscle) => muscle.muscle)
                .join(', ')} · ${alternative.equipment.join(', ')}`}
              disabled={action.busy}
              onPress={() => {
                void swap(alternative);
              }}
            />
          ))
        ) : (
          <>
            <AppText tone="muted">
              No alternative avoids the recorded injured muscles. Consider skipping this
              exercise today.
            </AppText>
            <AppButton title="Skip exercise" onPress={skip} />
          </>
        )}
      </Sheet>
    </>
  );
}
