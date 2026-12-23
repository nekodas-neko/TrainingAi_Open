import { heartHealthRescore } from '@trainingai/shared/running/heart-health';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useAccountContext } from '../../account/AccountProvider';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useActivityStrapHold, useStrapSession } from '../../devices/strap/StrapProvider';
import { speedTargetsFromHistory } from '@trainingai/shared/walking/walk-pacer';
import { walkPlan } from './guidance';
import { PaceTicker, pacerHrTargets } from './walk-pace';
import { useWorkoutResource, useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useHistoryQueue } from '../../workouts/data/HistoryQueueProvider';
import { activityChanged } from './activity-changed';
import {
  ActivityStore,
  type ActivityState,
  activityServiceNotification,
  elapsedMs,
  emptyActivity,
  logsCadence,
} from './ActivityStore';
import { sameActivityValue } from '@trainingai/shared/validation/activity-log';
import { activityServiceHost } from '../../../integrations/activity-service/platform';
import { activityHistorySpec, hrProfileSpec } from '../../health/data/models';
import { overlayCalories, walkSegmentStatsSpec } from './models';
import {
  failedItems,
  KEPT_RECORDING_DETAIL,
  KEPT_RECORDING_LABEL,
  staleRecordingItems,
  waitingCount,
} from './sync-health';
import { unreadableItems } from '../../../core/sync/unreadable';
import { keptItems } from '../../../core/sync/kept-record';
import type { HealthActivity } from '../../health/components/ActivityDetails';
import { onResume } from '../../../core/sync/resume';
import { pacedSync, queueConnection } from '../../../core/sync/UploadPacer';

const Context = createContext<ActivityStore | null>(null);
const noSubscribe = () => () => {};
export function ActivityProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext();
  const storage = useLocalStorage(),
    resources = useWorkoutResources(),
    workouts = useWorkoutContext();
  const invalidateWorkouts = workouts.invalidate;
  const store = useMemo(
    () =>
      dataReader
        ? new ActivityStore(
            storage.account(dataReader.origin, dataReader.userId),
            queueConnection(dataReader, 'activities'),
            randomUUID,
            activityChanged(resources, invalidateWorkouts),
          )
        : null,
    [dataReader, storage, resources, invalidateWorkouts],
  );
  return <ActivityStateProvider store={store}>{children}</ActivityStateProvider>;
}
export function ActivityStateProvider({
  store,
  children,
}: PropsWithChildren<{ store: ActivityStore | null }>) {
  useEffect(() => {
    void store?.initialize();
    const pace = pacedSync(() => void store?.sync(), 'activities', () => AppState.currentState === 'active');
    const listener = onResume(pace.resume);
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        pace.automatic();
      }
    }, 60_000);
    return () => {
      pace.remove();
      listener.remove();
      clearInterval(timer);
      store?.cancel();
    };
  }, [store]);
  return (
    <Context.Provider value={store}>
      <ActivityStrapHold />
      <ActivityServiceClock />
      {children}
    </Context.Provider>
  );
}
/**
 * The activity notification's live clock (#3626), from Start to Finish or Discard, frozen while
 * paused. It sits here, not on the screen, so it follows the activity rather than the route shown.
 */
