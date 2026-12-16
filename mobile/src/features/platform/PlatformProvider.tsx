import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { restFeedback } from '../../integrations/feedback/haptics';
import { armRestEnd, disarmRestEnd } from '../../integrations/feedback/beep';
import { randomUUID } from 'expo-crypto';
import { useAccountContext } from '../account/AccountProvider';
import { useLocalStorage } from '../../core/storage/StorageProvider';
import { useJournalSelector } from '../workouts/logging/WorkoutJournalProvider';
import { selectJournalReady, selectWorkouts } from '../workouts/logging/journal-selectors';
import { useActivities } from '../activities/data/ActivityProvider';
import { PlatformStore } from './data/PlatformStore';
import { CalendarStore } from './data/CalendarStore';
import { AlertScheduler } from './data/AlertScheduler';
import { anyMealReminderOn, planAlerts } from './data/alert-plan';
import { weeklyCheckAlertOf } from './data/weekly-check';
import { useMealEstimateReminders } from '../meal-plans/useMealEstimateReminders';
import { useDailyReminders } from './useDailyReminders';
import { useWeeklyCheck } from './useWeeklyCheck';
import { useMealTypes } from '../nutrition/data/NutritionProvider';
import { useRingBatteryAlertOn } from '../devices/useRingBatteryAlertOn';
import {
  nativeAlerts,
  alertPermission,
  observeAlerts,
} from '../../integrations/notifications/platform';
import { nativeCalendar } from '../../integrations/calendar/platform';

