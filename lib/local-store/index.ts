import { isSQLiteAvailable, isLocalStoreDead, runSQL, querySQL, querySQLOpen } from '@/lib/sqlite/sqlite-service';
import { storeOwnedByAnotherAccount } from './device-owner';
import type { HeldRow, HeldTable } from './held-tables';
import type {
  LocalBodyMetric, LocalMoodLog, LocalSleepSession, LocalManualSleepNight, LocalWorkoutSession,
  LocalActivityLog, LocalFitnessTest, LocalPrescribedRun, LocalProgram, LocalProgressionStyle, PendingMutation,
  LocalFoodLog, LocalFoodItem, LocalDayCheckin, LocalSupplement, LocalSupplementLog, LocalSupplementVial, LocalInjury,
  LocalExerciseLog, LocalSetLog, LocalPersonalRecord, LocalOuraDaily,
  LocalOuraDailySummary, LocalOuraDailyDerived, LocalOuraBucket, LocalOuraHeartratePoint,
  LocalProgramSession, LocalSessionExercise, LocalSchedule, LocalScheduleDay,
  LocalStyleSet, LocalSavedMeal, LocalSavedMealItem,
  LocalMealPlan, LocalMealPlanVariant, LocalMealPlanMeal, LocalPlanMealAnswer,
  LocalExerciseLibraryEntry, LocalMealType,
} from './types';
import type { LocalActiveProgram } from './program-assembler';
import type { LogExercisePayload } from '@trainingai/shared/workout/log-exercise';
import type { FoodLogWithItem, FoodItem, SavedMeal, MealPlan } from '@trainingai/shared/types/nutrition';

export interface LocalWorkoutHistory {
  session:      LocalWorkoutSession;
  exerciseLogs: Array<LocalExerciseLog & { sets: LocalSetLog[] }>;
}

