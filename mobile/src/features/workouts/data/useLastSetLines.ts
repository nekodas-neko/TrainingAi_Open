import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { toAestDay, todayInTz } from '@trainingai/shared/date-utils';
import { useWorkoutContext } from '../WorkoutProvider';
import { useWorkoutJournal, useWeightUnitsByName } from '../logging/WorkoutJournalProvider';
import { liftKey } from '../logging/preferences';
import { useWorkoutResource } from './WorkoutDataProvider';
import { useHistoryQueue } from './HistoryQueueProvider';
import type { HistoryOperation } from './HistoryOutbox';
import type { AppliedHistory } from './WorkoutResources';
import {
  dayExerciseSchema,
  exerciseHistorySpec,
  historySchema,
  lastSetsSpec,
  recordsSpec,
  type LibraryExercise,
} from './models';
import { lastSetLine, lastSets } from './last-sets';

const daySchema = z.object({ date: z.string(), exercises: z.array(dayExerciseSchema) });

type Saved = Pick<Parameters<typeof lastSets>[0], 'days' | 'histories'> & {
  applied: AppliedHistory[];
  /** What was queued when the copies were read: a change confirmed since is not yet in `applied`. */
  queued: HistoryOperation[];
  programInvalidatedAt: number;
  historyInvalidatedAt: number;
};
const none: Saved = {
  days: [], histories: [], applied: [], queued: [], programInvalidatedAt: 0, historyInvalidatedAt: 0,
};
const noSubscribe = () => () => {};

/**
 * Each lift's "last set" line for the whole library. The saved copies are read once, not per row.
 * `open` is the lift whose history is on screen: that read fills its row as soon as it lands.
 */
export function useLastSetLines(library: readonly LibraryExercise[] | undefined, open?: string) {
  const records = useWorkoutResource(recordsSpec);
  const server = useWorkoutResource(lastSetsSpec);
  const { catalog, timezone } = useWorkoutContext();
  const journal = useWorkoutJournal().data.workouts;
  const queued = useHistoryQueue().operations;
  const unitOf = useWeightUnitsByName();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [invalidations, setInvalidations] = useState(0);
  const resources = records.resources;
  useEffect(
    () =>
      resources?.subscribeInvalidation((paths) => {
        if (paths.some((path) => '/api/day-log'.startsWith(path) || '/api/exercise-history'.startsWith(path))) {
          setInvalidations((count) => count + 1);
        }
      }),
    [resources],
  );
  const opened = useSyncExternalStore(resources?.subscribe ?? noSubscribe, () =>
    open && resources ? resources.state(exerciseHistorySpec(open)).data : null,
  );
  useEffect(() => {
    let live = true;
    if (!resources) return;
    void Promise.all([
      resources.savedViews('/api/day-log', daySchema),
      resources.savedViews('/api/exercise-history', historySchema),
      resources.appliedHistory(),
      resources.invalidation('/api/workout-data'),
      resources.invalidation('/api/exercise-history'),
    ])
      .then(([days, histories, applied, program, history]) => ({
        days: days.map(({ data, savedAt, current }) => ({ ...data, savedAt, current })),
        histories: histories.map(({ query, data, savedAt, current }) => ({
          name: query.name ?? '',
          entries: data.entries,
          savedAt,
          current,
        })),
        applied,
        queued,
        programInvalidatedAt: program.at,
        historyInvalidatedAt: history.at,
      }))
      // Unreadable is unknown: nothing is called never logged, and the program's copy cannot be judged.
      .catch(() => ({ ...none, programInvalidatedAt: Number.POSITIVE_INFINITY }))
      .then((read) => {
        if (live) setSaved(read);
      });
    return () => {
      live = false;
    };
  }, [resources, invalidations, queued, opened]);
  const serverRows = server.data?.lifts;
  const serverReadAt = resources?.readAt(lastSetsSpec) ?? null;
  const last = useMemo(() => {
    if (!saved) return null;
    // A change confirmed since the copies were read is in neither the queue nor `applied` yet.
    const waiting = [
      ...saved.queued.filter((change) => !queued.some((other) => other.id === change.id)),
      ...queued,
    ];
    const current = serverReadAt !== null && serverReadAt >= saved.historyInvalidatedAt;
    return lastSets({
      journal,
      days: saved.days,
      histories: saved.histories,
      program: {
        lifts: catalog?.program?.sessions.flatMap((session) => session.exercises) ?? [],
        savedAt: catalog?.savedAt ?? 0,
        current: (catalog?.savedAt ?? 0) >= saved.programInvalidatedAt,
      },
      server: serverRows
        ? {
            rows: serverRows,
            current,
            changes: [
              ...saved.applied.filter((change) => !current || (change.confirmedAt ?? 0) > serverReadAt),
              ...waiting,
            ],
          }
        : null,
      names: library?.map((lift) => lift.name),
      operations: [...saved.applied, ...waiting],
      unsent: queued.length > 0 || saved.queued.length > 0,
      recordTimes: new Map(
        records.data?.records.map((row) => [liftKey(row.exerciseName), Date.parse(row.achievedAt) || 0]),
      ),
      dayOf: (at) => toAestDay(new Date(at), timezone),
    });
  }, [saved, journal, catalog, queued, records.data, serverRows, serverReadAt, library, timezone]);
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
        recordDays?.get(key),
        { exerciseType: lift.exerciseType, weightUnit: unitOf(lift.name) },
        today,
      );
    },
    [last, recordDays, unitOf, today],
  );
}