const Context = createContext<{
  store: PlatformStore | null;
  calendar: CalendarStore | null;
  alertError: string | null;
  permission: boolean;
  enableAlerts: (key?: 'walkCues') => Promise<void>;
  refresh: () => void;
  opened: Record<string, unknown> | null;
  /** True when a supplement, meal-group or day-review reminder is on (#3653). */
  dailyRemindersOn: boolean;
  /** True when any meal group has meal reminders on (#3434). */
  mealRemindersOn: boolean;
  /** True when the ring battery alert is on and the ring has a reading (#3434). */
  ringBatteryAlertOn: boolean;
  /** True when the Weekly targets Trial is on and has a reminder set (#4809). */
  weeklyCheckOn: boolean;
} | null>(null);
export function PlatformProvider({ children }: PropsWithChildren) {
  const { dataReader } = useAccountContext(),
    storage = useLocalStorage();
  const journalWorkouts = useJournalSelector(selectWorkouts),
    journalReady = useJournalSelector(selectJournalReady),
    activity = useActivities();
  const [tick, setTick] = useState(0),
    [permission, setPermission] = useState(false);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, unknown> | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  // Null while the day's meals cannot be known yet: the last answer stands, so a reminder already
  // on screen is not cancelled by an app start that has not loaded its meals.
  const mealReminders = useMealEstimateReminders();
  const lastMealReminders = useRef<NonNullable<typeof mealReminders>>([]);
  if (mealReminders) lastMealReminders.current = mealReminders;
  const daily = useDailyReminders(lastMealReminders.current);
  const mealRemindersOn = anyMealReminderOn(useMealTypes());
  const ringBatteryAlertOn = useRingBatteryAlertOn();
  const weeklyCheck = useWeeklyCheck();
  const requestedRestPermission = useRef<string | null>(null);
  const requestedCuePermission = useRef<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const stores = useMemo(() => {
    if (!dataReader) return { settings: null, calendar: null };
    const accountStorage = storage.account(dataReader.origin, dataReader.userId);
    return {
      settings: new PlatformStore(accountStorage, randomUUID),
      calendar: new CalendarStore(accountStorage, nativeCalendar),
    };
  }, [storage, dataReader]);
  const scheduler = useMemo(() => new AlertScheduler(nativeAlerts), []);
  const state = useSyncExternalStore(
    stores.settings?.subscribe ?? (() => () => {}),
    stores.settings?.getSnapshot ?? (() => null),
    () => null,
  );
  useEffect(() => {
    void stores.settings?.initialize();
    void stores.calendar?.initialize();
    return () => stores.calendar?.cancel();
  }, [stores]);
  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const allowed = await alertPermission();
        if (active) {
          setPermission(allowed);
          setTick((value) => value + 1);
        }
      } catch {
        if (active) setPermission(false);
      }
    }
    void check();
    const listener = AppState.addEventListener('change', (value) => {
      setForeground(value === 'active');
      if (value === 'active') void check();
    });
    let unsubscribe: (() => void) | undefined;
    void observeAlerts((data) => {
      if (active) setOpened(data);
    })
      .then((fn) => {
        if (active) unsubscribe = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      listener.remove();
      unsubscribe?.();
    };
  }, []);
  // A paused workout's rest is not running down: no cue, until Resume moves its end on (#3255).
  const restWorkout = journalWorkouts.find(
    (x) => x.status === 'active' && x.rest && x.timers.restCues && x.pausedAt == null,
  );
  const restDeadline = restWorkout?.rest?.endsAt;
  const restCueId = restWorkout?.rest
    ? `${restWorkout.id}:${restWorkout.rest.startedAt}:${restWorkout.rest.endsAt}`
    : null;
  const permissionScope = state?.settings.scope;
  useEffect(() => {
    if (
      !foreground ||
      !permissionScope ||
      restDeadline === undefined ||
      restDeadline <= Date.now() ||
      permission ||
      requestedRestPermission.current === permissionScope
    )
      return;
    requestedRestPermission.current = permissionScope;
    void alertPermission(true)
      .then((allowed) => {
        if (mounted.current) {
          setPermission(allowed);
          setTick((value) => value + 1);
        }
      })
      .catch(() => {});
  }, [foreground, permissionScope, restDeadline, permission]);
  // A guided walk or test with cues on asks for notification permission once at its start, as a rest
  // does above, so the block-change cues can sound with the phone in a pocket (#3647).
  const cuedActivity =
    state?.settings.walkCues &&
    activity.session?.mode === 'active' &&
    activity.session.guidance &&
    activity.session.startMs !== null
      ? `${permissionScope}:${activity.session.startMs}`
      : null;
  useEffect(() => {
    if (!foreground || !cuedActivity || permission || requestedCuePermission.current === cuedActivity)
      return;
    requestedCuePermission.current = cuedActivity;
    void alertPermission(true)
      .then((allowed) => {
        if (mounted.current) {
          setPermission(allowed);
          setTick((value) => value + 1);
        }
      })
      .catch(() => {});
  }, [foreground, cuedActivity, permission]);
  useEffect(() => {
    if (
      !foreground ||
      !restCueId ||
      restDeadline === undefined ||
      restDeadline <= Date.now()
    )
      return;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') restFeedback(restCueId);
    }, restDeadline - Date.now());
    return () => clearTimeout(timer);
  }, [foreground, restCueId, restDeadline]);
  // Not tied to `foreground`: picture-in-picture reads as background, and that is exactly when
  // the native cue is needed (#3110).
  useEffect(() => {
    if (!restCueId || restDeadline === undefined || restDeadline <= Date.now()) return;
    armRestEnd(restDeadline);
    return () => disarmRestEnd();
  }, [restCueId, restDeadline]);
  const serialized =
    state?.ready && permission
      ? JSON.stringify(
          planAlerts(
            state.settings,
            journalWorkouts,
            activity.session,
            Date.now(),
            lastMealReminders.current,
            daily.input,
            daily.clock,
            weeklyCheck ?? null,
          ),
        )
      : '[]';
  // Undefined while the Trial switch or the saved reminder is unread: the scheduled reminder stays as it is.
  const holdWeekly = weeklyCheck === undefined;
  const weeklyScope = state?.settings.scope ?? null;
  useEffect(() => {
    let active = true;
    void scheduler.reconcile(
      JSON.parse(serialized),
      holdWeekly && weeklyScope ? weeklyCheckAlertOf(weeklyScope) : undefined,
    ).then(
      () => {
        if (active) setAlertError(null);
      },
      () => {
        if (active)
          setAlertError('Could not update alerts. Retry from integration settings.');
      },
    );
    return () => {
      active = false;
    };
  }, [serialized, tick, scheduler, holdWeekly, weeklyScope]);
  useEffect(
    () => () => {
      void scheduler.reconcile([]).catch(() => {});
    },
    [scheduler],
  );
  useEffect(() => {
    if (state?.ready && journalReady)
      void stores.calendar?.sync(journalWorkouts, state.settings).catch(() => {});
  }, [state, stores.calendar, journalReady, journalWorkouts, tick]);
  const enableAlerts = useCallback(
    async (key?: 'walkCues') => {
      if (!stores.settings) throw new Error('Sign in to enable alerts.');
      const allowed = await alertPermission(true);
      setPermission(allowed);
      if (!allowed)
        throw new Error('Allow notifications in phone settings to receive alerts.');
      if (key) await stores.settings.configure({ [key]: true });
      setTick((value) => value + 1);
    },
    [stores.settings],
  );
  const value = useMemo(
    () => ({
      store: stores.settings,
      calendar: stores.calendar,
      alertError,
      permission,
      enableAlerts,
      refresh: () => setTick((value) => value + 1),
      opened,
      dailyRemindersOn: daily.on,
      mealRemindersOn,
      ringBatteryAlertOn,
      weeklyCheckOn: !!weeklyCheck,
    }),
    [stores, alertError, permission, opened, enableAlerts, daily.on, mealRemindersOn, ringBatteryAlertOn, weeklyCheck],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
const empty = () => null;
const noSubscribe = () => () => {};
export function usePlatformIntegrations() {
  const context = useContext(Context);
  if (!context) throw new Error('PlatformProvider is required.');
  const state = useSyncExternalStore(
    context.store?.subscribe ?? noSubscribe,
    context.store?.getSnapshot ?? empty,
    empty,
  );
  const calendarState = useSyncExternalStore(
    context.calendar?.subscribe ?? noSubscribe,
    context.calendar?.getSnapshot ?? empty,
    empty,
  );
  return { ...context, state, calendarState };
}