export interface LocalStore {
  // Reads
  getBodyMetrics(cutoffDate: string): Promise<LocalBodyMetric[]>;
  getMoodLogs(cutoffDate: string): Promise<LocalMoodLog[]>;
  getSleepSessions(cutoffDate: string): Promise<LocalSleepSession[]>;
  getWorkoutSessions(cutoffDate: string): Promise<LocalWorkoutSession[]>;
  getActivityLogs(cutoffDate: string): Promise<LocalActivityLog[]>;
  getFitnessTests(cutoffDate: string): Promise<LocalFitnessTest[]>;
  getPrescribedRuns(cutoffDate: string): Promise<LocalPrescribedRun[]>;
  getPrograms(): Promise<LocalProgram[]>;
  getProgressionStyles(): Promise<LocalProgressionStyle[]>;
  getActiveProgramLocal(): Promise<LocalActiveProgram | null>;
  getFoodLogs(date: string): Promise<LocalFoodLog[]>;
  // Food logs joined to their local food_items — the offline render source.
  getFoodLogsWithItems(date: string): Promise<FoodLogWithItem[]>;
  // Local-first food-library search: matches previously-logged/created items in the
  // local food_items table by name/brand. Empty query returns the most recent items.
  searchFoodItems(query: string): Promise<FoodItem[]>;
  /** LB-158. The user's own saved food for this scanned code, or null. The one exact identifier a
   *  food row has, so a re-scan of a product already in the library resolves with no network. */
  getFoodItemByBarcode(barcode: string): Promise<FoodItem | null>;
  /** BF-38. Every local row at this exact calorie count — the candidate set the create-time
   *  duplicate check runs over, mirroring the server's prefilter so the two agree. */
  findFoodItemsByCalories(calories: number): Promise<FoodItem[]>;
  // Recent distinct food items logged to a given meal type (the logger quick-pick).
  getRecentFoodItemsForMeal(mealTypeId: string, limit: number): Promise<FoodItem[]>;
  /** LB-18 — the same list without the meal-bucket filter, for the unscoped `Recent` the owner
   *  asked for. Local-first, so it works offline exactly as the scoped one does. */
  getRecentFoodItems(limit: number): Promise<FoodItem[]>;
  // Saved meals (offline-first: create/edit/delete offline, read local-first).
  getSavedMeals(): Promise<SavedMeal[]>;
  /** `mealTypeIds` omitted = leave stored tags alone; `[]` = clear them (BF-11e). */
  upsertSavedMeal(meal: LocalSavedMeal, items: LocalSavedMealItem[], mealTypeIds?: string[]): Promise<void>;
  /** The active plan assembled from local rows, so the Nutrition section renders with no network. */
  getActiveMealPlan(): Promise<MealPlan | null>;
  /** Planned meals declined on a day (Q-187 phase 2). Local-first: the UI reads this, not the API. */
  getPlanMealAnswers(logDate: string): Promise<LocalPlanMealAnswer[]>;
  upsertPlanMealAnswer(a: LocalPlanMealAnswer & { syncStatus?: string }): Promise<void>;
  deletePlanMealAnswer(planMealId: string, logDate: string): Promise<void>;
  deleteSavedMealLocally(id: string, updatedAt: string): Promise<void>;
  markSavedMealSynced(id: string): Promise<void>;
  hydrateSavedMeals(serverMeals: SavedMeal[]): Promise<void>;
  getSupplements(): Promise<LocalSupplement[]>;
  getSupplementLogs(date: string): Promise<LocalSupplementLog[]>;
  /**
   * Issue 2724 — live logs from `fromDate` to `toDate`, INCLUSIVE local days, oldest first;
   * tombstones excluded; `supplementId` optionally narrows to one supplement. Includes `pending`
   * (not yet synced) rows.
   */
  getSupplementLogsRange(fromDate: string, toDate: string, supplementId?: string): Promise<LocalSupplementLog[]>;
  getInjuries(): Promise<LocalInjury[]>;
  getExerciseLogs(workoutSessionId: string): Promise<LocalExerciseLog[]>;
  getSetLogs(exerciseLogId: string): Promise<LocalSetLog[]>;
  getWorkoutHistory(cutoffDate: string): Promise<LocalWorkoutHistory[]>;
  getStrandedPendingWorkouts(cutoffIso: string): Promise<LocalWorkoutHistory[]>;
  getPersonalRecords(): Promise<LocalPersonalRecord[]>;
  getPersonalRecord(exerciseName: string): Promise<LocalPersonalRecord | null>;
  getOuraDaily(cutoffDay: string): Promise<LocalOuraDaily[]>;
  getDayCheckin(logDate: string, phase: string): Promise<LocalDayCheckin | null>;

  // Local-first writes (write to store first, then queue for push)
  upsertBodyMetric(record: LocalBodyMetric): Promise<void>;
  upsertMoodLog(record: LocalMoodLog): Promise<void>;
  upsertFoodLog(record: LocalFoodLog): Promise<void>;
  upsertFoodItem(record: LocalFoodItem): Promise<void>;

  /** Mirror the exercise catalogue locally. Called from server responses that carry it, so
   *  the next offline read can type a row instead of assuming 'weighted' (Q-20). */
  upsertExerciseLibrary(entries: LocalExerciseLibraryEntry[]): Promise<void>;
  getExerciseLibrary(): Promise<LocalExerciseLibraryEntry[]>;

