import { z } from 'zod';
import {
  BACKGROUND_FAILED_NOTICE,
  runBackgroundRecording,
  type BackgroundNotification,
  type BackgroundRecorder,
  type BackgroundState,
} from './background-recording';
import type { RoutePoint } from '@trainingai/shared/activity/route-encoding';
import {
  FIX_MAX_ACCURACY_M,
  FIX_MIN_MOVE_M,
  filterFix,
  initialFixFilterState,
  routePointsForDistance,
  speedCeilingMps,
} from '@trainingai/shared/activity/route-fix-filter';
import {
  computeAvgPaceSecPerKm,
  computeElevationChange,
  computeSplits,
  computeTotalDistanceKm,
} from '@trainingai/shared/activity/route-metrics';

export type { RoutePoint };
export const routePointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  ele: z.number().finite().optional(),
  acc: z.number().finite().nonnegative().optional(),
  t: z.number().finite(),
});

// What the location adapter can report besides a fix. "denied", "approximate" (precise location
// off) and "disabled" are the user's settings; "unavailable" is a build without the location module (the browser preview).
export type LocationProblem = 'denied' | 'approximate' | 'disabled' | 'unavailable' | 'failed';
export type LocationSource = {
  watch(handlers: {
    fix(point: RoutePoint): void;
    problem(problem: LocationProblem): void;
  }): Promise<() => void>;
  // Recording with the screen locked, where the build has it (#2846). Absent in the browser preview.
  background?: BackgroundRecorder;
};

// Which fixes reach the route. The current app's watcher only dropped fixes under 5 m from the last
// one (`distanceFilter: 5` in `lib/activity/gps-tracking.ts`); that let a poor fix, or a walker
// standing inside the phone's own error circle, add distance (a 2.4 km walk saved as 4.61 km, #4235).
// The rules are `filterFix` in the shared package: an accuracy gate, a settled start, a movement
// floor and a speed ceiling for the activity. Android's own distance filter would also stop the
// fixes, and with them any sign that the signal is still there, so the filter is applied here and
// the dropped fixes still count as signal.
export const ROUTE_DISTANCE_FILTER_M = FIX_MIN_MOVE_M;
// Stateless form, with no speed-recovery memory; the store keeps that state with `filterFix`.
export function keepsFix(last: RoutePoint | undefined, next: RoutePoint, activityTypeId?: string) {
  return filterFix(last, initialFixFilterState, next, speedCeilingMps(activityTypeId)).keep;
}

// What the recording screen reads from the watcher. `now` is the readout's clock: it is set when
// the watcher starts and on every fix, then every 5 s, so distance and active time always move
// together. Left to the 5 s tick alone, it kept the time from before a pause for up to 5 s after
// Resume, and live pace read 0:00/km (#3093 review).
export type RouteWatchState = {
  problem: LocationProblem | null;
  lastFixMs: number | null;
  /** The last fix that was usable: kept, or good enough that only standing still dropped it. */
  lastUsableMs?: number | null;
  /** When watching began, the clock for "fixes arrive but none was ever usable". */
  startedMs?: number;
  now: number;
};
/**
 * Whether a fix the store has just judged counts as a usable signal. A kept fix does; so does a
 * fix within the accuracy gate that the movement floor dropped, because a walker standing still
 * gets good fixes that add nothing. Only fixes too poor to use (indoors, among tall buildings)
 * leave the signal "weak".
 */
export function fixIsUsable(point: RoutePoint, kept: unknown) {
  return !!kept || point.acc === undefined || point.acc <= FIX_MAX_ACCURACY_M;
}
export const ROUTE_CLOCK_TICK_MS = 5000;
// Starts the location source and feeds each fix to the store. Returns the stop function. Kept
// apart from React so the clock can be tested with fake timers; `useRouteRecording` wraps it.
export function watchRoute(
  source: LocationSource,
  sink: { appendFix(point: RoutePoint): unknown },
  onState: (state: RouteWatchState) => void,
  clock: () => number = Date.now,
) {
  let cancelled = false,
    stop: (() => void) | null = null,
    state: RouteWatchState = { problem: null, lastFixMs: null, lastUsableMs: null, startedMs: clock(), now: clock() };
  const publish = (patch: Partial<RouteWatchState>) => {
    if (!cancelled) {
      state = { ...state, ...patch };
      onState(state);
    }
  };
  publish({});
  source
    .watch({
      fix: (point) => {
        if (cancelled) {
          return;
        }
        const kept = sink.appendFix(point);
        const at = clock();
        publish({
          problem: null,
          lastFixMs: at,
          ...(fixIsUsable(point, kept) ? { lastUsableMs: at } : {}),
          now: at,
        });
      },
      problem: (problem) => publish({ problem }),
    })
    .then(
      (remove) => (cancelled ? remove() : (stop = remove)),
      () => publish({ problem: 'failed' }),
    );
  const timer = setInterval(() => publish({ now: clock() }), ROUTE_CLOCK_TICK_MS);
  return () => {
    cancelled = true;
    stop?.();
    clearInterval(timer);
  };
}

