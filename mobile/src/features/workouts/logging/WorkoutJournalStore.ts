import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { effectiveRestSec } from '@trainingai/shared/workout/rest-target';
import { pushMutation } from '../../../core/sync/pushMutation.ts';
import { supersededOnRetry } from '../../../core/sync/retry-rule.ts';
import {
  addNotice,
  countRefusal,
  deadLettered,
  failedItem,
  refusalOf,
  replacedNotice,
  SUPERSEDED_NOTICE,
  type FailedItem,
  type RetryState,
} from '../../../core/sync/set-aside.ts';
import { ApiError } from '../../account/api/client.ts';
import type { AccountConnection } from '../../account/session.ts';
import { readSessionResponse, type SessionPreview } from '../catalog.ts';
import { isMarked, isMarkedFor } from '../../../core/sync/marked-answer.ts';
import { nextExerciseFlow, supersetNext, workoutFlow } from './flow.ts';
import {
  answerEffort,
  answerSetEffort,
  askEffort,
  settleLeftEffort,
  showEffort,
  showSetEffort,
} from './effort.ts';
import type { EffortVsPlan } from '@trainingai/shared/workout/effort-vs-plan';
import {
  expectedRpe,
  initialWeightIn,
  loadSuggestion,
  withWeightUnit,
  prescribedWeight,
} from './targets.ts';
import { carryWeightForward } from './carry.ts';
import { swappedSet, type NormalSession } from './swap-plan.ts';
import { liftKey, timerPreferencesSchema, type TimerPreferences } from './preferences.ts';
import {
  keepRaw,
  keptItems,
  listKept,
  removeKept,
  restoreKept,
  type KeptRecord,
} from '../../../core/sync/kept-record.ts';
import { previousValueChanges, reusePreviousValues } from './reuse.ts';
import { prepareSession, recordedIntensity, type SessionStartOptions } from './session-options.ts';
import {
  addLift,
  createEmptyWorkout,
  createWorkout,
  removeLift,
  withNextSet,
  type AddedLift,
  emptyJournal,
  endRest,
  finishStaleWorkout,
  finishWorkout,
  isNoProgram,
  openWeight,
  isStaleWorkout,
  mutationFor,
  pauseWorkout,
  journalUnreadable,
  mergeKeptJournal,
  withRemoved,
  openJournal,
  rereadSetAside,
  resumeWorkout,
  setValues,
  sharesPendingRow,
  type WorkoutJournal,
  type WorkoutRecord,
  type WorkoutSet,
} from './workout.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';

export const STALE_WORKOUT_NOTICE =
  'Save or discard your unfinished workout before starting another.';

export const PROGRAM_AS_WRITTEN =
  'Your AI coach could not prepare this session, so it starts from your program as written.';

export type JournalState = {
  data: WorkoutJournal;
  ready: boolean;
  busy: boolean;
  syncing: boolean;
  saveStatus: 'saved' | 'saving' | 'error';
  message: string | null;
  savedFallbackFor: string | null;
  /** Saved journals this version could not read, copied aside whole (#4725). Not saved in the journal. */
  kept: KeptRecord[];
};
const key = 'workout-journal.v1';
export const KEPT_JOURNAL_LABEL = 'Saved workouts could not be opened by this version';
const KEPT_JOURNAL_DETAIL =
  'They are kept on this phone, and a newer version brings them back. Discard removes them.';

/** What cannot happen under a pause: logging, starting a set, moving on or retiming the rest. */
function running(workout: WorkoutRecord) {
  if (workout.pausedAt !== null) {
    throw new Error('This workout is paused. Resume it first.');
  }
  return workout;
}
function replaceWorkout(
  data: WorkoutJournal,
  id: string,
  update: (workout: WorkoutRecord) => WorkoutRecord,
): WorkoutJournal {
  if (!data.workouts.some((workout) => workout.id === id)) {
    throw new Error('This workout is unavailable.');
  }
  return {
    ...data,
    workouts: data.workouts.map((workout) =>
      // #3745: leaving a rest card drops the defaults its lifter never saw.
      workout.id === id ? settleLeftEffort(workout, update(workout)) : workout,
    ),
  };
}
function replaceSet(
  workout: WorkoutRecord,
  exerciseId: string,
  setId: string,
  update: (set: WorkoutSet) => WorkoutSet,
): WorkoutRecord {
  if (workout.status !== 'active') {
    throw new Error('This workout is already finished.');
  }
  if (
    !workout.exercises.some(
      (exercise) =>
        exercise.id === exerciseId && exercise.sets.some((set) => set.id === setId),
    )
  ) {
    throw new Error('This set is unavailable.');
  }
  return {
    ...workout,
    exercises: workout.exercises.map((exercise) =>
      exercise.id !== exerciseId
        ? exercise
        : {
            ...exercise,
            sets: exercise.sets.map((set) => (set.id === setId ? update(set) : set)),
          },
    ),
  };
}

/** `writeFirst`: from picture-in-picture, which has no save notice or Retry, so the set shows only once saved. */
export type SetActionOptions = { writeFirst?: boolean };

/** The one extra read Start may make for a marked answer waits no longer than this. */
export const START_RETRY_MS = 5_000;
export type StartReadOptions = {
  /** The preview screen's good copy for a session (and deload choice), or null. */
  heldPreview?: (sessionId: string, deload: boolean) => unknown;
  retryMs?: number;
};
const withinMs = <T,>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The second read took too long.')), ms);
    work.then(
      (value) => (clearTimeout(timer), resolve(value)),
      (error) => (clearTimeout(timer), reject(error)),
    );
  });

export class WorkoutJournalStore {
  private storage: ScopedStorage;
  private connection: AccountConnection;
  private uuid: () => string;
  private now: () => number;
  private current: JournalState;
  private listeners = new Set<() => void>();
  private writes: Promise<unknown> = Promise.resolve();
  private issued = 0;
  private generation = 0;
  private loading: Promise<void> | null = null;
  private syncing: Promise<void> | null = null;
  private onSynced: () => void;