  /** Read-only meal-type mirror — full replace on every successful GET (editing is
   *  online-only, so there is never a pending local row a replace could clobber). */
  replaceMealTypes(entries: LocalMealType[]): Promise<void>;
  getMealTypes(): Promise<LocalMealType[]>;
  deleteFoodLog(id: string): Promise<void>;
  upsertSupplement(record: LocalSupplement): Promise<void>;
  markSupplementSynced(id: string): Promise<void>;
  /** Soft-delete: tombstone + hide, touching no other column (DV-10). */
  deleteSupplement(id: string): Promise<void>;
  upsertSupplementLog(record: LocalSupplementLog): Promise<void>;
  deleteSupplementLog(supplementId: string, logDate: string): Promise<void>;
  upsertInjury(record: LocalInjury): Promise<void>;
  deleteInjury(id: string): Promise<void>;
  upsertDayCheckin(record: LocalDayCheckin): Promise<void>;
  upsertActivityLog(record: LocalActivityLog): Promise<void>;
  /** Offline-capable delete — pair with a queued `activity_logs` `{ id, deleted: true }` (Q-328). */
  softDeleteActivityLogPending(id: string): Promise<void>;
  /** Confirm a queued activity-log mutation, so a tombstone becomes prunable (Q-328). */
  markFoodLogSynced(id: string): Promise<void>;
  markActivityLogSynced(id: string): Promise<void>;
  markInjurySynced(id: string): Promise<void>;
  markSupplementLogSynced(supplementId: string, logDate: string): Promise<void>;
  markPlanMealAnswerSynced(planMealId: string, logDate: string): Promise<void>;
  upsertFitnessTest(record: LocalFitnessTest): Promise<void>;
  upsertPrescribedRun(record: LocalPrescribedRun): Promise<void>;
  logWorkoutLocally(payload: LogExercisePayload, syncStatus: 'pending' | 'synced'): Promise<void>;
  markWorkoutSynced(workoutSessionId: string, exerciseLogId: string): Promise<void>;
  setSessionRpe(workoutSessionId: string, rpe: number): Promise<void>;
  /** `confirmingIds`: the batch being confirmed, still queued while the confirm runs — see
   *  `otherQueuedMutations` in the SQLite backend for why leaving it out made this never fire. */
  markSessionSynced(workoutSessionId: string, confirmingIds?: string[]): Promise<void>;
  // F4: flip sync_status for the three Oura push domains once a queued mutation is
  // server-confirmed. Narrow UPDATE-by-key (mirrors markSessionSynced), not a full
  // upsert — these domains have no local single-row write path yet (that's D2's
  // on-device rollup writer); flipping the flag doesn't need one. Currently inert:
  // nothing queues these mutations until D2 lands, but the arm is cheap+correct now.
  markSleepSessionSynced(id: string): Promise<void>;
  /**
   * #2547. The bedtime the user remembers, written to the night's local row in the same turn as its
   * queued `manual_bedtime` mutation, and marked `pending` so a pull landing before the push cannot
   * revert it (`applyDelta`'s sleep upsert only overwrites a `synced` row). Touches
   * `manual_sleep_start` and nothing else on the row. A date with no local row changes nothing; the
   * mutation still goes to the server, which quarantines it when it has no night either.
   */
  setManualSleepStartLocally(date: string, at: string | null): Promise<void>;
  /** #5258: the server says every night of this date is removed; this copy follows. */
  dropRemovedNightLocally(date: string): Promise<void>;
  /** Confirm a queued `manual_bedtime` mutation: the row goes back to `synced` unless another
   *  bedtime for that night is still queued behind it. `confirmingIds` is the batch being confirmed. */
  markManualBedtimeSynced(date: string, confirmingIds?: string[]): Promise<void>;
  /**
   * #2338. A night the user entered by hand, written to the local `sleep_sessions` mirror as
   * `manual_entry = 1` and `pending` in the same turn as its queued `manual_sleep` mutation, so it
   * reads back at once, offline, and a pull landing before the push cannot revert it. One manual
   * night per date, as on the server: when the date already has one, that row is edited and keeps its
   * id. **Returns the id it wrote** — the caller queues the mutation with it, so the server row and
   * this row stay one row. Never touches a device row.
   */
  upsertManualSleepLocally(night: LocalManualSleepNight): Promise<string>;
  /**
   * Issue 2606. Remove a night the user entered: the local row gets `deleted_at` and goes `pending`
   * in the same turn as its queued `manual_sleep` `{ id, deleted: true }` mutation, so it disappears
   * from `getSleepSessions` at once, offline, and a pull landing before the push cannot bring it
   * back. Only a `manual_entry = 1` row is touched. **Returns the night's wake date** (the outbox
   * entry's date), or null — changing nothing — for a device night or an id the store does not hold,
   * so the caller queues nothing.
   */
  removeManualSleepLocally(id: string): Promise<string | null>;
  /** Confirm a queued `manual_sleep` mutation: the row goes back to `synced` unless another edit of
   *  the same night is still queued behind it. `confirmingIds` is the batch being confirmed. */
  markManualSleepSynced(id: string, confirmingIds?: string[]): Promise<void>;
  markOuraDailySummarySynced(day: string): Promise<void>;
  markOuraDailyDerivedSynced(day: string): Promise<void>;
  // D2 prep (Phase-1 Task 1): reads let anything local-first read Oura's device-computed
  // tables today; the upserts are the write path the future on-device rollup writer calls —
  // currently INERT (nothing local calls them yet, same "wired but unreachable" posture as
  // the F4 mark-synced arms above). A local write must go through queueMutation too once D2
  // registers these as real push domains — these upserts alone don't do that.
  getOuraDailySummary(fromDay: string, toDay: string): Promise<LocalOuraDailySummary[]>;
  upsertOuraDailySummary(record: LocalOuraDailySummary): Promise<void>;
  getOuraDailyDerived(fromDay: string, toDay: string): Promise<LocalOuraDailyDerived[]>;
  upsertOuraDailyDerived(record: LocalOuraDailyDerived): Promise<void>;
  getOuraBuckets(tier: string, fromMs: number, toMs: number): Promise<LocalOuraBucket[]>;
  upsertOuraBucket(record: LocalOuraBucket): Promise<void>;
  getOuraHeartrate(fromMs: number, toMs: number): Promise<LocalOuraHeartratePoint[]>;
  upsertOuraHeartrate(record: LocalOuraHeartratePoint): Promise<void>;
  completeWorkoutLocally(workoutSessionId: string, completedAt: string): Promise<void>;
  // Mirrors a server-confirmed history edit/delete into the local render source so
  // Stats/Health reflect it immediately instead of waiting for the next pull.
  // LA-165: `pending: true` for an OFFLINE edit, which is queued and must survive a pull that
  // arrives before its push (`applyDelta` overwrites only `synced` rows). The default stays
  // `synced`, which is right for a caller mirroring a write the server already confirmed.
  deleteExerciseLogLocally(exerciseLogId: string, opts?: { pending?: boolean }): Promise<void>;
  updateExerciseLogLocally(exerciseLogId: string, sets: Array<{ setNumber: number; weightKg: number; reps: number; intensityPct?: number | null }>, opts?: { pending?: boolean }): Promise<void>;
  deleteWorkoutSessionLocally(workoutSessionId: string, opts?: { pending?: boolean }): Promise<void>;
  /** Push-confirm for `exercise_log_edit` / `exercise_log_delete`: the log and its sets back to
   *  `synced`, unless another queued mutation still names the log. */
  markExerciseLogSynced(exerciseLogId: string, confirmingIds?: string[]): Promise<void>;
  /** Issue 2721: after confirming a push the server superseded, drop the log's sets that never
   *  came from the server, so a set added by the stale edit does not outlive it. */
  dropUnpulledSetsOfSupersededLog(exerciseLogId: string): Promise<void>;
  /** Push-confirm for `workout_session_delete`: the session, its logs and their sets. */
  markWorkoutSessionTreeSynced(workoutSessionId: string, confirmingIds?: string[]): Promise<void>;

