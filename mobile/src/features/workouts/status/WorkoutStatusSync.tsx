import { useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import {
  alertPermission,
  alertPermissionAskable,
} from '../../../integrations/notifications/platform';
import { workoutStatus } from '../../../integrations/workout-status/platform';
import { useAccountContext } from '../../account/AccountProvider';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectJournalReady, selectReadyActiveWorkout } from '../logging/journal-selectors';
import {
  accountScopeDecision,
  routeOpen,
  shouldAskPermission,
  startingScope,
  statusDelay,
} from './sync-decisions';
import {
  clearWorkoutStatus,
  createWorkoutStatusReporter,
} from './workout-status';

// A burst of journal writes (a set logged, its rest started) becomes one update.
const DEBOUNCE_MS = 250;

/**
 * Clears the notification when the account goes: signed out, or a different one. It sits above
 * the screens that remount on a change of account, so it sees the change they cannot. A token
 * refresh (no reader, still signed in) leaves a live workout's notification alone.
 */
export function WorkoutStatusAccountGuard() {
  const { state, dataReader } = useAccountContext();
  const userId = dataReader?.userId ?? null;
  const scope = useRef(startingScope);
  useEffect(() => {
    const decision = accountScopeDecision(scope.current, state.status, userId, state.hasSession);
    scope.current = decision.scope;
    if (decision.clear) clearWorkoutStatus(workoutStatus);
  }, [state.status, state.hasSession, userId]);
  return null;
}

/**
 * Drives the Android workout notification from the journal (#3249). It renders nothing: it shows,
 * updates and clears the notification as the active workout changes, reconciles it when the app
 * starts after a process kill, and routes a tap on it to the workout it names.
 */
export function WorkoutStatusSync({
  onWorkout,
  onWorkoutTab,
}: {
  onWorkout: (id: string) => void;
  onWorkoutTab: () => void;
}) {
  const ready = useJournalSelector(selectJournalReady);
  const controllerNow = useJournalSelector((_, controller) => controller);
  const reporter = useMemo(() => createWorkoutStatusReporter(workoutStatus), []);
  const active = useJournalSelector(selectReadyActiveWorkout);
  const activeId = active?.id ?? null;
  const latest = useRef(active);
  latest.current = active;

  // The first update after the journal loads is the reconcile and goes at once; later ones wait
  // for the burst to settle, except away from the app, where no timer would fire.
  const reconciled = useRef(false);
  useEffect(() => {
    if (!ready) return;
    const send = () => {
      reconciled.current = true;
      reporter.update(active);
    };
    const delay = statusDelay(AppState.currentState, reconciled.current, DEBOUNCE_MS);
    if (delay === null) {
      send();
      return;
    }
    const timer = setTimeout(send, delay);
    return () => clearTimeout(timer);
  }, [ready, active, reporter]);

  // The permission is asked when a workout is started in this session, never at launch: a workout
  // already open when the app starts was reconciled above without asking.
  const baseline = useRef<{ id: string | null } | null>(null);
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (!baseline.current) {
      baseline.current = { id: activeId };
      return;
    }
    if (!workoutStatus || !activeId) return;
    let live = true;
    void (async () => {
      const ask = shouldAskPermission({
        moduleAvailable: true,
        startedHere: activeId !== baseline.current?.id,
        alreadyAsked: asked.current === activeId,
        canAskAgain: await alertPermissionAskable(),
      });
      if (!ask || !live) return;
      asked.current = activeId;
      if (await alertPermission(true)) {
        reporter.invalidate();
        reporter.update(latest.current);
      }
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [ready, activeId, reporter]);

  // A permission or Live Updates switch changed in system settings takes effect on return. Leaving
  // the app sends the latest state at once: a change made just before Home is still waiting on the
  // debounce above, and no timer fires while the app is away.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        if (ready) reporter.update(latest.current);
        return;
      }
      reporter.invalidate();
      if (ready) reporter.update(latest.current);
    });
    return () => listener.remove();
  }, [ready, reporter]);

  const pending = useRef<{ workoutId: string; resume: boolean } | null>(null);
  const open = useRef({ onWorkout, onWorkoutTab });
  open.current = { onWorkout, onWorkoutTab };
  const controller = useRef(controllerNow);
  controller.current = controllerNow;
  function route({ workoutId, resume }: { workoutId: string; resume: boolean }) {
    if (routeOpen(latest.current?.id ?? null, workoutId) === 'workout') {
      open.current.onWorkout(workoutId);
      // The paused notification's Resume button brings the app up and resumes it (#3255).
      if (resume && latest.current?.pausedAt != null) void controller.current?.resume(workoutId);
    } else open.current.onWorkoutTab();
  }
  useEffect(() => {
    let subscription: { remove(): void } | undefined;
    try {
      subscription = workoutStatus?.addListener('onOpen', (event) => {
        if (ready) route(event);
        else pending.current = event;
      });
    } catch {}
    return () => subscription?.remove();
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    let taken: { workoutId: string; resume: boolean } | null = null;
    try {
      taken = workoutStatus?.takeOpenRequest() ?? null;
    } catch {}
    const request = pending.current ?? taken;
    pending.current = null;
    if (request) route(request);
  }, [ready]);
  return null;
}