  constructor(
    storage: ScopedStorage,
    connection: AccountConnection,
    uuid: () => string,
    now = Date.now,
    onSynced = () => {},
    private readonly startOptions: StartReadOptions = {},
  ) {
    this.storage = storage;
    this.connection = connection;
    this.uuid = uuid;
    this.now = now;
    this.onSynced = onSynced;
    this.current = {
      data: emptyJournal(connection),
      ready: false,
      busy: false,
      syncing: false,
      saveStatus: 'saved',
      message: null,
      savedFallbackFor: null,
      kept: [],
    };
  }
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  // Changes made to the journal in memory, and the count the last successful write covered. They
  // differ while something is unsaved (or a write failed), so a sync writes only then (#4340).
  private changes = 0;
  private persisted = 0;
  // Changes counted by a write that applies its update only when it runs. They are in `changes` but
  // not yet in the data, so a write that snapshots the data cannot claim them (#4388).
  private deferred = 0;
  // The write an edit queued that has not started. A further edit joins it: it snapshots the data
  // when it runs, so it carries every edit made before then (#4388).
  private queuedEdit: { generation: number; issued: number; result: Promise<void> } | null =
    null;
  private publish(patch: Partial<JournalState>) {
    this.current = { ...this.current, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  cancel() {
    this.generation++;
    this.queuedEdit = null;
    this.loading = null;
    this.syncing = null;
  }

  initialize = (): Promise<void> => {
    if (this.current.ready) {
      return Promise.resolve();
    }
    if (this.loading) {
      return this.loading;
    }
    const generation = this.generation;
    this.publish({ busy: true, message: null });
    this.loading = this.load(generation).finally(() => {
      if (generation === this.generation) {
        this.loading = null;
      }
    });
    return this.loading;
  };
  private async load(generation: number) {
    try {
      let raw = await this.storage.get(key);
      // A saved journal that is not a journal at all is copied aside raw and read back first; the
      // store then opens an empty one. A failed copy leaves it closed, as before (#4725).
      if (raw !== null && journalUnreadable(raw)) {
        await keepRaw(this.storage, key, raw, this.now());
        raw = null;
      }
      const { journal: data, rewrite } = openJournal(raw, this.connection, this.now());
      if (generation === this.generation) {
        this.publish({ data, ready: true, busy: false, message: null });
        // Its own guard: a storage that cannot list its keys must not close a store that opened.
        try {
          await this.restoreKeptJournals(generation);
        } catch {
          reportError(new Error('Kept journals could not be checked on open.'));
        }
        // #3671: pruned or set-aside workouts are written out once, so the next launch reads less.
        // A failure here loses nothing: the next write saves the same journal.
        if (rewrite) {
          this.changes++;
          void this.write().catch(() => undefined);
        }
        void this.sync();
      }
    } catch (failure) {
      if (generation === this.generation) {
        this.publish({
          ready: false,
          busy: false,
          message:
            failureNotice(
              'Could not open saved workouts. Retry loading; existing data has been preserved.',
              failure,
            ),
        });
      }
    }
  }
  // Each kept journal is read again; one that now reads is merged in as a normal open would read
  // it (a workout this one does not hold yet is added, a set-aside one joins the list), and its
  // copy goes only after that write is confirmed.
  private async restoreKeptJournals(generation: number) {
    const kept = await restoreKept(this.storage, key, async (raw) => {
      if (journalUnreadable(raw)) {
        return false;
      }
      const { journal } = openJournal(raw, this.connection, this.now());
      await this.write((data) => {
        return mergeKeptJournal(data, journal, this.now());
      });
      // A sign-out or account switch while the write waited makes the write return without
      // writing: the copy then stays, and the next open of this account restores it.
      return generation === this.generation;
    });
    if (generation === this.generation) {
      this.publish({ kept });
    }
  }
  private write(update?: (data: WorkoutJournal) => WorkoutJournal): Promise<void> {
    return this.enqueue(update).result;
  }
  /**
   * Queues one write of the whole journal. `coalesce` is for an edit: while an earlier edit's write
   * is queued and has not started, this one joins it instead of queuing another.
   *
   * What a write covers: one with an `update` fixes it when issued. Read at run time, an earlier
   * queued write would claim a later change as saved, and if that later write failed nothing would
   * retry it. One without an `update` snapshots the data as it runs, so it covers the changes that
   * are in the data at that moment: `changes` less those a queued `update` has still to apply.
   */
  private enqueue(
    update?: (data: WorkoutJournal) => WorkoutJournal,
    options: {
      coalesce?: boolean;
      /** Published with the `saving` status, as one publish (#4388). */
      now?: Partial<JournalState>;
      /** Published with the `saved` status when the write lands. */
      settled?: Partial<JournalState>;
    } = {},
  ): { issued: number; result: Promise<void> } {
    const { coalesce = false, now, settled } = options;
    const generation = this.generation;
    const joined = this.queuedEdit;
    if (coalesce && joined && joined.generation === generation) {
      if (now) {
        this.publish(now);
      }
      return joined;
    }
    const issued = ++this.issued;
    let covers: number | null = null;
    if (update) {
      this.changes++;
      this.deferred++;
      covers = this.changes;
    }
    this.publish({ ...now, saveStatus: 'saving' });
    const entry = { generation, issued, result: Promise.resolve() };
    const result = this.writes.then(async () => {
      if (this.queuedEdit === entry) {
        this.queuedEdit = null;
      }
      let body: string;
      let claim: number;
      let base: WorkoutJournal = this.current.data;
      let next: WorkoutJournal = base;
      try {
        if (generation !== this.generation) {
          return;
        }
        base = this.current.data;
        next = update ? update(base) : base;
        body = JSON.stringify(next);
        claim = covers ?? this.changes - this.deferred;
      } finally {
        if (update) {
          this.deferred--;
        }
      }
      await this.storage.set(key, body);
      this.persisted = Math.max(this.persisted, claim);
      if (generation !== this.generation) {
        return;
      }
      const patch: Partial<JournalState> = {
        // The update ran once, on `base`. Only if something else published meanwhile is it applied
        // again, to the data now on screen, so that change is not dropped from the screen.
        ...(update
          ? { data: this.current.data === base ? next : update(this.current.data) }
          : {}),
        ...settled,
        ...(issued === this.issued ? { saveStatus: 'saved' as const } : {}),
      };
      if (Object.keys(patch).length > 0) {
        this.publish(patch);
      }
    });
    this.writes = result.catch(() => undefined);
    entry.result = result.catch((error) => {
      if (generation === this.generation && issued === this.issued) {
        this.publish({ saveStatus: 'error' });
      }
      throw error;
    });
    if (coalesce) {
      this.queuedEdit = entry;
    }
    return entry;
  }
  retrySave = async () => {
    if (!this.current.ready) {
      await this.initialize();
      return;
    }
    try {
      await this.write();
      this.publish({ message: null });
    } catch (failure) {
      this.publish({
        message: failureNotice(
          'Changes could not be saved on this phone. Keep the app open and retry.',
          failure,
        ),
      });
    }
  };

  /**
   * A fresh AI prescription is still to be made. The current app asks for it itself, because
   * `/api/workout-data`'s own background request to `/prescribe` silently never arrives in
   * production; when the model fails the server stores the program as written (RV-202), so the
   * re-read usually has numbers. If it still has none, start from the program as written, which is
   * what the current app shows once its polls run out, rather than refusing to start at all.
   */
  private async settlePending(
    pending: SessionPreview,
    programId: string,
    options: SessionStartOptions,
  ): Promise<SessionPreview> {
    try {
      await this.connection.post(
        `/api/ai-periodization/session/${pending.id}/prescribe`,
        {},
      );
      const again = readSessionResponse(
        await this.connection.get('/api/workout-data', {
          tab: pending.id,
          poll: '1',
          ...(options.aiDeload ? { aiDeload: '1' } : {}),
        }),
        this.connection,
        programId,
        pending.id,
      );
      if (!again.prescriptionPending) {
        return again;
      }
      pending = again;
    } catch (failure) {
      // A refused or failed generation falls through to the program as written.
      reportError(failure);
    }
    this.publish({ message: PROGRAM_AS_WRITTEN });
    return { ...pending, prescriptionPending: false };
  }

  /**
   * #4557. The answer Start read says its starting weights may be low or missing (one read failed once
   * on the server). Read once more; if it is still marked, build on the good copy the preview showed,
   * when that is the same session, the same day and under half an hour old, and of the same plan (the
   * live answer's plan stamp and phase, and not a pending one). The lost read only lowers or removes
   * the starting estimate of a lift with no real record, so only such a lift takes anything from the
   * copy, and only what that estimate feeds: the estimate, the sets worked out from it, and the
   * pre-deload sets. A lift the live answer has right (same or higher estimate, a deload the copy does
   * not know of, a different set count) and every other field stay live, because the live answer is
   * newer than the copy in everything else.
   * Anything that goes wrong here leaves the answer as read: Start is never blocked by this.
   */
  private async steadyStartingWeights(
    selected: SessionPreview,
    response: unknown,
    programId: string,
    sessionId: string,
    options: SessionStartOptions,
  ): Promise<SessionPreview> {
    let answer = response;
    let live = selected;
    let again: unknown;
    try {
      again = await withinMs(
        this.connection.get('/api/workout-data', {
          tab: sessionId,
          ...(options.aiDeload ? { aiDeload: '1' } : {}),
        }),
        this.startOptions.retryMs ?? START_RETRY_MS,
      );
    } catch {
      // Offline, a server refusal or the short time limit are expected here: keep the first answer, and
      // do not add reporter noise for them.
      again = undefined;
    }
    if (again !== undefined) {
      try {
        live = readSessionResponse(again, this.connection, programId, sessionId);
        answer = again;
      } catch (failure) {
        reportError(failure); // an answer that cannot be read is not an expected case
      }
    }
    if (!isMarkedFor(answer, 'starting estimates')) return live;
    try {
      const held = this.startOptions.heldPreview?.(sessionId, !!options.aiDeload);
      if (!held || isMarked(held)) return live;
      const copy = readSessionResponse(held, this.connection, programId, sessionId);
      if (
        live.prescriptionPending ||
        copy.prescriptionPending ||
        (copy.planGeneratedAt ?? null) !== (live.planGeneratedAt ?? null) ||
        (copy.planPhase ?? null) !== (live.planPhase ?? null)
      ) {
        return live;
      }
      return {
        ...live,
        exercises: live.exercises.map((exercise) => {
          const good = copy.exercises.find((x) => x.id === exercise.id);
          const restores =
            good !== undefined &&
            good.name === exercise.name &&
            good.sets.length === exercise.sets.length &&
            good.setCount === exercise.setCount &&
            good.deloaded === exercise.deloaded &&
            (good.estimated1rm ?? 0) > (exercise.estimated1rm ?? 0);
          return restores
            ? {
                ...exercise,
                estimated1rm: good.estimated1rm,
                // The sets are where the lost estimate changes a percent (a held bar, a one-shot step)
                // or a bodyweight lift's reps, so they come with it; and with them the time of the
                // one-shot they carry, or the log would not tell the server it was used.
                sets: good.sets,
                ...(good.preDeloadStyle != null ? { preDeloadStyle: good.preDeloadStyle } : {}),
                ...(good.liftOneShotSetAt ? { liftOneShotSetAt: good.liftOneShotSetAt } : {}),
              }
            : exercise;
        }),
      };
    } catch (failure) {
      reportError(failure);
      return live;
    }
  }

  start = async (
    session: SessionPreview,
    programId: string,
    useSaved = false,
    options: SessionStartOptions = {},
  ): Promise<string | null> => {
    if (!this.current.ready || this.current.busy) {
      return null;
    }
    const active = this.current.data.workouts.find(
      (workout) => workout.status === 'active',
    );
    if (active) {
      // #3664: a days-old workout is never resumed into today; the caller offers to save or
      // discard it first (StaleWorkoutCard).
      if (isStaleWorkout(active, this.now())) {
        this.publish({ message: STALE_WORKOUT_NOTICE });
        return null;
      }
      return active.id;
    }
    const generation = this.generation;
    this.publish({ busy: true, message: null, savedFallbackFor: null });
    try {
      let selected = session;
      if (useSaved && selected.prescriptionPending) {
        // #3717: the saved entry of a pending session holds the program as written; say so.
        this.publish({ message: PROGRAM_AS_WRITTEN });
        selected = { ...selected, prescriptionPending: false };
      }
      if (!useSaved) {
        let response: unknown;
        try {
          response = await this.connection.get('/api/workout-data', {
            tab: session.id,
            ...(options.aiDeload ? { aiDeload: '1' } : {}),
          });
        } catch (error) {
          // A network failure offers the saved session; only a real refusal (401/403 and the
          // like) blames the sign-in. A pending session gets the offer too (#3717): its saved
          // entry is the program as written, because a pending plan never drives load, and that
          // is what `settlePending` falls back to online. Refusing it stranded the lifter at a
          // gym with no signal whenever a plan was waiting to be regenerated.
          const fallback =
            !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
          if (generation === this.generation) {
            this.publish({
              savedFallbackFor: fallback ? session.id : null,
              message: fallback
                ? failureNotice(
                    'Could not fetch the current prescription. Retry, or explicitly start with the saved session.',
                    error,
                  )
                : 'Your account could not load this session. Check your sign-in and retry.',
            });
          }
          return null;
        }
        selected = readSessionResponse(response, this.connection, programId, session.id);
        if (isMarkedFor(response, 'starting estimates')) {
          selected = await this.steadyStartingWeights(selected, response, programId, session.id, options);
        }
        if (selected.prescriptionPending) {
          // The held copy is not applied on this path: a pending plan has no numbers yet, and the copy's
          // weights belong to the plan it was taken from, not to the one being made now.
          selected = await this.settlePending(selected, programId, options);
        }
      }
      if (generation !== this.generation) {
        return null;
      }
      selected = prepareSession(selected, options);
      const workout = createWorkout(
        selected,
        programId,
        this.connection.timezone,
        useSaved,
        this.now(),
        this.uuid,
      );
      workout.timers = { ...this.current.data.preferences.timers };
      if (workout.timers.warmupSeconds !== null) {
        workout.warmupGoalSeconds = workout.timers.warmupSeconds;
        workout.warmupGoalSource = 'selected';
      }
      workout.exercises = workout.exercises.map((x) =>
        withWeightUnit(x, this.current.data.preferences.units[x.id] ?? 'kg'),
      );
      Object.assign(workout, recordedIntensity(options, workout.exercises));
      await this.write((data) => ({ ...data, workouts: [...data.workouts, workout] }));
      if (generation !== this.generation) {
        return null;
      }
      return workout.id;
    } catch (error) {
      if (generation === this.generation) {
        this.publish({
          message:
            this.current.saveStatus === 'error'
              ? 'Could not save the new workout on this phone. Retry before starting.'
              : error instanceof Error
                ? error.message
                : 'Could not start this workout.',
        });
      }
      return null;
    } finally {
      if (generation === this.generation) {
        this.publish({ busy: false });
      }
    }
  };

  /** #5102: an empty workout, with no program. Returns its id, or the open workout's. */
  startEmpty = async (): Promise<string | null> => {
    if (!this.current.ready || this.current.busy) {
      return null;
    }
    const active = this.current.data.workouts.find((workout) => workout.status === 'active');
    if (active) {
      if (isStaleWorkout(active, this.now())) {
        this.publish({ message: STALE_WORKOUT_NOTICE });
        return null;
      }
      return active.id;
    }
    const workout = createEmptyWorkout(this.connection.timezone, this.now(), this.uuid);
    workout.timers = { ...this.current.data.preferences.timers };
    const saved = await this.action((data) => ({ ...data, workouts: [...data.workouts, workout] }));
    return saved ? workout.id : null;
  };

  addLift = (workoutId: string, lift: AddedLift) =>
    this.action((data) => {
      const weightUnit = data.preferences.unitsByName[liftKey(lift.name)] ?? 'kg';
      const next = replaceWorkout(data, workoutId, (workout) =>
        addLift(workout, { ...lift, weightUnit }, this.uuid),
      );
      // The list and the history sheet look a unit up by the lift's id, which is new here.
      const added = next.workouts.find((workout) => workout.id === workoutId)!.exercises.at(-1)!;
      return {
        ...next,
        preferences: {
          ...next.preferences,
          units: { ...next.preferences.units, [added.id]: weightUnit },
        },
      };
    });

  removeLift = (workoutId: string, exerciseId: string) =>
    this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => removeLift(workout, exerciseId)),
    );