function ActivityServiceClock() {
  const { session } = useActivities();
  const notification = session ? activityServiceNotification(session) : null;
  // Changes only on start, pause, resume and end: the chronometer does the counting.
  // A change replaces what it shows, never clears it first, which would flicker.
  const key = notification ? JSON.stringify(notification) : null;
  const latest = useRef(notification);
  latest.current = notification;
  useEffect(() => {
    activityServiceHost?.notify('activity', key ? latest.current : null);
  }, [key]);
  useEffect(() => () => activityServiceHost?.notify('activity', null), []);
  return null;
}
/** The chest strap is held, and its heart rate saved, from the activity's start to its end (#3527). */
function ActivityStrapHold() {
  const { session, store } = useActivities();
  const strap = useStrapSession();
  useActivityStrapHold(session?.mode === 'active');
  // A guided walk also streams the strap's accelerometer for live cadence, for the walk only
  // (#3525). It lives here, not on the screen, so leaving the screen does not lose readings.
  const startMs = session?.mode === 'active' && session.guidance?.kind === 'walk' ? session.startMs : null;
  // The pacer's fallback rungs (#3549). Speed is paced against the walker's own past blocks, heart
  // rate against a band off their reachable anchor, as the current app's walk does (#3649). Both stay
  // off until they are known, and neither is fetched unless a guided walk is running.
  const stats = useWorkoutResource(walkSegmentStatsSpec, startMs !== null).data;
  const hrProfile = useWorkoutResource(hrProfileSpec, startMs !== null).data;
  const speedTargets = useMemo(() => speedTargetsFromHistory(stats), [stats]);
  // Only the two numbers the pacer reads rebuild the targets, not every refetch of the profile.
  const anchorMax = hrProfile?.targetAnchorMax;
  const restingHr = hrProfile?.restingHr;
  const hrTargets = useMemo(
    () => pacerHrTargets({ targetAnchorMax: anchorMax, restingHr }),
    [anchorMax, restingHr],
  );
  const targets = useRef({ speed: speedTargets, hr: hrTargets });
  targets.current = { speed: speedTargets, hr: hrTargets };
  useEffect(() => {
    store?.pace?.setTargets({ speed: speedTargets, hr: hrTargets });
  }, [store, startMs, speedTargets, hrTargets]);
  useEffect(() => {
    if (!strap || !store || startMs === null) return;
    const current = store.getSnapshot().session;
    const pace = current ? store.paceFor(current) : null;
    if (!pace || current?.guidance?.kind !== 'walk') return;
    const config = current.guidance.config;
    const segments = walkPlan(config).segments;
    pace.setTargets(targets.current);
    // One tick per wall-clock second, from its own timer (see `WalkPace.tick`).
    const ticker = new PaceTicker();
    const timer = setInterval(() => {
      const at = Date.now();
      const running = store.getSnapshot().session;
      const seconds = running ? elapsedMs(running, at) / 1000 : 0;
      const counted = ticker.step({
        pace,
        paused: running?.pauseStartMs != null,
        at,
        segment: segments.find((block) => seconds >= block.startSec && seconds < block.endSec),
        route: store.getSnapshot().route,
        treadmill: config.treadmill,
        strap: strap.getSnapshot(),
        lastUsableMs: store.lastUsableMs,
      });
      // The tally goes to the checkpoint, so a kill keeps this walk's adherence (#3549).
      if (counted) store.pacerUpdated();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [strap, store, startMs]);
  // The pacer's own request for the accelerometer stream, given back while the walk is paused so
  // the strap and phone are not drained for readings nothing counts. A resume drops the old window
  // so the gap is not read as steps. The strap session counts holders, so the cadence readout on
  // the walk screen asks for the same stream without the two switching each other off.
  const paused = session?.pauseStartMs != null;
  useEffect(() => {
    if (!strap || !store || startMs === null || paused) return;
    const current = store.getSnapshot().session;
    const pace = current ? store.paceFor(current) : null;
    if (!pace || current?.guidance?.kind !== 'walk') return;
    pace.resetCadence();
    const release = strap.holdAccelerometer();
    const stop = strap.onAccelerometer((batch) => pace.onBatch(batch));
    return () => {
      stop();
      release();
    };
  }, [strap, store, startMs, paused]);
  // A free walk, run, hike or treadmill keeps the strap's cadence too, and saves it as the current
  // app does (#3648). The same counted stream as the live readout, released while paused, and each
  // reading goes to the checkpoint so a kill keeps it.
  const freeStartMs = session?.mode === 'active' && logsCadence(session) ? session.startMs : null;
  useEffect(() => {
    if (!strap || !store || freeStartMs === null || paused) return;
    const current = store.getSnapshot().session;
    const log = current ? store.cadenceFor(current) : null;
    if (!log) return;
    log.reset();
    const release = strap.holdAccelerometer();
    const stop = strap.onAccelerometer((batch) => {
      log.onBatch(batch);
      store.pacerUpdated();
    });
    return () => {
      stop();
      release();
    };
  }, [strap, store, freeStartMs, paused]);
  return null;
}
/**
 * One value from the activity store, re-rendering the caller only when that value changes. `select`
 * must return a primitive or a stable reference (#4708).
 */
export function useActivitySelector<T>(select: (state: ActivityState) => T): T {
  const store = useContext(Context);
  const read = () => select(store?.getSnapshot() ?? emptyActivity);
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, read, () => select(emptyActivity));
}
export function useActivities() {
  const store = useContext(Context);
  const state = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    store?.getSnapshot ?? (() => emptyActivity),
    () => emptyActivity,
  );
  return {
    ...state,
    store,
    // A dead-lettered row is not waiting to upload; Sync health lists it apart.
    pending: waitingCount(state),
    failed: [
      ...failedItems(state),
      ...unreadableItems('unreadable', state.unreadable),
      ...keptItems(
        'unreadable',
        state.kept.filter((record) => !record.stale),
        KEPT_RECORDING_LABEL,
        KEPT_RECORDING_DETAIL,
      ),
      ...staleRecordingItems(state.kept),
    ],
  };
}
export function useActivityLogs(remote: HealthActivity[], from: string, to: string) {
  const activity = useActivities(),
    history = useHistoryQueue();
  const deleted = new Set(
    history.operations
      .filter((op) => op.domain === 'activity_logs')
      .map((op) => String(op.payload.id)),
  );
  const ids = [
    ...remote
      .filter((row) => {
        const saved = activity.rows.find((item) => !item.pending && item.payload.id === row.id);
        return (
          !saved ||
          Object.entries(saved.payload).every(
            ([key, value]) => value === undefined || sameActivityValue(key, row[key], value),
          )
        );
      })
      .map((row) => row.id),
    ...deleted,
  ]
    .sort()
    .join(',');
  useEffect(() => {
    void activity.store?.reconcile(ids.split(',')).catch(() => {});
  }, [activity.store, ids]);
  const rows = new Map(remote.map((row) => [row.id, row]));
  for (const row of activity.rows) {
    if (
      row.payload.date < from ||
      row.payload.date > to ||
      (!row.pending && ids.split(',').includes(row.payload.id))
    ) {
      continue;
    }
    const p = row.payload;
    rows.set(
      p.id,
      activityHistorySpec.schema.shape.activityLogs.element.parse({
        ...p,
        title: p.title,
        distanceKm: p.distanceKm ?? null,
        durationMin: p.durationMin ?? null,
        caloriesBurned: overlayCalories(p, rows.get(p.id)),
        source: 'manual',
      }),
    );
  }
  return [...rows.values()]
    .filter((row) => !deleted.has(row.id))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || (b.startTime ?? '').localeCompare(a.startTime ?? ''),
    );
}

export function useMeasuredRunCompletion(
  days:
    | {
        date: string;
        runId: string;
        status: string;
        targetMin?: number | null;
        countedMin: number;
        met: boolean;
        creditedId: string | null;
        activities: {
          id: string;
          title: string;
          activityType: string;
          durationMin: number | null;
          effortMin: number | null;
        }[];
      }[]
    | undefined,
) {
  const activity = useActivities(),
    asked = useRef(new Set<string>());
  useEffect(() => {
    if (!activity.ready || !days) {
      return;
    }
    for (const day of days) {
      const result = heartHealthRescore(
        { status: day.status },
        {
          targetMin: day.targetMin ?? null,
          countedMin: day.countedMin,
          met: day.met,
          credited: day.activities.find((row) => row.id === day.creditedId) ?? null,
        },
      );
      if (result.action !== 'complete' || asked.current.has(day.runId)) {
        continue;
      }
      asked.current.add(day.runId);
      void activity
        .store!.completeRun(day.date, {
          id: day.runId,
          status: 'completed',
          activityLogId: result.activityLogId,
          completedAs: result.completedAs,
        })
        .catch(() => asked.current.delete(day.runId));
    }
  }, [activity.ready, activity.store, days]);
}