  // Bulk write from delta sync
  applyDelta(delta: {
    bodyMetrics?:       LocalBodyMetric[];
    moodLogs?:          LocalMoodLog[];
    sleepSessions?:     LocalSleepSession[];
    workoutSessions?:   LocalWorkoutSession[];
    activityLogs?:      LocalActivityLog[];
    fitnessTests?:      LocalFitnessTest[];
    prescribedRuns?:    LocalPrescribedRun[];
    programs?:          LocalProgram[];
    programSessions?:   LocalProgramSession[];
    sessionExercises?:  LocalSessionExercise[];
    schedules?:         LocalSchedule[];
    scheduleDays?:      LocalScheduleDay[];
    progressionStyles?: LocalProgressionStyle[];
    styleSets?:         LocalStyleSet[];
    foodLogs?:          LocalFoodLog[];
    foodItems?:         LocalFoodItem[];
    supplements?:       LocalSupplement[];
    supplementLogs?:    LocalSupplementLog[];
    /** OR-102a — the read-only vial mirror, so an offline tick can freeze its own reconstitution. */
    supplementVials?:   LocalSupplementVial[];
    injuries?:          LocalInjury[];
    exerciseLogs?:      LocalExerciseLog[];
    setLogs?:           LocalSetLog[];
    personalRecords?:   LocalPersonalRecord[];
    ouraDaily?:         LocalOuraDaily[];
    ouraDailySummary?:  LocalOuraDailySummary[];
    ouraDailyDerived?:  LocalOuraDailyDerived[];
    dayCheckins?:       LocalDayCheckin[];
    mealPlans?:         LocalMealPlan[];
    mealPlanVariants?:  LocalMealPlanVariant[];
    mealPlanMeals?:     LocalMealPlanMeal[];
    planMealAnswers?:   LocalPlanMealAnswer[];
  }): Promise<void>;

