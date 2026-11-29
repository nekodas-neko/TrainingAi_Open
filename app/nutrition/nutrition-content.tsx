"use client";

import type { WeeklyDay } from '@/components/nutrition/weekly-nutrition-days';
import { useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from "react";
import { savePreference } from '@/lib/user/preferences-sync'
import { useSearchParams } from "next/navigation";
import { useTransitionRouter } from "@/lib/view-transition";
import { useDayRolloverRefresh } from "@/components/shell/local-day-provider";
import { useRefreshOnTabShow, useTabVisibility } from "@/components/shell/tab-visibility";
import { useDrag } from "@use-gesture/react";
import { AnimatePresence, motion } from "motion/react";
import { Settings, ChevronLeft, ChevronRight } from "lucide-react";
import { DayToolsSection } from "@/components/nutrition/day-tools-section";
import { MIN_LOGGED_DAYS } from "@trainingai/shared/nutrition/adaptive-tdee";
import { budgetProvenance } from "@trainingai/shared/nutrition/calorie-balance";
import { MealCard } from "@/components/nutrition/meal-card";
import { useSavedMealSummaries } from "@/lib/hooks/use-saved-meal-summaries";
import { FoodLoggerSheet } from "@/components/nutrition/food-logger-sheet";
import { QuickEditLogSheet } from "@/components/nutrition/quick-edit-log-sheet";
// LB-129 — STATIC on purpose, and reverting it to `dynamic` reopens the bug.
//
// This screen is itself a lazily-loaded chunk (the shell code-splits every tab and warms them on
// idle), so a second `dynamic({ ssr: false })` nested inside it kept almost nothing out of the
// initial bundle and bought a chunk boundary that demonstrably does not resolve. Measured: flip
// from Home to `/nutrition?review=day` the instant the route boundary settles and the sheet's
// chunk NEVER loads — `reviewOpen` goes true, the element is in the tree, and the component body
// never runs. Wait 1.5s before the same flip and it opens. That is the whole of "the first tap of
// a session does nothing".
import { EndOfDayReview } from "@/components/nutrition/end-of-day/end-of-day-review";
import { ScreenHeader } from "@/components/shell/screen-header";
import type { MealType, FoodLogWithItem, NutritionTargets, MealPlan } from "@trainingai/shared/types/nutrition";
import { useSupplements } from "@/lib/hooks/use-supplements";
import { toast } from "sonner";
import { cachedFetch, readCacheSync, isBodyMetadataFresh } from "@/lib/sqlite/cache";
import { invalidateNutritionWrite } from "@/lib/cache-groups";
import { TTL_MEDIUM, TTL_LONG, ENERGY_BALANCE_TTL } from '@trainingai/shared/cache-ttl';
import { todayInTz, shiftDateStr, formatDateDisplay, secondsSinceLocalMidnight } from '@trainingai/shared/date-utils';
import { reconcileMealReminders, cancelAllMealReminders } from "@/lib/meal-reminders";
import type { BodyMetaRow } from "@/app/api/body-metadata/route";
import type { NutritionAdherenceResponse } from "@/app/api/nutrition/adherence/route";
import { getLocalStore } from "@/lib/local-store";
import { pushThenRevalidate } from "@/lib/local-store/push-then-revalidate";
import { EnergyCard } from "@/components/nutrition/energy-card";
import { ActivePlanCard } from "@/components/nutrition/active-plan-card";
import { useEstimatedMeals, notifyPlanMealAnswersChanged } from "./use-estimated-meals";
import { MealPlanReviewCard } from "@/components/nutrition/meal-plan-review-card";
import { MealPlanSheets } from "@/components/nutrition/meal-plan-sheets";
import { NutritionSettingsSheet } from "@/components/nutrition/nutrition-settings-sheet";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { MealPlansResponse } from "@/app/api/nutrition/meal-plans/route";
import type { EnergyBalanceResponse } from "@/app/api/nutrition/energy-balance/route";
import { useEnergyBalanceRefetch } from "./use-energy-balance-refetch";
import { useNutritionDerivedRefresh } from "./use-nutrition-derived-refresh";
import { useNutritionTargetsRefresh } from "./use-nutrition-targets-refresh";
import { WaterLogSheet } from "@/components/profile/water-log-sheet";
import { mealTypeForHour } from "@trainingai/shared/nutrition/log-plan-meal";
import { NutritionActionRow } from "@/components/nutrition/nutrition-action-row";
import { useFoodLogsLoader } from "./use-food-logs-loader";
import { useUserTimezone } from "@/components/shell/user-timezone-provider";
import { useScrollRestoration } from "@/lib/hooks/use-scroll-restoration";
import { logError } from '@/lib/observability/log-error'

const MEAL_PLAN_REVIEW_DAYS = 28;

/** True once the active plan has gone a review window without being looked at. Reads the date the
 *  server already sends rather than costing another round trip — there is no cron layer, so the
 *  check happens when the tab opens. */
function isPlanStale(plan: MealPlan): boolean {
  const last = plan.lastReviewedAt ?? plan.generatedAt;
  const ms = Date.now() - new Date(last).getTime();
  return ms > MEAL_PLAN_REVIEW_DAYS * 86_400_000;
}

const EMPTY_LOGS: FoodLogWithItem[] = [];

/** RV-208 ④. `'long'` — `Saturday 26 September` — is the ONE form a day-scoped header takes, and
 *  this is the surface that has to change to reach it: Health → Day already ships it (`long`) and
 *  the week-day sheet was a third form (`weekday-date-long`, `Saturday 26 Sept`). `'weekday-date'`
 *  was the narrowest of the three and it is the one with the stray comma — `en-AU` puts one after a
 *  SHORT weekday and not after a long one, which `formatDateDisplay`'s own docstring records. */
function formatDateLabel(dateStr: string, todayStr: string): string {
  if (dateStr === todayStr) return 'Today';
  const yStr = shiftDateStr(todayStr, -1);
  if (dateStr === yStr) return 'Yesterday';
  return formatDateDisplay(dateStr, 'long');
}

export default function NutritionContent({ userId }: { userId?: string }) {
  const tz = useUserTimezone();
  // RV-36. The only deeper push from this tab is `/coach?scope=nutrition`; every other routable
  // screen that scrolls at this viewport is a leaf, so re-entering one is a fresh arrival that
  // correctly starts at the top.
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollRestoration(scrollRef);
  const todayStr = todayInTz(tz);
  const searchParams = useSearchParams();
  const router = useTransitionRouter();
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const selectedDateRef = useRef(selectedDate);
  useEffect(() => { selectedDateRef.current = selectedDate; }, [selectedDate]);
  // Direction of the most recent date change (+1 = forward, -1 = back), used by
  // the AnimatePresence slide below — set by both the chevron buttons and the swipe.
  const dateChangeDirRef = useRef(1);

  const [mealTypes, setMealTypes] = useState<MealType[]>([]);
  const [logs, setLogs] = useState<FoodLogWithItem[]>([]);
  // Read by `openQuickEdit`, which takes an id so the diary row can stay on scalar props (Q-490).
  // A ref rather than a dep so the callback identity stays stable across every log change.
  const logsRef = useRef<FoodLogWithItem[]>([]);
  useEffect(() => { logsRef.current = logs; }, [logs]);
  // Which date `logs` currently holds data for. The anti-flicker guards in loadFoodLogs keep the
  // previous value when a fetch comes back empty, and without this they cannot tell a transient
  // empty response for the day on screen from the correct answer for a genuinely empty other day —
  // which is how yesterday's meals rendered on a fresh today after swiping back (Q-245).
  const logsDateRef = useRef<string | null>(null);
  const [targets, setTargets] = useState<NutritionTargets | null>(null);
  const [weeklyData, setWeeklyData] = useState<WeeklyDay[]>([]);
  const [adherence, setAdherence] = useState<NutritionAdherenceResponse | null>(null);
  const [todayWaterMl, setTodayWaterMl] = useState<number | null>(null);
  const [waterLogOpen, setWaterLogOpen] = useState(false);
  const [energyBalance, setEnergyBalance] = useState<EnergyBalanceResponse | null>(null);
  const [mealPlan, setMealPlan] = useState<MealPlan | null>(null);
  // DV-17: null is also the settled "no plan" answer, so it cannot mean "still loading".
  const [planLoaded, setPlanLoaded] = useState(false);
  const [planSetupOpen, setPlanSetupOpen] = useState(false);
  const [planReviewDismissed, setPlanReviewDismissed] = useState(false);
  const [planManageOpen, setPlanManageOpen] = useState(false);
  // Q-357: `MealPlanReviewCard` and `MealPlanSection` (now reached through `ActivePlanCard`)
  // are both `memo()`, and four inline arrows
  // here gave them a new identity every render, so both re-rendered on every keystroke elsewhere on
  // the screen while still reading as optimised. Setters only, so `[]` is stable by React's
  // guarantee.
  const dismissPlanReview = useCallback(() => setPlanReviewDismissed(true), []);
  const rebuildPlan = useCallback(() => { setPlanReviewDismissed(true); setPlanSetupOpen(true); }, []);
  const openPlanSetup = useCallback(() => setPlanSetupOpen(true), []);
  // Q-407: the primary "build me a plan" action is the conversation now. `scope=nutrition` gives the
  // coach the nutrition tool subset — a boundary it cannot cross, rather than a prompt asking it not
  // to. The stepper stays one tap away beneath it.
  const openPlanCoach = useCallback(() => router.push('/coach?scope=nutrition'), [router]);
  const openPlanManage = useCallback(() => setPlanManageOpen(true), []);
  const [planEditOpen, setPlanEditOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loggerOpen, setLoggerOpen] = useState(false);
  const [loggerMealTypeId, setLoggerMealTypeId] = useState<string | null>(null);
  const [editingLog, setEditingLog] = useState<FoodLogWithItem | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savedMealsOpen, setSavedMealsOpen] = useState(false);
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | null>(null);
  const [mealRemindersEnabled, setMealRemindersEnabled] = useState(true);
  // Q-112a: named for what it opens. It was `chatOpen`, a leftover from a chat surface that no
  // longer exists, so the call site read `onEndOfDay={() => setChatOpen(true)}` and every reader had
  // to already know those were the same thing.
  const [reviewOpen, setReviewOpen] = useState(false);

  // Seed from localStorage/SQLite cache synchronously before first paint so the
  // page renders with data immediately rather than showing a blank state.
  useLayoutEffect(() => {
    const today = todayStr;
    const types = readCacheSync<MealType[]>('nutrition-meal-types');
    if (types) setMealTypes(Array.isArray(types) ? types : []);
    const food = readCacheSync<FoodLogWithItem[]>(`nutrition-food-logs-${today}`);
    if (food) { setLogs(Array.isArray(food) ? food : []); logsDateRef.current = today; }
    const tgts = readCacheSync<NutritionTargets>('nutrition-targets');
    if (tgts) setTargets(tgts);
    const weekly = readCacheSync<WeeklyDay[]>('nutrition-weekly-summary');
    if (weekly) setWeeklyData(Array.isArray(weekly) ? weekly : []);
    const cachedAdherence = readCacheSync<NutritionAdherenceResponse>('nutrition-adherence');
    if (cachedAdherence) setAdherence(cachedAdherence);
    const meta = readCacheSync<{ today: BodyMetaRow | null }>('body-metadata');
    if (meta && isBodyMetadataFresh(meta, tz)) {
      if (meta.today?.waterMl != null) setTodayWaterMl(meta.today.waterMl);
    }
    const balance = readCacheSync<EnergyBalanceResponse>(`energy-balance:${today}`);
    if (balance) setEnergyBalance(balance);
    const plans = readCacheSync<MealPlansResponse>('meal-plans');
    if (plans) { setMealPlan(plans.plans.find(p => p.isActive) ?? null); setPlanLoaded(true); }
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem("ta_pref_meal_reminders");
    if (stored !== null) setMealRemindersEnabled(stored !== "false");
  }, []);

  useEffect(() => {
    // Two params, one destination. `?review=day` is the day review's own deep link (Q-112a — the
    // evening reminder and Home's banner both use it). `?chat=backfill` is the MEAL reminder's, and
    // it is still accepted because notifications already scheduled on the phone carry it: changing
    // `lib/meal-reminders.ts` only changes the ones scheduled from here on.
    if (searchParams.get("review") === "day" || searchParams.get("chat") === "backfill") setReviewOpen(true);
  }, [searchParams]);

  // Deep-link from the home/health timeline's meal card (Q-93) — jump straight to that day's
  // log. Only ever a past-or-today date coming from a real logged meal, but clamp defensively
  // since this is untrusted input from the URL.
  useEffect(() => {
    const d = searchParams.get("date");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= todayStr) setSelectedDate(d);
  }, [searchParams, todayStr]);

  const toggleMealReminders = (val: boolean) => {
    setMealRemindersEnabled(val);
    savePreference('mealReminders', val);
    if (val) {
      reconcileMealReminders(mealTypes, logs, new Date(), tz);
    } else {
      cancelAllMealReminders(mealTypes.map(mt => mt.id));
    }
  };

  // Food logs are read local-first (the on-device store is the source of truth):
  // render the local store immediately (includes not-yet-synced adds), then
  // reconcile with the server and hydrate the local store so history renders
  // offline next time. applyDelta preserves locally-pending rows. When there is
  // no local store (web), fall back to the server-only read.
  const loadFoodLogs = useFoodLogsLoader({ userId, logsDateRef, selectedDateRef, setLogs });

  // Date-dependent only: today's calories-burned-from-activity + the food log itself.
  // The mount-scoped fetches below (meal types, targets, weekly summary, adherence,
  // body-metadata) don't depend on selectedDate — see fetchMountData.
  const fetchData = useCallback(async (date?: string) => {
    const today = date ?? selectedDateRef.current;
    setLoading(true);
    try {
      // Q-417: an optimistic local paint of today's burn used to sit here, summing
      // `activity_logs.caloriesBurned` ahead of the `body-metadata` fetch that would correct it.
      // Nothing sequenced the two, so whichever resolved last won — and the local sum is much
      // narrower (no strength sessions, no steps, and a Guided Walk writes `caloriesBurned: null`),
      // which is how the ring came to show a budget 179 kcal below the bar on the same card. It is
      // deleted rather than sequenced because nothing reads that value on this screen any more:
      // the budget comes from `/api/nutrition/energy-balance`.
      // Date-scoped, so it belongs here rather than in the mount-scoped block below. Seeded
      // synchronously from the same key in the layout effect, so a revisit paints last-known
      // numbers instead of a skeleton.
      await Promise.all([
        loadFoodLogs(today),
        cachedFetch<EnergyBalanceResponse>(
          `energy-balance:${today}`, `/api/nutrition/energy-balance?date=${today}`, ENERGY_BALANCE_TTL,
          d => setEnergyBalance(d ?? null),
        ),
      ]);
    } catch { /* non-fatal */ }
    finally { setLoading(false); }
  }, [loadFoodLogs]);

  // RV-104: the weekly chart and the adherence figures, subscribed to their own invalidation so
  // no write path has to remember them. Returns the loader this mount fetch still calls.
  const refreshDerived = useNutritionDerivedRefresh(setWeeklyData, setAdherence);
  // RV-107: the macro targets, subscribed to `invalidateGoalRecommendations`'s eviction so the
  // rings stop banding against the previous target. Returns the loader this mount fetch calls.
  const refreshTargets = useNutritionTargetsRefresh(setTargets);

  // Mount-scoped (PERF-5) — these fetches don't depend on selectedDate, so they
  // previously all re-ran on every date-swipe (≈40 requests browsing back 5 days).
  const fetchMountData = useCallback(async () => {
    try {
      await Promise.all([
        cachedFetch<MealType[]>(
          'nutrition-meal-types', '/api/nutrition/meal-types', TTL_LONG,
          d => {
            const types = Array.isArray(d) ? d : [];
            setMealTypes(types);
            // Hydrate the offline mirror so a food log opened later without network still
            // groups under a real name/emoji instead of vanishing into an "Unknown" bucket.
            const store = userId ? getLocalStore(userId) : null;
            if (store && types.length) store.replaceMealTypes(types).catch(() => {});
          },
          // RV-67: every writer of this key is in `invalidateMealTypes()` — proof in the journal
          // entry — so a tab revisit inside the TTL is a real cache hit rather than a request.
          { freshWithinTtl: true },
        ),
        refreshTargets(),
        refreshDerived(),
        (async () => {
          // Local first — the plan has to render with no network, which is the whole point of
          // storing its names and macros on the device rather than just ids.
          const store = userId ? getLocalStore(userId) : null;
          if (store) {
            try {
              const local = await store.getActiveMealPlan();
              if (local) setMealPlan(local);
            } catch { /* local store not ready — the fetch below still runs */ }
          }
          await cachedFetch<MealPlansResponse>(
            'meal-plans', '/api/nutrition/meal-plans', TTL_MEDIUM,
            d => {
              setMealPlan(d?.plans.find(p => p.isActive) ?? null);
              if (d) setPlanLoaded(true);  // cachedFetch swallows !res.ok; undefined is not an answer
            },
          );
        })(),
        cachedFetch<{ today: BodyMetaRow | null }>(
          'body-metadata', '/api/body-metadata', TTL_MEDIUM,
          d => {
            if (isBodyMetadataFresh(d, tz)) setTodayWaterMl(d.today?.waterMl ?? null);
          },
        ),
      ]);
    } catch { /* non-fatal */ }
  }, [userId, tz, refreshDerived, refreshTargets]);

  // BF-177. Balance-only refetch; the hook carries why it is not `fetchData` and not a
  // client-side subtraction.
  const { refetch: refetchBalance, failed: balanceRefetchFailed, retry: retryBalance,
    refreshing: balanceRefreshing } = useEnergyBalanceRefetch(setEnergyBalance, selectedDateRef)

  const handleFoodLogged = useCallback((newLog?: FoodLogWithItem) => {
    if (newLog) {
      if (newLog.date && newLog.date !== selectedDateRef.current) return; // lands via cache invalidation
      setLogs(prev => [...prev, newLog])
      refetchBalance(selectedDateRef.current)
    } else {
      fetchData(selectedDateRef.current)
    }
  }, [fetchData, refetchBalance])

  // The obvious twin: an edit changes the logged calories, so the same subtraction is stale.
  const handleQuickEditSaved = useCallback((updated: FoodLogWithItem) => {
    setLogs(prev => prev.map(l => l.id === updated.id ? updated : l))
    refetchBalance(selectedDateRef.current)
  }, [refetchBalance])

  useEffect(() => { fetchMountData(); }, [fetchMountData, userId]);
  useEffect(() => { fetchData(selectedDate); }, [fetchData, selectedDate]);

  const { epoch: tabEpoch } = useTabVisibility();
  const { supplements, setSupplements, loading: supplementsLoading } = useSupplements(userId, tz, tabEpoch);
  const lastVisibleDayRef = useRef(todayStr);
  const catchUpToToday = useCallback(() => {
    const today = todayInTz(tz);
    if (lastVisibleDayRef.current !== today && selectedDateRef.current === lastVisibleDayRef.current) {
      // Midnight rolled while hidden and the user was on "today" — follow it,
      // as a fresh mount used to. fetchData re-runs via the [selectedDate] effect.
      lastVisibleDayRef.current = today;
      dateChangeDirRef.current = 1;
      setSelectedDate(today);
      return;
    }
    lastVisibleDayRef.current = today;
    fetchData(selectedDateRef.current);
  }, [fetchData, tz]);

  // BF-117: this screen already knew how to follow midnight, but only on the signal that fires
  // when the user navigates back to the tab. A resume onto a tab they never left bumps no epoch.
  useRefreshOnTabShow(catchUpToToday);
  useDayRolloverRefresh(catchUpToToday);

  // Local-first meal-type read: paint the mirrored names/emoji before the network cache
  // resolves, so a food log opened offline groups under a real meal type. `fetchMountData`'s
  // network read still runs and overwrites this with the authoritative server copy.
  useEffect(() => {
    const store = userId ? getLocalStore(userId) : null;
    if (!store) return;
    store.getMealTypes().then(types => {
      if (types.length) {
        setMealTypes(types.map(t => ({ ...t, userId: userId!, createdAt: new Date(0) })));
      }
    }).catch(() => {});
  }, [userId]);


  const totals = logs.reduce(
    (acc, l) => ({ calories: acc.calories + l.calories, proteinG: acc.proteinG + l.proteinG, carbsG: acc.carbsG + l.carbsG, fatG: acc.fatG + l.fatG }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
  );

  const logsByMealType = useMemo(() => {
    const m = new Map<string, FoodLogWithItem[]>();
    for (const l of logs) { const arr = m.get(l.mealTypeId) ?? []; arr.push(l); m.set(l.mealTypeId, arr); }
    return m;
  }, [logs]);
  const openLogger = useCallback((mealTypeId: string) => { setLoggerMealTypeId(mealTypeId); setLoggerOpen(true); }, []);
  const requestDeleteLog = useCallback((logId: string) => setConfirmDeleteLogId(logId), []);
  // BF-39: the diary heads a logged meal's rows with the meal's own name and photo. Local-first,
  // because `saved_meals` is a local-first domain — see the hook.
  const savedMeals = useSavedMealSummaries(userId);
  // By id: the diary row is the shared `FoodRow` now and passes scalars, so the lookup happens
  // here, where the logs live (Q-406).
  const openQuickEdit = useCallback((logId: string) => {
    setEditingLog(logsRef.current.find(l => l.id === logId) ?? null);
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    if (!confirmDeleteLogId) return;
    const id = confirmDeleteLogId;
    setConfirmDeleteLogId(null);
    const today = selectedDateRef.current;
    // Optimistically remove from UI
    setLogs(prev => prev.filter(l => l.id !== id));
    // A delete only ever affects today's log + the weekly-summary total — not the other
    // five mount-scoped fetches (meal types, targets, adherence, body-metadata, profile).
    const refreshAffected = () => {
      loadFoodLogs(today);
      // BF-177's third site, which that entry did not name: a delete changes intake, so the
      // balance's subtraction is stale exactly as it is after a log or an edit.
      refetchBalance(today);
      // The weekly chart used to be refetched by hand here, and only here — the asymmetry RV-104
      // found. `invalidateNutritionWrite()` above clears it, and `useNutritionDerivedRefresh`
      // reloads it off that signal for every write path, not just this one.
    };
    const store = userId ? getLocalStore(userId) : null;
    if (store) {
      try {
        await store.deleteFoodLog(id);
        await store.queueMutation({ userId: userId!, domain: 'food_logs', date: today, payload: { id, deleted: true } });
        // The mirror image of LB-4's bug, and the reason this site needed changing rather than
        // being held up as the correct one: invalidating ONLY after the push means an offline
        // delete repaints nothing at all, because `pushMutations` never resolves usefully with no
        // network. Both halves are needed — immediately for this device, again once the server has
        // the delete.
        const revalidate = async () => {
          await invalidateNutritionWrite().catch(() => {});
          refreshAffected();
        };
        void revalidate();
        pushThenRevalidate(userId!, revalidate);
        return;
      } catch (e) {
        // Fall through to the server delete rather than reporting failure (Q-216). This used to
        // toast and return, so a local-store throw left the row on the server with nothing queued
        // to remove it — the delete simply did not happen.
        logError('Food-log delete SQLite write failed, falling back to API:', e);
      }
    }
    // Web fallback — also the on-device recovery path when the local delete above threw.
    try {
      const res = await fetch(`/api/nutrition/food-logs/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
    } catch {
      toast.error('Failed to delete food entry');
      return;
    }
    await invalidateNutritionWrite();
    refreshAffected();
  }, [confirmDeleteLogId, loadFoodLogs, refetchBalance, userId]);

  /**
   * The day's budget and macro grams, both taken from `/api/nutrition/energy-balance` (Q-417/Q-323).
   *
   * **This used to be `targets.calories + activeEnergyKcalToday`, and it produced a third budget.**
   * Measured on the owner's screen: the zone bar two rows below said 2,180, Home's donut said
   * 2,451, and this ring said 2,001 — so the same card printed "Goal reached" against 2,014 eaten
   * while the card above it said "166 kcal left". Two separate faults fed it, and reading the
   * budget from the payload removes both at once:
   *
   *  - `nutrition_targets.calories` is the **rest-day floor**, not `restingBase + targetNet`, so
   *    adding movement to it was never the same quantity the rest of the app shows.
   *  - `activeEnergyKcalToday` is painted optimistically from the local store ahead of the
   *    `body-metadata` fetch, and **nothing sequences the two**. Whichever resolved last won; here
   *    the local one did, at 101 against the server's 551, because the local sum sees neither
   *    strength sessions nor steps and a Guided Walk writes `caloriesBurned: null` (Q-96).
   *
   * The date guard stays and is load-bearing for a different reason than before: the payload is
   * fetched per selected date, so a response for another day must not be read against this one.
   */
  const balanceForDate = energyBalance?.date === selectedDate ? energyBalance : null;
  const budget = balanceForDate?.balance ? budgetProvenance(balanceForDate.balance) : null;
  // #2071: no fallback. This used to fall back to the stored goal (`targets.calories`, the typed
  // `calorie_goal`) when the payload was missing — which is #2160's mismatch in its last hiding place:
  // a typed number shown as the day's budget. The budget is `calorieBudget`'s or nothing; null draws
  // "kcal" with no denominator rather than a figure the owner typed once.
  const effectiveCalorieGoal = budget?.total ?? null;
  // #2072. The assumed plan meals the day's totals include, local-first through the same rule as the
  // server's `intakeKcal`, so the ring's centre and its "left" are one total.
  const estimatedMeals = useEstimatedMeals({
    userId, date: selectedDate, mealTypes, logs,
    serverRows: balanceForDate?.balance?.estimatedMeals,
  });
  // #2921, #2960. The same rows, for the Active Plan card's calories.
  const countedEstimates = estimatedMeals.rows;
  // The estimate reads the plan from the local store; a plan switch or edit changes `mealPlan` here,
  // so tell it to re-read rather than waiting for the next answer.
  useEffect(() => { notifyPlanMealAnswersChanged(); }, [mealPlan]);
  const planCardRef = useRef<HTMLDivElement>(null);
  const goToPlanCard = useCallback(() => planCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), []);
  const earnedForSelectedDate = budget?.earned ?? null;
  // Q-323's remaining half: `scaled` is already computed server-side by `scaleMacrosForEarnedKcal`
  // (carbs and fat absorb the earned kcal in their existing ratio; protein is dosed per kg of
  // bodyweight and holds). The ring rendered `base`, so a day with 551 earned reported fat *over*
  // when it was well under. Never re-derive it here — that is the second implementation the
  // one-formula rule exists to stop.
  const scaledMacros = balanceForDate?.macroTargets?.scaled ?? null;
  const effectiveTargets = targets != null
    ? {
        ...targets,
        // The type needs a number; nothing reads `.calories` off this object for display — the budget
        // travels as `effectiveCalorieGoal` (energy card, log-food sheet, end-of-day review).
        calories: effectiveCalorieGoal ?? targets.calories,
        ...(scaledMacros ?? {}),
      }
    : targets;

  const bindDateSwipe = useDrag(
    ({ movement: [mx], last, velocity: [vx], event }) => {
      if (!last) return;
      // A drag that began on a swipe-action row belongs to that row (BF-45 ⑤). Both gestures are
      // horizontal and both fire from one touch, so without this a thumb revealing a food's Delete
      // also steps the diary to the next day — and the row it was reaching for is gone.
      if ((event?.target as Element | null)?.closest?.("[data-swipe-actions]")) return;
      if (Math.abs(mx) < 60 && vx < 0.5) return;
      if (mx < 0 && selectedDate < todayStr) {
        dateChangeDirRef.current = 1;
        setSelectedDate(shiftDateStr(selectedDate, 1));
      } else if (mx > 0) {
        dateChangeDirRef.current = -1;
        setSelectedDate(shiftDateStr(selectedDate, -1));
      }
    },
    { axis: "x", filterTaps: true, pointer: { touch: true } },
  );

  return (
    <div className="flex flex-col bg-page h-screen">
      {/* BF-24 ①: one band, not two. Artboard 1 draws a 26 px title with the DATE as its subtitle
          and the gear at the right; the shipped screen had a static "Food diary & macros" line that
          said nothing and pushed the date onto a second row of its own. The day chevrons stay —
          the drawing depicts a state, not the controls that reach it, and the swipe alone is not a
          discoverable affordance — but they sit on the subtitle line now, so the header is one
          band. Their hit area is 44 px with negative margins, so the row's height still comes from
          the text: bigger than the 28 px they shipped at, not smaller. */}
      <ScreenHeader>
        <div className="flex w-full items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-[26px] font-semibold leading-none tracking-[-0.02em]">Nutrition</h1>
            <div className="mt-1 flex items-center gap-0.5">
              <span className="text-[13px] text-muted-foreground">{formatDateLabel(selectedDate, todayStr)}</span>
              <button
                onClick={() => {
                  dateChangeDirRef.current = -1;
                  setSelectedDate(shiftDateStr(selectedDate, -1));
                }}
                aria-label="Previous day"
                className="-my-3 ml-1 flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground transition-[transform,background-color,color] duration-100 active:scale-95 active:bg-muted active:text-foreground motion-reduce:active:scale-100 motion-reduce:transition-none"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                onClick={() => {
                  if (selectedDate >= todayStr) return;
                  dateChangeDirRef.current = 1;
                  setSelectedDate(shiftDateStr(selectedDate, 1));
                }}
                aria-label="Next day"
                aria-disabled={selectedDate >= todayStr}
                className={`-my-3 flex h-11 w-11 items-center justify-center rounded-lg transition-[transform,background-color,color] duration-100 motion-reduce:active:scale-100 motion-reduce:transition-none ${selectedDate >= todayStr ? 'cursor-default text-muted-foreground/70' : 'text-muted-foreground active:scale-95 active:bg-muted active:text-foreground'}`}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <button
            onClick={() => setSettingsOpen(true)}
            aria-label="Nutrition settings"
            className="-mr-2 flex h-11 w-11 flex-none items-center justify-center text-muted-foreground transition-[transform,color] duration-100 active:scale-95 active:text-foreground motion-reduce:active:scale-100 motion-reduce:transition-none"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </ScreenHeader>

      {/* RV-36. This tab owns its own scroller and inherits nothing from `PullToSync`, which is
          where `useScrollRestoration` is called for the three screens that DO use it
          (`health-content`, `more-content`, `session-select-content`). Measured: `/more` → Profile
          details → back restored 840; `/nutrition` → `/coach` → back saved no key and returned 0.
          The hook takes a ref and nothing about it is tab-specific — wrapping this in `PullToSync`
          instead would also add a pull-to-refresh gesture nobody asked for. */}
      <div
        ref={scrollRef}
        {...bindDateSwipe()}
        data-swipe-carousel
        style={{ touchAction: "pan-y" }}
        className="flex-1 overflow-y-auto scrollbar-hide px-4 pt-5 pb-nav-safe space-y-5"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={selectedDate}
            initial={{ opacity: 0, x: dateChangeDirRef.current * 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -dateChangeDirRef.current * 24 }}
            transition={{ duration: 0.18 }}
            className="space-y-5"
          >
            {/* Artboard 1's energy block (BF-24 ②). Q-395b had already made the balance bar and the
                ring ONE section, two rows apart — the drawing makes them one card, and merging them
                surfaced that the two rows carried two different "left" numbers against two
                different budgets. `EnergyCard` keeps the burn-aware one; see its own comment.

                Guarded on the payload's own date: the swipe re-renders before the new date's fetch
                resolves, and showing the previous day's balance is worse than a skeleton. */}
            <EnergyCard
              data={energyBalance?.date === selectedDate ? energyBalance : null}
              isToday={selectedDate === todayStr}
              loading={loading}
              calories={totals.calories}
              proteinG={totals.proteinG}
              carbsG={totals.carbsG}
              fatG={totals.fatG}
              goalCalories={effectiveCalorieGoal}
              earnedKcal={earnedForSelectedDate}
              balanceStale={balanceRefetchFailed}
              balanceRefreshing={balanceRefreshing}
              onRetryBalance={retryBalance}
              targets={effectiveTargets}
              estimatedKcal={estimatedMeals.kcal}
              estimatedMeals={estimatedMeals.meals}
              onConfirmEstimate={selectedDate === todayStr && mealPlan ? goToPlanCard : undefined}
            />

            {/* Actions sit here, directly under the ring, rather than being reached by scroll depth
                (Q-237). My Foods is a library, not an action, and it used to be reachable only
                after scrolling past every meal card — so where it landed depended on how many meals
                the day had. Water was mid-scroll for the same reason. */}
            {/* Q-257: the bucket comes from `mealTypeForHour`, which is not a choice made here —
                it is how the saved-meals sheet and `logPlanMeal` already decide, and its doc comment
                says it is shared so the two cannot drift when meal-type hours change. A third rule
                would be that drift. Device hour, like both existing callers: "which meal am I eating
                right now" is about where the user physically is, and this is not a key that has to
                match server bucketing. */}
            {selectedDate === todayStr && (
              <NutritionActionRow
                todayWaterMl={todayWaterMl}
                canLogFood={mealTypes.length > 0}
                onLogFood={() => { const id = mealTypeForHour(mealTypes, Math.floor(secondsSinceLocalMidnight(tz) / 3600)); if (id) openLogger(id) }}
                onLogWater={() => setWaterLogOpen(true)}
                onOpenSavedMeals={() => setSavedMealsOpen(true)}
              />
            )}

            {selectedDate === todayStr && mealPlan && !planReviewDismissed && isPlanStale(mealPlan) && (
              <MealPlanReviewCard
                plan={mealPlan}
                maintenanceKcal={energyBalance?.maintenance?.source === 'calibrated'
                  ? energyBalance.maintenance.kcal : null}
                recommendedKcal={energyBalance?.target.recommendedKcal ?? null}
                onDismiss={dismissPlanReview}
                onRebuild={rebuildPlan}
              />
            )}

            {selectedDate === todayStr && (
              <div ref={planCardRef} className="scroll-mt-4">
              <ActivePlanCard
                plan={mealPlan}
                onPlanChanged={setMealPlan}
                loading={loading && !planLoaded}
                mealTypes={mealTypes}
                logs={logs}
                userId={userId}
                tz={tz}
                logDate={selectedDate}
                today={todayStr}
                dateRef={selectedDateRef}
                eaten={logs.length > 0 ? totals : undefined}
                estimates={countedEstimates}
                onLogged={handleFoodLogged}
                onCreate={openPlanCoach}
                onStepByStep={openPlanSetup}
                onViewPlan={openPlanManage}
              />
              </div>
            )}

            {/* BF-24 ④: each meal is its own card with its name as a label above it — artboard 1
                groups the food ROWS within a meal, where Q-395b grouped the MEALS within one
                container. That reversal is what the owner reacted to. 14 px between meal groups is
                the drawing's own figure. */}
            {mealTypes.length > 0 && (
              <div className="space-y-3.5">
                {mealTypes.map(mt => (
                  <MealCard
                    key={mt.id}
                    mealType={mt}
                    logs={logsByMealType.get(mt.id) ?? EMPTY_LOGS}
                    onAdd={openLogger}
                    onQuickEdit={openQuickEdit}
                    onDeleteLog={requestDeleteLog}
                    savedMeals={savedMeals}
                  />
                ))}
              </div>
            )}

            {loading && mealTypes.length === 0 && (
              <div className="space-y-3" aria-label="Loading meals" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-20 rounded-2xl bg-muted/50 animate-pulse" />
                ))}
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        <DayToolsSection
          selectedDate={selectedDate}
          isToday={selectedDate === todayStr}
          daysLogged={balanceForDate?.maintenance?.daysLogged ?? null}
          minDays={MIN_LOGGED_DAYS}
          calibrated={balanceForDate?.maintenance?.source === 'calibrated'}
          gapMessage={balanceForDate?.maintenance?.gapMessage ?? null}
          tz={tz}
          weeklyData={weeklyData}
          // #2071: the day's budget, not the typed goal. One number for the reference line, as it
          // was; it is now the same one every other surface prints.
          calorieTarget={effectiveCalorieGoal}
          adherence={adherence}
          supplements={supplements}
          supplementsLoading={supplementsLoading}
          onSupplementsChanged={setSupplements}
          userId={userId}
          onEndOfDay={() => setReviewOpen(true)}
        />
      </div>

      <WaterLogSheet
        open={waterLogOpen}
        onOpenChange={setWaterLogOpen}
        onLogged={(ml) => setTodayWaterMl(v => (v ?? 0) + ml)}
        userId={userId}
      />

      {/* My Foods opens the logger onto its list rather than opening the list alone: the list now
          shows foods as well as meals, and a food's tap needs the assign step this sheet owns. */}
      <FoodLoggerSheet
        // The day's budget, resolved here rather than re-read in the sheet (BF-175): the sheet used
        // `nutrition_targets.calories`, the rest-day floor, and printed 1660 beside this page's 1506.
        dayBudgetKcal={effectiveCalorieGoal}
        open={loggerOpen || savedMealsOpen}
        openLibrary={savedMealsOpen}
        preselectedMealTypeId={loggerMealTypeId}
        onClose={() => { setLoggerOpen(false); setSavedMealsOpen(false); setLoggerMealTypeId(null); }}
        onLogged={handleFoodLogged}
        userId={userId}
        logDate={selectedDate}
      />

      <MealPlanSheets
        plan={mealPlan}
        onPlanChanged={setMealPlan}
        manageOpen={planManageOpen}
        onManageOpenChange={setPlanManageOpen}
        editOpen={planEditOpen}
        onEditOpenChange={setPlanEditOpen}
        setupOpen={planSetupOpen}
        onSetupOpenChange={setPlanSetupOpen}
        userId={userId}
      />

      <QuickEditLogSheet key={editingLog?.id} log={editingLog} onClose={() => setEditingLog(null)} onSaved={handleQuickEditSaved} onDelete={requestDeleteLog} userId={userId} />

      <NutritionSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        mealRemindersEnabled={mealRemindersEnabled}
        onToggleMealReminders={toggleMealReminders}
      />

      <ConfirmDialog
        open={confirmDeleteLogId !== null}
        onOpenChange={open => { if (!open) setConfirmDeleteLogId(null); }}
        title="Delete food log?"
        message="This cannot be undone."
        confirmLabel="Delete"
        onConfirm={handleConfirmDelete}
      />

      <EndOfDayReview
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        mealTypes={mealTypes}
        logs={logs}
        date={selectedDate}
        userId={userId}
        // The day's budget and earned-scaled grams, not the stored row (BF-175). Its summary card
        // prints `eaten / target kcal` for ONE day, so the rest-day floor is the wrong quantity
        // here for the same reason it was in the log-food sheet — `energy-card` above already
        // takes this value.
        targets={effectiveTargets}
        dayBudgetKcal={effectiveCalorieGoal}
        serverEstimateRows={balanceForDate?.balance?.estimatedMeals}
        onLogged={handleFoodLogged}
      />
    </div>
  );
}