  updateSet = (
    workoutId: string,
    exerciseId: string,
    setId: string,
    field: 'weight' | 'reps',
    value: string,
  ): Promise<boolean> => {
    // #4778: edits to a set still being entered go through while Log Set saves, but a set already
    // logged keeps its tap-time values until that save lands, so a stale id from voice or the
    // floating window cannot rewrite the set being recorded.
    if (this.current.busy && this.isLoggedSet(workoutId, exerciseId, setId)) {
      return Promise.resolve(false);
    }
    return this.edit((data) =>
      replaceWorkout(data, workoutId, (workout) =>
        replaceSet(workout, exerciseId, setId, (set) => ({
          ...set,
          [field]: value.slice(0, field === 'weight' ? 20 : 4),
        })),
      ),
    );
  };

  private isLoggedSet(workoutId: string, exerciseId: string, setId: string): boolean {
    return (
      this.current.data.workouts
        .find((workout) => workout.id === workoutId)
        ?.exercises.find((exercise) => exercise.id === exerciseId)
        ?.sets.find((set) => set.id === setId)?.completedAt != null
    );
  }

  // #4778. A field edit is not refused while an action is saving: it shows at once and joins the
  // one pending write, which reads the newest data when it starts (trailing coalescing, no timer).
  // The action's own write still lands first, in order, and covers the edit if it ran later.
  private async edit(update: (data: WorkoutJournal) => WorkoutJournal): Promise<boolean> {
    if (!this.current.ready) {
      return false;
    }
    const generation = this.generation;
    let data: WorkoutJournal;
    try {
      data = update(this.current.data);
    } catch (error) {
      this.publish({
        message: error instanceof Error ? error.message : 'Could not update this set.',
      });
      return false;
    }
    this.changes++;
    const { issued, result } = this.enqueue(undefined, {
      coalesce: true,
      now: { data, message: null },
    });
    try {
      await result;
      return generation === this.generation;
    } catch (failure) {
      if (generation === this.generation && issued === this.issued) {
        this.publish({
          message:
            failureNotice(
              'Your latest entries could not be saved. Keep the app open and retry saving.',
              failure,
            ),
        });
      }
      return false;
    }
  }