  /**
   * RV-174. Deletes every mirrored program and progression style the server no longer has, with
   * their children, and clears a session exercise's style if that style is gone (the server's FK
   * does the same, `ON DELETE SET NULL`, without touching the program, so no delta ever says so).
   * An absent roster prunes nothing; an EMPTY one means the user has none left. Returns how many
   * programs and styles it removed, so the caller can tell whether anything changed.
   */
  pruneProgramStructure(programIds?: string[], styleIds?: string[]): Promise<number>;
  /** Issue 2763: drop synced bests whose exercise is not in `keep` (the server's whole set). A best
   *  the device has not pushed (`sync_status` other than 'synced') is never dropped. */
  prunePersonalRecords(keep: string[]): Promise<number>;

  // Outbox
  queueMutation(m: Omit<PendingMutation, 'id' | 'createdAt' | 'attempts' | 'lastError' | 'status' | 'nextRetryAt'>): Promise<void>;
  getPendingMutations(userId: string): Promise<PendingMutation[]>;
  /** BF-47. Every queued mutation for one domain, **regardless of retry backoff or failed
   *  status** — deliberately unlike `getPendingMutations`, which hides a mutation waiting out
   *  a backoff. A delete the user made is still a delete they made while it waits, and a read
   *  path that forgets it during the backoff window puts the row back on screen. */
  getQueuedMutationsForDomain(userId: string, domain: string): Promise<PendingMutation[]>;
  getFailedMutations(userId: string): Promise<PendingMutation[]>;
  /** Issue 2532. How many mutations are queued per domain, **whatever their status or retry
   *  backoff** — the sign-out warning counts everything not yet acknowledged, including rows
   *  waiting out a backoff or dead-lettered, because all of them are lost by a sign-out. */
  countQueuedMutationsByDomain(userId: string): Promise<Record<string, number>>;
  recordMutationFailures(failures: Array<{ id: string; error: string }>): Promise<void>;
  retryFailedMutation(id: string): Promise<void>;
  // One-shot heal for food logs stranded by the D-1 envelope bug: for each
  // dead-lettered food_logs mutation whose failure was the FK check, re-queue its
  // food_item (from the local row) ordered before the log, then reset the log to
  // pending. Idempotent and bounded. Returns the number of logs healed.
  requeueStrandedFoodItems(userId: string): Promise<number>;
  /**
   * DV-8 heal: re-queue food-log DELETE tombstones left `pending` with no outbox entry.
   *
   * Re-queues rather than marking synced. A stranded tombstone is indistinguishable from one
   * whose mutation never got queued at all, so flipping it to `synced` would silently drop a
   * delete that never reached the server. Re-pushing is idempotent — the server arm soft-deletes
   * by id — so the safe move is to re-queue and let the normal confirm path settle it.
   */
  requeueStrandedFoodTombstones(userId: string, cutoffIso: string): Promise<number>;
  deleteMutations(ids: string[]): Promise<void>;