/**
 * The watch state while the foreground service is the source of fixes. The screen-on watcher stands
 * down then, so nothing else would move `lastFixMs`: the status would stay "searching" and the
 * pace tile at zero for the whole walk. Each fix the service delivers goes through `fix`, and the
 * clock tick lets "GPS signal lost" show when the service goes quiet.
 */
export function watchServiceFixes(
  onState: (state: RouteWatchState) => void,
  clock: () => number = Date.now,
) {
  let stopped = false,
    state: RouteWatchState = { problem: null, lastFixMs: null, lastUsableMs: null, startedMs: clock(), now: clock() };
  const publish = (patch: Partial<RouteWatchState>) => {
    if (!stopped) {
      state = { ...state, ...patch };
      onState(state);
    }
  };
  const timer = setInterval(() => publish({ now: clock() }), ROUTE_CLOCK_TICK_MS);
  return {
    /** `usable` is `fixIsUsable` for the fix just delivered; omitted, the fix counts as usable. */
    fix(usable = true) {
      const at = clock();
      publish({ problem: null, lastFixMs: at, ...(usable ? { lastUsableMs: at } : {}), now: at });
    },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

/**
 * The service run `useRouteRecording` mounts: the service's fixes reach the store and also feed the
 * watch state. Returns the stop function.
 */
export function runServiceRecording(
  recorder: BackgroundRecorder,
  sink: { appendFix(point: RoutePoint): unknown },
  notification: BackgroundNotification,
  onBackground: (state: BackgroundState) => void,
  onWatch: (state: RouteWatchState) => void,
  clock: () => number = Date.now,
) {
  const feed = watchServiceFixes(onWatch, clock);
  // When the service does not start, the screen-on watcher drives the watch state. The feed's own
  // tick would keep overwriting it with an empty state, flipping the status and clearing the problem
  // the AppState retry keys on.
  const stop = runBackgroundRecording(
    recorder,
    sink,
    notification,
    (state) => {
      if (state === 'failed' || state === 'skipped') {
        feed.stop();
      }
      onBackground(state);
    },
    (point, kept) => feed.fix(fixIsUsable(point, kept)),
  );
  return () => {
    feed.stop();
    stop();
  };
}

export type GpsStatus = LocationProblem | 'paused' | 'searching' | 'weak' | 'lost' | 'tracking';
// No fix for this long reads as a dropped signal rather than standing still: the adapter asks
// for a fix every few seconds whether or not the walker moves.
export const GPS_LOST_AFTER_MS = 30_000;

export function gpsStatus({
  problem,
  paused,
  points,
  lastFixMs,
  lastUsableMs,
  startedMs,
  now,
}: {
  problem: LocationProblem | null;
  paused: boolean;
  points: number;
  lastFixMs: number | null;
  lastUsableMs?: number | null;
  startedMs?: number;
  now: number;
}): GpsStatus {
  if (paused) {
    return 'paused';
  }
  if (problem) {
    return problem;
  }
  if (lastFixMs === null) {
    return 'searching';
  }
  const fresh = now - lastFixMs <= GPS_LOST_AFTER_MS;
  // Fixes keep arriving but none has been usable for this long: indoors, or among tall buildings.
  // Distance is paused, and the screen says so rather than "Waiting for GPS".
  const usableSince = lastUsableMs ?? startedMs;
  if (fresh && usableSince != null && now - usableSince > GPS_LOST_AFTER_MS) {
    return 'weak';
  }
  if (points === 0) {
    return 'searching';
  }
  return fresh ? 'tracking' : 'lost';
}

// What the guided walk shows under its timer when there is no distance yet.
export const gpsProblemText: Record<Exclude<GpsStatus, 'tracking' | 'paused'>, string> = {
  searching: 'Waiting for GPS',
  weak: 'Weak GPS signal · distance paused',
  lost: 'GPS signal lost',
  denied: 'Location permission is off',
  approximate: 'Precise location is off',
  disabled: 'Location services are off',
  unavailable: 'GPS is not available on this device',
  failed: 'GPS stopped',
};
export const gpsStatusText: Record<GpsStatus, string> = {
  paused: 'Paused',
  tracking: 'Recording',
  searching: `Recording · ${gpsProblemText.searching}`,
  weak: gpsProblemText.weak,
  lost: `Recording · ${gpsProblemText.lost}`,
  denied: `Recording time only · ${gpsProblemText.denied}`,
  approximate: `Recording time only · ${gpsProblemText.approximate}`,
  disabled: `Recording time only · ${gpsProblemText.disabled}`,
  unavailable: `Recording time only · ${gpsProblemText.unavailable}`,
  failed: `Recording time only · ${gpsProblemText.failed}`,
};

// The live readout, from the same functions the current app's activity screen uses
// (`lib/stores/activity-store.ts` appendPoint, `run-active-screen.tsx`). Distance is null until
// the first fix, so "no fix yet" never reads as 0 km; one fix and no movement is a real 0.
export function liveRouteStats(recorded: RoutePoint[], activeSec: number, activityTypeId?: string) {
  // The same spike removal and smoothing the saved summary applies, so the screen and the saved row agree.
  const points = routePointsForDistance(recorded, activityTypeId);
  if (points.length === 0) {
    return { distanceKm: null, paceSecPerKm: null, gainM: null, lossM: null, splits: [] };
  }
  const distanceKm = computeTotalDistanceKm(points);
  const elevation = points.length > 1 ? computeElevationChange(points) : null;
  return {
    distanceKm,
    paceSecPerKm: computeAvgPaceSecPerKm(distanceKm, activeSec),
    gainM: elevation?.gainM ?? null,
    lossM: elevation?.lossM ?? null,
    splits: computeSplits(points),
  };
}

// Only a recording that moves records a route: a manual distance-based activity, an outdoor guided
// walk, or a distance test (Cooper, 6MWT), whose distance comes from GPS as in the current app's
// `test-active.tsx` (#3641). A test is distance-based exactly when its protocol captures distance.
export function routeEligible(session: {
  type: { isDistanceBased: boolean };
  guidance?: { kind: string };
}) {
  return (
    session.type.isDistanceBased &&
    (!session.guidance || session.guidance.kind === 'walk' || session.guidance.kind === 'test')
  );
}
/**
 * Which foreground service an activity runs, from Start to Finish or Discard (#3595). One at a
 * time: a GPS recording runs the location service, whose process also keeps the strap's link alive;
 * anything else with a paired strap runs the connected-device service, which needs no location
 * permission. A GPS recording whose location service had nothing to start (location denied or off)
 * falls back to the connected-device one, so its strap still survives the background. With no
 * strap and no GPS there is nothing for a service to keep alive.
 */
export type ActivityServiceKind = 'location' | 'connected-device';
export function activityServiceKind(
  session: { mode: string; type: { isDistanceBased: boolean }; guidance?: { kind: string } },
  { strapPaired, locationSkipped }: { strapPaired: boolean; locationSkipped: boolean },
): ActivityServiceKind | null {
  if (session.mode !== 'active') {
    return null;
  }
  if (routeEligible(session) && !locationSkipped) {
    return 'location';
  }
  return strapPaired ? 'connected-device' : null;
}
/** The screen-on notice when Android refused the service the activity runs, GPS or indoor. */
export function activityServiceNotice(
  kind: ActivityServiceKind | null,
  state: Record<ActivityServiceKind, BackgroundState>,
) {
  return kind && state[kind] === 'failed' ? BACKGROUND_FAILED_NOTICE : null;
}
export function recordsRoute(session: {
  mode: string;
  pauseStartMs: number | null;
  type: { isDistanceBased: boolean };
  guidance?: { kind: string };
}) {
  return session.mode === 'active' && session.pauseStartMs === null && routeEligible(session);
}
