import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { toAestDay, todayInTz } from '@trainingai/shared/date-utils';
import { useWorkoutContext } from '../WorkoutProvider';
import { useWorkoutJournal, useWeightUnitsByName } from '../logging/WorkoutJournalProvider';
import { liftKey } from '../logging/preferences';
import { useWorkoutResource } from './WorkoutDataProvider';
import { dayExerciseSchema, historySchema, recordsSpec, type LibraryExercise } from './models';
import { lastSetLine, lastSets } from './last-sets';

const daySchema = z.object({ date: z.string(), exercises: z.array(dayExerciseSchema) });

/** Each lift's "last set" line for the whole library. The saved copies are read once, not per row. */
export function useLastSetLines() {
  const records = useWorkoutResource(recordsSpec);
  const { catalog, timezone } = useWorkoutContext();
  const journal = useWorkoutJournal().data.workouts;
  const unitOf = useWeightUnitsByName();
  const [saved, setSaved] = useState<Parameters<typeof lastSets>[0] | null>(null);
  const resources = records.resources;
  useEffect(() => {
    let live = true;
    if (!resources) return;
    void Promise.all([
      resources.savedViews('/api/day-log', daySchema),
      resources.savedViews('/api/exercise-history', historySchema),
    ])
      .catch(() => [[], []] as const)
      .then(([days, histories]) => {
        if (!live) return;
        setSaved({
          journal: [],
          program: [],
          days: days.map((view) => view.data),
          histories: histories.map((view) => ({ name: view.query.name ?? '', entries: view.data.entries })),
        });
      });
    return () => {
      live = false;
    };
  }, [resources]);
  const last = useMemo(
    () =>
      saved &&
      lastSets({ ...saved, journal, program: catalog?.program?.sessions.flatMap((session) => session.exercises) ?? [] }),
    [saved, journal, catalog],
  );
  const recordDays = useMemo(
    () =>
      records.data &&
      new Map(records.data.records.map((row) => [liftKey(row.exerciseName), toAestDay(new Date(row.achievedAt), timezone)])),
    [records.data, timezone],
  );
  const today = todayInTz(timezone);
  return useCallback(
    (lift: LibraryExercise) => {
      if (!last) return '\u00a0';
      const key = liftKey(lift.name);
      return lastSetLine(
        last.get(key),
        recordDays ? (recordDays.get(key) ?? null) : undefined,
        { exerciseType: lift.exerciseType, weightUnit: unitOf(lift.name) },
        today,
      );
    },
    [last, recordDays, unitOf, today],
  );
}