  // Sync meta
  getLastSyncAt(): Promise<Date>;
  setLastSyncAt(iso: string): Promise<void>;
  /** A value in `sync_meta` by key, or null. */
  getSyncMeta(key: string): Promise<string | null>;
  setSyncMeta(key: string, value: string): Promise<void>;
  /** #3468. Ids of foods the server merged away (#2417) that this device has not finished dropping. A
   *  malformed or missing stored value reads as none. */
  getRetiredFoodIds(): Promise<string[]>;
  /** #2752: delete the synced ring (`ble:`) sleep rows whose id the server no longer holds. Only rows
   *  whose `updated_at` is before `before` are considered, so a row pulled after the server read its
   *  id list is never taken for a ghost. Never touches a pending or manual row. Returns the count. */
  deleteGhostBleSleepRows(serverIds: ReadonlySet<string>, before: Date): Promise<number>;
  /** #3654: the `updated_at` this device holds for each of `keys` in a pulled table, keyed as the pull
   *  keys it (`day_checkins` as `log_date|phase`), with the fill columns it lacks
   *  (`HELD_FILL_COLUMNS`). A key the device does not hold is absent. Read before a pull is applied,
   *  to tell a row the pull's overlap re-sent from one that changed. Optional: a store without it
   *  reads as holding nothing, so every pulled row counts as a change. */
  heldUpdatedAt?(table: HeldTable, keys: string[]): Promise<Map<string, HeldRow>>;
}


// Per-user factory. Each call with the same userId returns the same instance.
const _stores = new Map<string, LocalStore>();

export function getLocalStore(userId: string): LocalStore | null {
  if (typeof window === 'undefined') return null;
  if (!isSQLiteAvailable()) return null;   // web users get online-only behavior
  // K4: the DB failed to open — a live (dead) store would silently no-op every
  // write. Return null so write sites take their API fallback (the same path web
  // uses) instead of losing data behind a success toast.
  if (isLocalStoreDead()) return null;
  // #3369: a store another account filled is not this account's to read, write or sync. Answers null
  // (online-only) while the wipe runs; the page then reloads onto an empty store.
  if (storeOwnedByAnotherAccount(userId)) return null;
  if (!_stores.has(userId)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SQLiteLocalStore } = require('./sqlite-backend') as typeof import('./sqlite-backend');
    _stores.set(userId, new SQLiteLocalStore());
  }
  return _stores.get(userId)!;
}

/**
 * The store without the owner gate. Only the device-owner check uses it, to push the signed-in
 * account's own queued writes before it wipes a store it cannot attribute (`device-owner.ts`).
 * Everything else goes through `getLocalStore`.
 */
export function getUngatedLocalStore(userId: string): LocalStore | null {
  if (typeof window === 'undefined' || !isSQLiteAvailable() || isLocalStoreDead()) return null;
  if (!_stores.has(userId)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SQLiteLocalStore } = require('./sqlite-backend') as typeof import('./sqlite-backend');
    _stores.set(userId, new SQLiteLocalStore());
  }
  return _stores.get(userId)!;
}

/**
 * Tables deliberately left alone on sign-out. Everything else is wiped, so a table added later is
 * cleared by default — the safe direction for a function whose whole job is not leaving one
 * account's data for the next.
 */