  configureTimers = (
    workoutId: string,
    patch: Partial<TimerPreferences>,
    remember = false,
  ) =>
    this.action((data) => {
      const next = replaceWorkout(data, workoutId, (workout) => {
        if (workout.status !== 'active') {
          throw new Error('This workout is finished.');
        }
        const timers = timerPreferencesSchema.parse({ ...workout.timers, ...patch });
        return {
          ...workout,
          timers,
          ...(patch.warmupSeconds != null
            ? {
                warmupGoalSeconds: patch.warmupSeconds,
                warmupGoalSource: 'selected' as const,
              }
            : {}),
        };
      });
      return remember
        ? {
            ...next,
            preferences: {
              ...next.preferences,
              timers: timerPreferencesSchema.parse({
                ...next.preferences.timers,
                ...patch,
              }),
            },
          }
        : next;
    });

  setWeightUnit = (workoutId: string, exerciseId: string, unit: 'kg' | 'lb') =>
    this.edit((data) => {
      const exercise = data.workouts
        .find((x) => x.id === workoutId)
        ?.exercises.find((x) => x.id === exerciseId);
      if (!exercise) {
        throw new Error('This exercise is unavailable.');
      }
      return {
        ...replaceWorkout(data, workoutId, (workout) => ({
          ...workout,
          exercises: workout.exercises.map((x) =>
            x.id === exerciseId ? withWeightUnit(x, unit) : x,
          ),
        })),
        preferences: {
          ...data.preferences,
          units: { ...data.preferences.units, [exercise.relogOf ?? exerciseId]: unit },
          unitsByName: { ...data.preferences.unitsByName, [liftKey(exercise.name)]: unit },
        },
      };
    });

  reusePrevious = (
    workoutId: string,
    exerciseId: string,
    expected: ReturnType<typeof previousValueChanges>,
  ) =>
    this.action((data) =>
      replaceWorkout(data, workoutId, (workout) =>
        reusePreviousValues(workout, exerciseId, expected),
      ),
    );

  /** #3745: the lifter's answer on the rest card or in the window, marked `tapped`. */
  answerEffort = (workoutId: string, exerciseId: string, vsPlan: EffortVsPlan) =>
    this.edit((data) =>
      replaceWorkout(data, workoutId, (workout) => answerEffort(workout, exerciseId, vsPlan)),
    );

  /** #4155: the lifter's answer for one set, on the rest screen, the set sheet or the window. */
  answerSetEffort = (
    workoutId: string,
    exerciseId: string,
    setId: string,
    vsPlan: EffortVsPlan,
  ) =>
    this.edit((data) =>
      replaceWorkout(data, workoutId, (workout) =>
        answerSetEffort(workout, exerciseId, setId, vsPlan),
      ),
    );

  /**
   * #3745: the question about these exercises is on screen. Queued behind any running action rather
   * than refused while busy, since the set that opened the card is still saving when it shows.
   */
  showEffort = (workoutId: string, exerciseIds: readonly string[]): Promise<void> =>
    this.mark(workoutId, (workout) => showEffort(workout, exerciseIds));

  /** #4155: one set's question is on screen, on a rest between sets or in the window over it. */
  showSetEffort = (workoutId: string, exerciseId: string, setId: string): Promise<void> =>
    this.mark(workoutId, (workout) => showSetEffort(workout, exerciseId, setId));

  private mark(
    workoutId: string,
    update: (workout: WorkoutRecord) => WorkoutRecord,
  ): Promise<void> {
    const workout = this.current.data.workouts.find((x) => x.id === workoutId);
    if (!this.current.ready || !workout || workout.status !== 'active') return Promise.resolve();
    if (update(workout) === workout) return Promise.resolve();
    const generation = this.generation;
    return this.write((data) => ({
      ...data,
      workouts: data.workouts.map((x) =>
        x.id === workoutId && x.status === 'active' ? update(x) : x,
      ),
    })).catch((failure) => {
      // Report it: this write may be the newer one that an earlier edit's failure was left to (#4388).
      if (this.generation === generation) {
        this.publish({
          message: failureNotice(
            'Your latest entries could not be saved. Keep the app open and retry saving.',
            failure,
          ),
        });
      }
    });
  }

  resolveSuggestion = (
    workoutId: string,
    exerciseId: string,
    setId: string,
    accept: boolean,
  ) =>
    this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        const exercise = workout.exercises.find((exercise) => exercise.id === exerciseId);
        const set = exercise?.sets.find((set) => set.id === setId);
        if (!exercise || !set || set.completedAt !== null) {
          throw new Error('This set is unavailable.');
        }
        const suggestion = loadSuggestion(workout, exercise, set);
        return replaceSet(workout, exerciseId, setId, (set) => ({
          ...set,
          suggestionHandled: true,
          weight: accept && suggestion ? String(suggestion.weightKg) : set.weight,
        }));
      }),
    );

  /**
   * Two groups (#4388). Written first, as before: an action that ends a workout or leaves its screen
   * (`finish`, `finishStale`, `discard`, deleting history) and every action outside the set being
   * done. A failed write leaves the person where they were, with the message and Retry, and nothing
   * has moved or been announced. Shown first (`showFirst`): `recordSet`, `startSet`, where a failed
   * write leaves the change on a screen that has `WorkoutSaveNotice` and Retry in front of the person.
   * `busy` lasts until the write settles in both, so the next tap is accepted no sooner than before.
   * If a shown-first write fails the change stays on screen with the error and `retrySave`; `changes`
   * already counts it, so nothing is called saved until a write that includes it succeeds, and
   * `flush` will not upload it before then.
   */
  private action = async (
    update: (data: WorkoutJournal) => WorkoutJournal,
    { showFirst = false }: { showFirst?: boolean } = {},
  ): Promise<boolean> => {
    if (!this.current.ready || this.current.busy) {
      return false;
    }
    const generation = this.generation;
    if (!showFirst) {
      this.publish({ busy: true, message: null });
      let writing = false;
      try {
        update(this.current.data);
        writing = true;
        await this.write(update);
        return generation === this.generation;
      } catch (error) {
        if (generation === this.generation) {
          this.publish({
            message:
              writing && this.current.saveStatus === 'error'
                ? 'Could not save this action on the phone. Your earlier progress is preserved; retry.'
                : error instanceof Error
                  ? error.message
                  : 'Could not save this action.',
          });
        }
        return false;
      } finally {
        if (generation === this.generation) {
          this.publish({ busy: false });
        }
      }
    }
    let data: WorkoutJournal;
    try {
      data = update(this.current.data);
    } catch (error) {
      this.publish({
        message: error instanceof Error ? error.message : 'Could not save this action.',
      });
      return false;
    }
    this.changes++;
    try {
      await this.enqueue(undefined, {
        now: { data, busy: true, message: null },
        settled: { busy: false },
      }).result;
      return generation === this.generation;
    } catch (error) {
      if (generation === this.generation) {
        this.publish({
          message:
            this.current.saveStatus === 'error'
              ? 'Could not save this action on the phone. Your earlier progress is preserved; retry.'
              : error instanceof Error
                ? error.message
                : 'Could not save this action.',
        });
      }
      return false;
    } finally {
      if (generation === this.generation && this.current.busy) {
        this.publish({ busy: false });
      }
    }
  };

  startSet = (
    workoutId: string,
    exerciseId: string,
    setId: string,
    options: SetActionOptions = {},
  ) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (workout.runningSet) {
          throw new Error('Record the running set first.');
        }
        const next = replaceSet(endRest(running(workout), now), exerciseId, setId, (set) => {
          if (set.completedAt !== null) {
            throw new Error('This set is already recorded.');
          }
          return { ...set, startedAt: now };
        });
        return {
          ...next,
          flow: { stage: 'exercise', exerciseId },
          runningSet: { exerciseId, setId },
        };
      }),
      { showFirst: !options.writeFirst },
    );
  };
  recordSet = (
    workoutId: string,
    exerciseId: string,
    setId: string,
    options: SetActionOptions = {},
  ) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (
          workout.runningSet &&
          (workout.runningSet.exerciseId !== exerciseId ||
            workout.runningSet.setId !== setId)
        ) {
          throw new Error('Record the running set first.');
        }
        let restSeconds = 0;
        const recordedSet = replaceSet(
          endRest(running(workout), now, false),
          exerciseId,
          setId,
          (set) => {
            if (set.completedAt !== null) {
              throw new Error('This set is already recorded.');
            }
            setValues(set);
            restSeconds = set.planned?.restSeconds ?? 0;
            return {
              ...set,
              completedAt: Math.max(now, set.startedAt ?? workout.startedAt),
            };
          },
        );
        // #4225: a weight recorded away from the one the set opened on carries to the later sets.
        const next: WorkoutRecord = withNextSet(
          {
            ...recordedSet,
            exercises: recordedSet.exercises.map((x) =>
              x.id === exerciseId ? carryWeightForward(x, setId) : x,
            ),
          },
          exerciseId,
          this.uuid,
        );
        const partner = supersetNext(next, exerciseId, setId);
        const summary =
          !partner &&
          next.exercises
            .find((x) => x.id === exerciseId)!
            .sets.every((x) => x.completedAt !== null);
        // Every set's rest falls back to the current app's 90 s when its style sets none.
        restSeconds = effectiveRestSec(restSeconds);
        const recorded: WorkoutRecord = {
          ...next,
          flow: {
            stage: summary ? 'summary' : 'exercise',
            exerciseId: partner?.id ?? exerciseId,
          },
          runningSet: null,
          exercises: partner
            ? next.exercises.map((exercise) =>
                exercise.id === partner.id
                  ? { ...exercise, readyStartedAt: exercise.readyStartedAt ?? now }
                  : exercise,
              )
            : summary
              ? next.exercises.map((x) =>
                  x.id !== exerciseId
                    ? x
                    : {
                        ...x,
                        sets: x.sets.map((y) =>
                          y.id !== setId || y.startedAt === null
                            ? y
                            : { ...y, restAfterSec: 0 },
                        ),
                      },
                )
              : next.exercises,
          restAnchor: summary ? null : { exerciseId, setId, startedAt: now },
          // The last set still earns its rest, timed on the exercise summary until Next (#3111).
          rest: summary
            ? {
                exerciseId,
                setId,
                startedAt: now,
                endsAt: now + restSeconds * 1000,
                lastSet: true as const,
              }
            : restSeconds > 0
              ? { exerciseId, setId, startedAt: now, endsAt: now + restSeconds * 1000 }
              : null,
        };
        // #3745: the rest card opens on "how did it feel?", starting on As expected.
        return summary ? askEffort(recorded, exerciseId) : recorded;
      }),
      { showFirst: !options.writeFirst },
    );
  };
  skipRest = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => endRest(running(workout), now)),
    );
  };
  /** Freezes every clock until `resume`; the pause is in the journal, so it survives a kill (#3266). */
  pause = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => pauseWorkout(workout, now)),
    );
  };
  resume = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => resumeWorkout(workout, now)),
    );
  };
  beginExercises = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (
          workout.status !== 'active' ||
          workout.runningSet ||
          workout.flow?.stage !== 'warmup'
        ) {
          throw new Error('This workout has already moved past its warm-up.');
        }
        return {
          ...workout,
          warmupEndedAt: workout.warmupEndedAt ?? Math.max(now, workout.startedAt),
          exercises: workout.exercises.map((exercise, index) =>
            index === 0
              ? { ...exercise, readyStartedAt: exercise.readyStartedAt ?? now }
              : exercise,
          ),
          flow: { stage: 'exercise', exerciseId: workout.exercises[0].id },
        };
      }),
    );
  };
  advanceExercise = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (workout.status !== 'active' || workout.runningSet) {
          throw new Error('Record the running set before moving on.');
        }
        running(workout);
        const flow = nextExerciseFlow(workout);
        const rested = endRest(running(workout), now);
        return {
          ...rested,
          flow,
          exercises: rested.exercises.map((exercise) =>
            exercise.id === flow.exerciseId
              ? { ...exercise, readyStartedAt: exercise.readyStartedAt ?? now }
              : exercise,
          ),
        };
      }),
    );
  };
  chooseExercise = (workoutId: string, exerciseId: string, solo = false) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        const exercise = workout.exercises.find((exercise) => exercise.id === exerciseId);
        if (workout.status !== 'active' || workout.runningSet || !exercise) {
          throw new Error('Record the running set before choosing another exercise.');
        }
        const rested = endRest(running(workout), now);
        return {
          ...rested,
          // An empty workout has no warm-up to measure (#5102).
          warmupEndedAt: isNoProgram(workout) ? workout.warmupEndedAt : (workout.warmupEndedAt ?? now),
          soloExerciseId: solo ? exerciseId : null,
          exercises: rested.exercises.map((item) =>
            item.id === exerciseId
              ? { ...item, skipped: false, readyStartedAt: item.readyStartedAt ?? now }
              : item,
          ),
          flow: {
            stage: exercise.sets.every((set) => set.completedAt !== null)
              ? 'summary'
              : 'exercise',
            exerciseId,
          },
        };
      }),
    );
  };
  redoExercise = (workoutId: string, exerciseId: string) => {
    const now = this.now();
    const cloneId = this.uuid();
    const logId = this.uuid();
    const sourceSets =
      this.current.data.workouts
        .find((x) => x.id === workoutId)
        ?.exercises.find((x) => x.id === exerciseId)?.sets ?? [];
    const setIds = new Map(sourceSets.map((x) => [x.id, this.uuid()]));
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        const source = workout.exercises.find((exercise) => exercise.id === exerciseId);
        if (
          !source ||
          workout.status !== 'active' ||
          workout.runningSet ||
          source.sets.some((set) => set.completedAt === null)
        ) {
          throw new Error('Finish the running set before re-logging.');
        }
        const clone = {
          ...source,
          id: cloneId,
          logId,
          lastDate: workout.date,
          lastWeights: source.sets.map((x) => setValues(x).weight),
          lastReps: source.sets.map((x) => setValues(x).reps),
          relogOf: source.relogOf ?? source.id,
          supersetGroup: null,
          readyStartedAt: now,
          effortVsPlan: null,
          effortSource: null,
          effortShown: false,
          // #4155: a re-logged set is a new set, not yet asked about.
          sets: source.sets.map(({ effort: _effort, effortShown: _shown, ...set }) => ({
            ...set,
            id: setIds.get(set.id)!,
            startedAt: null,
            completedAt: null,
            restAfterSec: null,
            suggestionHandled: false,
            rpe: expectedRpe(
              source.exerciseType === 'bodyweight' ? undefined : set.planned?.percent,
              set.planned?.reps,
            ),
            rpeSource: 'expected' as const,
          })),
        };
        return {
          ...endRest(running(workout), now),
          exercises: [...endRest(running(workout), now).exercises, clone],
          soloExerciseId: clone.id,
          flow: { stage: 'exercise', exerciseId: clone.id },
        };
      }),
    );
  };
  swapExercise = (
    workoutId: string,
    exerciseId: string,
    alternative: Pick<
      SessionPreview['exercises'][number],
      | 'name'
      | 'muscles'
      | 'mainMuscles'
      | 'secondaryMuscles'
      | 'equipment'
      | 'instructions'
      | 'exerciseType'
      | 'estimated1rm'
      | 'lastReps'
      | 'lastDate'
      | 'lastWeights'
    > &
      Partial<
        Pick<
          SessionPreview['exercises'][number],
          'allTimePr1rm' | 'prevFromBaseline' | 'prevRepMaxReps'
        >
      >,
    // #4059: the incoming lift's last normal session, when the phone holds it.
    history: NormalSession | null = null,
  ) => {
    const now = this.now();
    const archiveId = this.uuid();
    const replacementLogId = this.uuid();
    const sourceSets =
      this.current.data.workouts
        .find((x) => x.id === workoutId)
        ?.exercises.find((x) => x.id === exerciseId)?.sets ?? [];
    const setIds = new Map(sourceSets.map((x) => [x.id, this.uuid()]));
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        const source = workout.exercises.find((exercise) => exercise.id === exerciseId);
        if (!source || workout.status !== 'active' || workout.runningSet) {
          throw new Error('Finish the running set before swapping exercises.');
        }
        const recorded = source.sets.filter((set) => set.completedAt !== null);
        const remaining = source.sets.filter((set) => set.completedAt === null);
        if (!remaining.length) {
          throw new Error('This exercise is already complete.');
        }
        const archive = recorded.length
          ? {
              ...source,
              id: archiveId,
              relogOf: source.relogOf ?? source.id,
              retired: true,
              swappedFrom: source.id,
              sets: recorded,
              // Left before its last set: no answer (#3745).
              effortVsPlan: null,
              effortSource: null,
              effortShown: false,
            }
          : null;
        // #4059: sets of this entry an earlier swap already set aside.
        const done = workout.exercises
          .filter((x) => x.retired && x.swappedFrom === source.id)
          .reduce((n, x) => n + x.sets.length, 0);
        const basis = { ...source, ...alternative, target80: null, latestWeight: null };
        const replacement = {
          ...source,
          ...alternative,
          slotName: source.slotName ?? source.name,
          logId: archive ? replacementLogId : source.logId,
          mainMuscles: alternative.mainMuscles ?? alternative.muscles,
          secondaryMuscles: alternative.secondaryMuscles ?? [],
          lastReps: alternative.lastReps ?? [],
          lastDate: alternative.lastDate ?? null,
          // #3671: the swapped-out exercise's record is not this one's.
          allTimePr1rm: alternative.allTimePr1rm ?? null,
          // #5039: nor is its rep record.
          prevRepMaxReps: alternative.prevRepMaxReps ?? null,
          effortVsPlan: null,
          effortSource: null,
          effortShown: false,
          prevFromBaseline: alternative.prevFromBaseline ?? false,
          latestWeight: null,
          target80: null,
          readyStartedAt: now,
          // Filled in again below in the lift's unit, so no set keeps an earlier one (#5031).
          sets: remaining.map(({ shownUnit: _old, ...set }) => {
            // #5102: nothing is planned in an empty workout, so the new lift opens as an added one does.
            if (isNoProgram(workout)) {
              const weight = openWeight(alternative.exerciseType);
              return {
                ...set,
                id: setIds.get(set.id)!,
                weight,
                filledWeight: weight,
                reps: '',
                startedAt: null,
              };
            }
            const plan = swappedSet(workout, source, set, alternative, history, done);
            return {
              ...set,
              ...plan,
              id: setIds.get(set.id)!,
              weight: String(initialWeightIn(basis, plan.planned, source.weightUnit)),
              filledWeight: String(initialWeightIn(basis, plan.planned, source.weightUnit)),
              startedAt: null,
              plannedWeight: prescribedWeight(basis, plan.planned),
              suggestionHandled: false,
            };
          }),
        };
        const rested = endRest(running(workout), now);
        return {
          ...rested,
          exercises: [
            ...rested.exercises.map((exercise) =>
              exercise.id === exerciseId ? replacement : exercise,
            ),
            ...(archive ? [archive] : []),
          ],
          flow: { stage: 'exercise', exerciseId },
        };
      }),
    );
  };
  showSession = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (workout.status !== 'active') {
          throw new Error('This workout is already finished.');
        }
        const flow = workoutFlow(workout);
        return {
          ...endRest(running(workout), now),
          soloExerciseId: null,
          hubReturnStage: flow.stage === 'review' ? workout.hubReturnStage : flow.stage,
          flow: { stage: 'review', exerciseId: flow.exerciseId },
        };
      }),
    );
  };
  continueSession = (workoutId: string) =>
    this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (workout.status !== 'active') {
          throw new Error('This workout is already finished.');
        }
        const exercise =
          workout.exercises.find(
            (exercise) => exercise.id === workout.runningSet?.exerciseId,
          ) ??
          workout.exercises.find(
            (exercise) =>
              !exercise.retired &&
              !exercise.relogOf &&
              !exercise.skipped &&
              exercise.sets.some((set) => set.completedAt === null),
          );
        if (!exercise) {
          throw new Error('All exercises are complete. Finish the workout.');
        }
        const stage = workout.hubReturnStage === 'warmup' ? 'warmup' : 'exercise';
        return {
          ...workout,
          soloExerciseId: null,
          hubReturnStage: null,
          flow: { stage, exerciseId: exercise.id },
        };
      }),
    );
  skipExercise = (workoutId: string) => {
    const now = this.now();
    return this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (workout.status !== 'active') {
          throw new Error('This workout is already finished.');
        }
        const flow = workoutFlow(workout);
        const next = nextExerciseFlow(workout);
        const rested = endRest(running(workout), now);
        return {
          ...rested,
          runningSet: null,
          soloExerciseId: null,
          flow: workout.soloExerciseId
            ? { stage: 'review', exerciseId: flow.exerciseId }
            : next,
          exercises: rested.exercises.map((exercise) => ({
            ...exercise,
            skipped: exercise.id === flow.exerciseId ? true : exercise.skipped,
            readyStartedAt:
              exercise.id === next.exerciseId
                ? (exercise.readyStartedAt ?? now)
                : exercise.readyStartedAt,
            sets: exercise.sets.map((set) =>
              set.id === workout.runningSet?.setId ? { ...set, startedAt: null } : set,
            ),
          })),
        };
      }),
    );
  };
  finish = async (workoutId: string) => {
    const now = this.now();
    const saved = await this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => finishWorkout(workout, now)),
    );
    if (saved) {
      void this.sync();
    }
    return saved;
  };
  /** #3664: saves a stale workout as it stood at its last recorded set, then uploads it. */
  finishStale = async (workoutId: string) => {
    const saved = await this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (!isStaleWorkout(workout, this.now())) {
          throw new Error('This workout is still in progress.');
        }
        return finishStaleWorkout(workout);
      }),
    );
    if (saved) {
      void this.sync();
    }
    return saved;
  };
  discard = (workoutId: string) =>
    this.action((data) =>
      replaceWorkout(data, workoutId, (workout) => {
        if (workout.status !== 'active') {
          throw new Error('This workout is already finished.');
        }
        return {
          ...workout,
          status: 'discarded',
          runningSet: null,
          rest: null,
          restAnchor: null,
        };
      }),
    );
  removeCompleted = (workoutId: string) =>
    this.action((data) => {
      const workout = data.workouts.find((workout) => workout.id === workoutId);
      if (workout && (workout.status !== 'completed' || workout.pending.length)) {
        throw new Error('Upload this workout before deleting its history.');
      }
      return {
        ...data,
        workouts: data.workouts.filter((workout) => workout.id !== workoutId),
        removed: workout ? withRemoved(data.removed, [workoutId], this.now()) : data.removed,
      };
    });

  /**
   * Drops one exercise from an uploaded workout's two-week copy, once its delete is queued. The
   * history view counts a just-uploaded workout from this copy for `UPLOAD_GRACE_MS`, and the queued
   * delete leaves the outbox as soon as it is sent, so without this the exercise would show again
   * until the grace ran out (#3880 review).
   */
  removeCompletedExercise = (workoutId: string, exerciseLogId: string) =>
    this.action((data) => {
      const workout = data.workouts.find((workout) => workout.id === workoutId);
      if (!workout) {
        return data;
      }
      if (workout.status !== 'completed' || workout.pending.length) {
        throw new Error('Upload this workout before deleting its history.');
      }
      return replaceWorkout(data, workoutId, (current) => ({
        ...current,
        exercises: current.exercises.filter((exercise) => exercise.logId !== exerciseLogId),
      }));
    });

  sync = (): Promise<void> => {
    if (!this.current.ready || this.current.busy) {
      return Promise.resolve();
    }
    if (this.syncing) {
      return this.syncing;
    }
    // Nothing unsaved and nothing to upload: a sync would only publish and rewrite the journal.
    if (
      this.changes === this.persisted &&
      !this.current.data.workouts.some(
        (workout) =>
          workout.status === 'completed' && workout.pending.some((item) => !deadLettered(item)),
      )
    ) {
      return Promise.resolve();
    }
    const generation = this.generation;
    this.publish({ syncing: true });
    this.syncing = this.flush(generation).finally(() => {
      if (generation === this.generation) {
        this.syncing = null;
        this.publish({ syncing: false });
      }
    });
    return this.syncing;
  };
  private async flush(generation: number) {
    try {
      // Nothing is sent that is only on screen: an action shows its change before its write has
      // landed, and a write that failed leaves it so (#4388). Before each upload, wait for the
      // queued writes and save anything still unsaved.
      const saved = async () => {
        await this.writes;
        if (generation === this.generation && this.changes !== this.persisted) {
          await this.write();
        }
      };
      await saved();
      while (generation === this.generation && !this.current.busy) {
        // A write set aside (#3638) is passed over, so the workouts behind it still upload. One
        // short of that waits out its back-off (`retryAt`): the later writes of its own workout
        // stay behind it (the log before its completion), while other workouts go ahead (#4720).
        const now = this.now();
        const next = this.current.data.workouts.flatMap((candidate) => {
          if (candidate.status !== 'completed') {
            return [];
          }
          const head = candidate.pending.find((item) => !deadLettered(item));
          return head && !(head.rejected?.retryAt !== undefined && head.rejected.retryAt > now)
            ? [{ workout: candidate, pending: head }]
            : [];
        })[0];
        if (!next) {
          return;
        }
        const { workout, pending } = next;
        if (this.changes !== this.persisted) {
          await saved();
          continue;
        }
        try {
          const { superseded } = await pushMutation(this.connection, mutationFor(workout, pending));
          if (generation !== this.generation) {
            return;
          }
          const now = this.now();
          await this.write((data) => {
            // Set-aside writes for the same row, earlier in the queue, are made obsolete by this
            // accepted one: Retry would put an older value over it.
            let replaced = 0;
            const next = replaceWorkout(data, workout.id, (latest) => {
              const upTo = latest.pending.slice(
                0,
                latest.pending.findIndex((item) => item.id === pending.id) + 1,
              );
              const older = latest.pending.filter(
                (item) =>
                  item.id !== pending.id &&
                  supersededOnRetry(upTo, item.id, (a, b) => sharesPendingRow(latest, a, b)) !== null,
              );
              replaced = older.length;
              const remaining = latest.pending.filter(
                (item) => item.id !== pending.id && !older.some((x) => x.id === item.id),
              );
              return {
                ...latest,
                pending: remaining,
                syncedAt: remaining.length === 0 ? now : null,
                syncError: remaining.some(deadLettered) ? setAsideNotice : null,
              };
            });
            // The server kept a newer copy of this record (#4739): accepted, so the write leaves
            // the queue as before, and the person is told in Sync health. Never a value, never
            // `syncError` (nothing failed).
            let notices = next.notices ?? [];
            if (replaced) {
              notices = addNotice(notices, replacedNotice('workout upload'));
            }
            if (superseded) {
              notices = addNotice(notices, SUPERSEDED_NOTICE);
            }
            return notices.length ? { ...next, notices } : next;
          });
          if (pending.domain === 'complete_workout' && generation === this.generation) {
            this.onSynced();
          }
        } catch (error) {
          if (generation !== this.generation) {
            return;
          }
          const refusal = refusalOf(error);
          const rejected = refusal === null ? null : countRefusal(pending.rejected, refusal, this.now());
          const message =
            rejected && deadLettered({ rejected })
              ? setAsideNotice
              : error instanceof ApiError && [401, 403].includes(error.status)
                ? 'Sign in again to upload this workout. It is saved on this phone.'
                : failureNotice(
                    'Workout saved on this phone. Upload is pending; retry when connected.',
                    error,
                  );
          await this.write((data) =>
            replaceWorkout(data, workout.id, (latest) => ({
              ...latest,
              pending: rejected
                ? latest.pending.map((item) => (item.id === pending.id ? { ...item, rejected } : item))
                : latest.pending,
              syncError: message,
            })),
          );
          // A counted refusal is held back by its own back-off, and the rest goes on.
          if (rejected) {
            continue;
          }
          return;
        }
      }
    } catch (failure) {
      if (generation === this.generation) {
        this.publish({
          message:
            failureNotice(
              'Could not save the upload status locally. Your workout has been kept; retry saving.',
              failure,
            ),
        });
      }
    }
  }
  // Sync health: the writes set aside, and Retry / Discard for one of them.
  failed(): FailedItem[] {
    return [
      ...this.current.data.workouts.flatMap((workout) =>
        workout.pending
          .filter((item) => deadLettered(item))
          .map((item) => failedItem('workout', item.id, item.domain, workout.date, item.rejected!)),
      ),
      ...keptItems('workout', this.current.kept, KEPT_JOURNAL_LABEL, KEPT_JOURNAL_DETAIL),
      // #3671: a saved workout this version could not read, kept with whatever it had not sent.
      ...this.current.data.setAside.map((item) =>
        failedItem('workout', item.id, 'workout_log', item.date, {
          error: item.error,
          at: item.at,
          attempts: 1,
        }),
      ),
    ];
  }
  retryState(id: string): RetryState {
    if (
      this.current.kept.some((entry) => entry.id === id) ||
      this.current.data.setAside.some((item) => item.id === id)
    ) {
      return 'failing';
    }
    const item = this.current.data.workouts
      .flatMap((workout) => workout.pending)
      .find((pending) => pending.id === id);
    return !item ? 'synced' : item.rejected ? 'failing' : 'waiting';
  }
  retryRejected = async (id: string) => {
    if (this.current.data.setAside.some((item) => item.id === id)) {
      const now = this.now();
      await this.write((data) => rereadSetAside(data, id, now));
      await this.sync();
      return;
    }
    await this.write((data) => {
      // A later live write sets the same row (queued, or going up now): sending this older one
      // after it would put the older value over the newer. Drop it and say so.
      const owner = data.workouts.find((workout) => workout.pending.some((item) => item.id === id));
      if (owner && supersededOnRetry(owner.pending, id, (a, b) => sharesPendingRow(owner, a, b))) {
        const now = this.now();
        const next = replaceWorkout(data, owner.id, (latest) => {
          const remaining = latest.pending.filter((item) => item.id !== id);
          return {
            ...latest,
            pending: remaining,
            syncedAt: remaining.length === 0 ? now : null,
            syncError: remaining.some(deadLettered) ? setAsideNotice : null,
          };
        });
        return { ...next, notices: addNotice(next.notices ?? [], replacedNotice('workout upload')) };
      }
      return {
        ...data,
        workouts: data.workouts.map((workout) => ({
          ...workout,
          pending: workout.pending.map((item) =>
            item.id === id && deadLettered(item) ? { ...item, rejected: undefined } : item,
          ),
        })),
      };
    });
    await this.sync();
  };
  // The person has seen the notices.
  acknowledgeSetAside = async () => {
    if (!this.current.data.notices?.length) {
      return;
    }
    await this.write(({ notices: _seen, ...data }) => data);
  };
  // #3880: the done screen's Retry upload. A plain sync passes over a write set aside (#3638), so
  // this clears the refusals on every write of this one workout and sends them again.
  retryWorkout = async (workoutId: string) => {
    await this.write((data) => ({
      ...data,
      workouts: data.workouts.map((workout) =>
        workout.id !== workoutId
          ? workout
          : {
              ...workout,
              pending: workout.pending.map((item) =>
                deadLettered(item) ? { ...item, rejected: undefined } : item,
              ),
            },
      ),
    }));
    await this.sync();
  };
  // Discard: that one write is not sent. The workout stays on this phone; once nothing is left to
  // send it counts as uploaded, so it can be deleted from this phone's history.
  discardRejected = async (id: string) => {
    const record = this.current.kept.find((entry) => entry.id === id);
    if (record) {
      await removeKept(this.storage, key, record);
      this.publish({ kept: await listKept(this.storage, key) });
      return;
    }
    if (this.current.data.setAside.some((item) => item.id === id)) {
      await this.write((data) => ({
        ...data,
        setAside: data.setAside.filter((item) => item.id !== id),
      }));
      return;
    }
    const now = this.now();
    await this.write((data) => ({
      ...data,
      workouts: data.workouts.map((workout) => {
        if (!workout.pending.some((item) => item.id === id && deadLettered(item))) {
          return workout;
        }
        const remaining = workout.pending.filter((item) => item.id !== id);
        return {
          ...workout,
          pending: remaining,
          syncedAt: remaining.length === 0 ? now : null,
          syncError: remaining.some(deadLettered) ? setAsideNotice : null,
        };
      }),
    }));
    void this.sync();
  };
}
const setAsideNotice =
  'The server refused part of this workout. It is kept on this phone; see Sync health under More → Data & Sync.';