const KEEP_ON_SIGN_OUT = new Set([
  // The global exercise catalogue: identical for every account, and re-fetching it is a wasted
  // round-trip rather than a privacy question.
  'exercise_library',
  // Cleared by clearAllCache() in the same sign-out sequence, which also clears the
  // localStorage/sessionStorage mirrors this table alone would not reach.
  'api_cache',
]);

/**
 * Called on sign-out to prevent cross-user data leaks on shared devices.
 * On APK: clears every local data table. On web: SQLite unavailable, no-op.
 *
 * The table list is read from `sqlite_master` rather than hand-maintained. The hand-written version
 * had drifted to 27 of 37 tables (Q-172, measured 2026-08-10), leaving a previous account's
 * `oura_heartrate` samples, `oura_daily_summary`/`_derived`/`_bucket` rollups, `prescribed_runs`,
 * `meal_types` and `sync_outbox` on the device — the same drift `RECONCILE_TABLES` was once missing
 * 17 tables to. Reading the live schema also covers tables left behind by a partial upgrade, which
 * no static list can.
 */
export async function clearLocalStoreData(): Promise<void> {
  if (!isSQLiteAvailable()) return;
  // #3489. Dropped BEFORE the DELETEs: a pull that takes the sync lock while they run re-checks that
  // `getLocalStore` still answers its own store, and finding a new one it applies nothing. Cleared
  // after them, the old store stayed reachable through the whole wipe and the pull wrote the old
  // account's rows back. A same-account re-init just builds a fresh store on its next call.
  _stores.clear();
  const tables = await querySQL<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    [],
  );
  // Every table is attempted even when one fails, then the failure is raised: a caller that records
  // "this device is clean" (the data-epoch wipe) must not do so after a partial clear.
  const results = await Promise.allSettled(
    tables
      .map(t => t.name)
      .filter(name => !KEEP_ON_SIGN_OUT.has(name))
      // Identifier interpolation is unavoidable — SQLite has no parameter form for a table name —
      // and safe here: every value comes from sqlite_master, never from user input.
      .map(name => runSQL(`DELETE FROM ${name}`, [])),
  );
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed.length > 0) throw new Error(`local store: ${failed.length} table(s) were not cleared (${String(failed[0].reason)})`);
}

function uploadQueueHasItems(key: string): boolean {
  let raw: string | null;
  try { raw = window.localStorage.getItem(key); } catch { return false; }
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return !Array.isArray(parsed) || parsed.length > 0;
  } catch {
    // A queue that holds something unreadable is not known to be empty.
    return true;
  }
}

/**
 * True when the device holds anything a wipe would discard: a row in any table `clearLocalStoreData`
 * would empty, or an item in a localStorage upload queue (unsent changes are data, #3369). Rows are
 * not stamped with the account that wrote them, so this is the only thing the device can say about a
 * store whose owner record is missing (`device-owner.ts`). Cached responses (`api_cache`) and the
 * exercise catalogue do not count: a wipe can clear them with nothing lost. A failed read throws,
 * and so does a database that is not open (`querySQLOpen`): not knowing is not "empty" (#3435).
 */
export async function deviceHasLocalData(): Promise<boolean> {
  // Dynamic: sign-out-storage pulls in the zustand stores, which reach back into this module.
  const { UPLOAD_QUEUE_STORAGE } = await import('@/lib/sign-out-storage');
  if (Object.keys(UPLOAD_QUEUE_STORAGE).some(uploadQueueHasItems)) return true;
  if (!isSQLiteAvailable()) return false;
  const tables = await querySQLOpen<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    [],
  );
  for (const { name } of tables) {
    if (KEEP_ON_SIGN_OUT.has(name)) continue;
    const rows = await querySQLOpen<{ x: number }>(`SELECT 1 AS x FROM ${name} LIMIT 1`, []);
    if (rows.length > 0) return true;
  }
  return false;
}
