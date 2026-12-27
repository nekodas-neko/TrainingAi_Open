import { ACTIVITY_DELETED_NOTICE } from '@trainingai/shared/errors';
import { fieldsBefore, overtaken } from '../../../core/sync/later-change.ts';
import { wasSkippedForDeletedRow } from '../../../core/sync/push-answer.ts';
import { sameActivityField, sameActivityValue } from '@trainingai/shared/validation/activity-log';
import { PrescribedRunPatchBody } from '@trainingai/shared/validation/prescribed-run';
import { resolveFailedOutboxIds } from '@trainingai/shared/sync/push-retry';
import {
  addNotice,
  countRefusal,
  noticesSchema,
  replacedNotice,
  refusalOf,
  rejectionSchema,
  type Rejection,
} from '../../../core/sync/set-aside.ts';
import { z } from 'zod';
import { isolateUnreadable, unreadableSchema } from '../../../core/sync/unreadable.ts';
import {
  keepCompanion,
  keepRaw,
  keptKey,
  listKept,
  removeKept,
  restoreKept,
  type KeptRecord,
} from '../../../core/sync/kept-record.ts';
import { deadLettered, discardRow, retryRow, type QueueList } from './sync-health.ts';
import { STALE_WORKOUT_MS } from '../../workouts/logging/workout.ts';
import { DEFAULT_TZ, msToHHMMInTz, toAestDay } from '@trainingai/shared/date-utils';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import {
  activityPayload,
  activityTypeSchema,
  type ActivityPayload,
  type ActivityType,
} from './models.ts';

import {
  guidanceSchema,
  fitnessPayloadSchema,
  fitnessResult,
  walkSegments,
  walkPlan,
  testDuration,
  savableStepEstimate,
  type Guidance,
  type FitnessProfile,
} from './guidance.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import {
  filterFix,
  initialFixFilterState,
  speedCeilingMps,
  type FixFilterState,
} from '@trainingai/shared/activity/route-fix-filter';
import { routeUntil, summariseRoute } from '@trainingai/shared/activity/route-summary';
import { CadenceLog, WalkPace, walkSegmentStats, type PaceSnapshot } from './walk-pace.ts';
import { hrFields, hrSamples, type HrWindow } from './hr-window.ts';
import { supportsCadence } from '@trainingai/shared/health/cadence';
import {
  fixIsUsable,
  liveRouteStats,
  routeEligible,
  routePointSchema,
  type RoutePoint,
} from './route-recording.ts';
import { backgroundNotification } from './background-recording.ts';
import type { ServiceClock, ServiceNotification } from '../../../integrations/activity-service/shared-service.ts';

const sessionSchema = z.object({
  id: z.uuid(),
  type: activityTypeSchema,
  title: z.string().max(120),
  mode: z.enum(['pre', 'active', 'done']),
  startMs: z.number().nullable(),
  endMs: z.number().nullable(),
  pausedMs: z.number().nonnegative(),
  pauseStartMs: z.number().nullable(),
  // Each finished pause, wall clock, beside the `pausedMs` total: splits, the pace series and time in
  // zone need to know where the pauses fell (#4253). Absent on a recording started before this.
  pausedRanges: z.array(z.object({ startMs: z.number(), endMs: z.number() })).optional(),
  notes: z.string().max(1000),
  distance: z.string(),
  guidance: guidanceSchema.optional(),
  target: z
    .object({
      label: z.string(),
      minutes: z.number().nullable(),
      hrLow: z.number(),
      hrHigh: z.number(),
    })
    .optional(),
});
export type ActivitySession = z.infer<typeof sessionSchema>;
// A refused row keeps the server's words on it (`core/sync/set-aside.ts`): backoff, then
// dead-lettered, when the flush skips it and Sync health's Retry / Discard reads it.
const rejection = rejectionSchema;
export type { Rejection };
export { deadLettered };
const localRow = z.object({
  payload: activityPayload,
  pending: z.boolean(),
  rejected: rejection.optional(),
  // #5060: what was posted and not yet answered. The server may hold it, so before a later edit is
  // sent the server is asked for it: that is how the phone learns the id it was filed under.
  sent: activityPayload.optional(),
  // #5265. The activity as it was before this edit, for the fields the edit carries, so a day that
  // shows neither is known to hold a later change. Absent on a new activity.
  before: z.record(z.string(), z.unknown()).optional(),
});
const localRun = z.object({
  date: z.string(),
  payload: PrescribedRunPatchBody,
  pending: z.boolean(),
  rejected: rejection.optional(),
});
const localTest = z.object({
  payload: fitnessPayloadSchema,
  pending: z.boolean(),
  rejected: rejection.optional(),
});
const savedSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  session: sessionSchema.nullable(),
  rows: z.array(localRow),
  runs: z.array(localRun).default([]),
  tests: z.array(localTest).default([]),
  // #4720: queued changes that stopped parsing, kept as stored (core/sync/unreadable.ts).
  unreadable: z.array(unreadableSchema).default([]),
  // #4726: set-aside rows a newer save of the same record replaced, kept until seen.
  setAside: noticesSchema.default([]),
  // #5256: activities this phone is deleting (nothing to tell when an edit of one is skipped), and
  // those the server has said are deleted (a finished walk is not queued again for one).
  removedHere: z.array(z.string()).catch([]).default([]),
  gone: z.array(z.string()).catch([]).default([]),
  // #5268. A walk saved again (more heart rate) while its delete is waiting: kept here and queued
  // if that delete is discarded, since Done may have closed the walk by then.
  held: z.array(activityPayload).catch([]).default([]),
});
// Enough to outlast any queued edit.
const MAX_REMEMBERED_IDS = 50;
const remember = (ids: string[], id: string) =>
  [...ids.filter((item) => item !== id), id].slice(-MAX_REMEMBERED_IDS);
// The recording's GPS points, kept apart from the main record so a fix every few seconds does not
// rewrite every saved activity with it. Tied to the recording by its start time, which is set once
// at Start and survives the session's ID being replaced by the server's after an upload.
const routeSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  startMs: z.number(),
  points: z.array(routePointSchema),
});
// The guided walk's pacer tally and cadence readings, written with the route at each checkpoint and
// tied to the recording the same way, so a kill mid-walk keeps its adherence and cadence (#3549).
const bandCounts = z.object({
  green: z.number(),
  amber: z.number(),
  red: z.number(),
  stopped: z.number(),
});
const paceSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  startMs: z.number(),
  tallies: z.record(
    z.string(),
    z.object({
      cadence: bandCounts.optional(),
      speed: bandCounts.optional(),
      hr: bandCounts.optional(),
    }),
  ),
  readings: z.array(z.tuple([z.number(), z.number()])),
});
// A saved row replaces any row with its id. When the one it replaces was set aside, the person is
// told, as for every other queue (#4726).
function replaceRow<T extends { rejected?: Rejection; sent?: ActivityPayload }>(
  rows: T[],
  id: string,
  notices: string[],
  what: string,
): { rows: T[]; setAside: string[]; sent?: ActivityPayload } {
  const idOf = (row: T) => (row as { payload?: { id?: unknown } }).payload?.id;
  const dropped = rows.some((row) => idOf(row) === id && deadLettered(row));
  return {
    rows: rows.filter((row) => idOf(row) !== id),
    setAside: dropped ? addNotice(notices, replacedNotice(what)) : notices,
    sent: rows.find((row) => idOf(row) === id)?.sent,
  };
}
// The row now goes by the id the server filed it under, wherever this store holds the old one. Any
// other copy of that id is the row the server overwrote.
function filedUnder(data: Data, from: string, to: string): Data {
  return {
    ...data,
    // A server from before #5264 gives a deleted row's id to a new activity at the same date and
    // time, so what was remembered about that id is about an activity that no longer goes by it.
    ...forgetId(data, to),
    rows: data.rows
      .filter((row) => row.payload.id !== to)
      .map((row) =>
        row.payload.id === from
          ? { ...row, payload: { ...row.payload, id: to }, sent: row.sent && { ...row.sent, id: to } }
          : row,
      ),
    session: data.session?.id === from ? { ...data.session, id: to } : data.session,
    runs: data.runs.map((run) =>
      run.payload.activityLogId === from ? { ...run, payload: { ...run.payload, activityLogId: to } } : run,
    ),
  };
}
function forgetId(data: Pick<Data, 'gone' | 'removedHere'>, id: string) {
  const other = (entry: string) => entry !== id;
  return { gone: data.gone.filter(other), removedHere: data.removedHere.filter(other) };
}
/** A kept recording, and when it is one that was left open too long to resume (#4745). */
export type KeptRecording = KeptRecord & {
  stale?: { title: string; date: string; savable: boolean; saved?: boolean };
};
// A recording that has gone unattended this long is not resumed: the same four hours the workout
// journal uses for an unfinished workout (`STALE_WORKOUT_MS`, #3664).
export const STALE_RECORDING_MS = STALE_WORKOUT_MS;
// The last time a recording was doing anything: its end if it is finished, else the later of its
// start, its last finished pause and its last GPS point, and the moment a pause began. A recording
// that never began has no clock to go stale.
// `tallyAtMs` is the time of the last cadence or pace reading kept with the recording: a treadmill or
// timed indoor session has no route, and that tally is the only clock it keeps while it runs.
export function recordingLastActivityMs(
  session: ActivitySession,
  route: RoutePoint[],
  tallyAtMs: number | null = null,
): number | null {
  if (session.startMs === null) {
    return null;
  }
  if (session.mode === 'done' && session.endMs !== null) {
    return session.endMs;
  }
  return Math.max(
    session.startMs,
    session.pauseStartMs ?? 0,
    ...(session.pausedRanges ?? []).map((range) => range.endMs),
    ...route.map((point) => point.t),
    tallyAtMs ?? 0,
  );
}
export function recordingIsStale(
  session: ActivitySession,
  route: RoutePoint[],
  now: number,
  tallyAtMs: number | null = null,
) {
  const last = recordingLastActivityMs(session, route, tallyAtMs);
  return last !== null && now - last > STALE_RECORDING_MS;
}
// A recording that was left open, finished at its last moment of activity: what Save keeps.
function finishedAsItWas(session: ActivitySession, last: number): ActivitySession {
  const paused = session.pauseStartMs === null ? 0 : Math.max(0, last - session.pauseStartMs);
  return {
    ...session,
    mode: 'done',
    endMs: last,
    pausedMs: session.pausedMs + paused,
    pausedRanges: closePause(session, last),
    pauseStartMs: null,
  };
}
const MIN_SAVED_MS = 60_000;
// A route with the kept points first and the live ones after them, where the kept points end.
export function keptFirst(kept: RoutePoint[], live: RoutePoint[]): RoutePoint[] {
  const last = kept.at(-1)?.t ?? -Infinity;
  return [...kept, ...live.filter((point) => point.t > last)];
}
type Data = Pick<
  z.infer<typeof savedSchema>,
  'session' | 'rows' | 'tests' | 'runs' | 'unreadable' | 'setAside' | 'removedHere' | 'gone' | 'held'
>;
export type ActivityState = Data & {
  /** Saved recordings this version could not read, copied aside whole (#4725). Not saved in the record. */
  kept: KeptRecording[];
  route: RoutePoint[];
  ready: boolean;
  syncing: boolean;
  error: string | null;
};
export const emptyActivity: ActivityState = {
  session: null,
  rows: [],
  tests: [],
  runs: [],
  unreadable: [],
  setAside: [],
  removedHere: [],
  gone: [],
  held: [],
  kept: [],
  route: [],
  ready: false,
  syncing: false,
  error: null,
};
const key = 'activities.v1';
// A saved record whose recording in progress is there but does not read.
function sessionUnreadable(record: unknown) {
  const session = (record as { session?: unknown } | null)?.session;
  return session != null && !sessionSchema.safeParse(session).success;
}
const routeKey = 'activities.route.v1';
const paceKey = 'activities.pace.v1';
// At most this long between route checkpoints, so a kill loses a few seconds of points at most.
export const ROUTE_CHECKPOINT_MS = 5000;
/** The session's finished pauses, with the one now open (if any) closed at `now`. */
export function closePause(session: ActivitySession, now: number) {
  const ranges = session.pausedRanges ?? [];
  return session.pauseStartMs === null
    ? ranges
    : [...ranges, { startMs: session.pauseStartMs, endMs: Math.max(session.pauseStartMs, now) }];
}
export function elapsedMs(session: ActivitySession, now: number) {
  if (session.startMs === null) {
    return 0;
  }
  return Math.max(
    0,
    (session.pauseStartMs ?? session.endMs ?? now) - session.startMs - session.pausedMs,
  );
}
/**
 * The notification clock for an activity under way (#3626), from the same `elapsedMs` the screen
 * shows. Running, it counts up from the start moved on by the time already paused, so the system
 * chronometer keeps time with the app suspended; paused, it is the frozen elapsed time. The current
 * app's run chip counts up from a fixed start the same way (`lib/native/run-status-chip.ts`).
 */
export function activityClock(session: ActivitySession): ServiceClock | null {
  if (session.mode !== 'active' || session.startMs === null) {
    return null;
  }
  return {
    startedAt: session.startMs + session.pausedMs,
    pausedElapsedMs: session.pauseStartMs === null ? null : elapsedMs(session, session.pauseStartMs),
  };
}
/** What the activity notification says while the activity runs: the service text and its clock. */
export function activityServiceNotification(session: ActivitySession): ServiceNotification | null {
  const clock = activityClock(session);
  return clock ? { ...backgroundNotification(session), clock } : null;
}
// The recording screen's live readout: distance over active time to now. Measured to now, not to
// the last fix: a pause that ended after the last fix is already subtracted, and measuring to the
// fix then read 0:00/km after every resume.
export function liveRouteReadout(session: ActivitySession, route: RoutePoint[], now: number) {
  return liveRouteStats(route, elapsedMs(session, now) / 1000, session.type.id, session.pausedRanges);
}
/** A free walk, run, hike or treadmill: the recordings that save the strap's cadence (#3648). */
export function logsCadence(session: { type: { id: string }; guidance?: unknown }) {
  return !session.guidance && supportsCadence(session.type.id);
}
/**
 * The route a finished activity keeps: the fixes up to its end. A guided walk that ended with the
 * phone locked kept recording until the screen's timer next ran (#3674); a free activity has no
 * fixes after its end, so this changes nothing there.
 */
export function finishedRoute(session: ActivitySession, route: RoutePoint[]): RoutePoint[] {
  return session.endMs === null ? route : routeUntil(route, session.endMs);
}
export function sessionPayload(
  session: ActivitySession,
  timezone: string,
  allFixes: RoutePoint[] = [],
  pace: WalkPace | null = null,
  recorded: { hr?: HrWindow | null; cadence?: CadenceLog | null } = {},
): ActivityPayload {
  if (session.mode !== 'done' || session.startMs === null || session.endMs === null) {
    throw new Error('Finish this activity before saving.');
  }
  const route = finishedRoute(session, allFixes);
  // The same fields the current app saves for a GPS activity, with the average pace over the
  // activity's active time, the seconds its duration counts (#3092).
  const summary = routeEligible(session)
    ? summariseRoute(route, elapsedMs(session, session.endMs) / 1000, {
        activityTypeId: session.type.id,
        pausedRanges: session.pausedRanges,
      })
    : null;
  const { distanceKm: routeKm, ...routeFields } = summary ?? {};
  const distanceKm = summary
    ? routeKm || undefined
    : session.distance.trim()
      ? Number(session.distance.replace(',', '.'))
      : undefined;
  const activeSec = elapsedMs(session, session.endMs) / 1000;
  const cadence =
    recorded.cadence && recorded.cadence.startMs === session.startMs && logsCadence(session)
      ? recorded.cadence
      : null;
  return activityPayload.parse({
    id: session.id,
    date: toAestDay(new Date(session.startMs), timezone),
    activityType: session.type.id,
    title: session.title.trim() || session.type.label,
    durationMin: Math.round(elapsedMs(session, session.endMs) / 6000) / 10,
    startTime: msToHHMMInTz(session.startMs, timezone),
    endTime: msToHHMMInTz(session.endMs, timezone),
    ...(distanceKm !== undefined ? { distanceKm } : {}),
    ...routeFields,
    // The walk's avg and max HR, and any free activity's: the window's strap or ring readings.
    ...hrFields(recorded.hr),
    ...(cadence ? cadence.payload(activeSec) : {}),
    ...(session.guidance?.kind === 'walk'
      ? (() => {
          const segments = walkSegments(session.guidance.config, activeSec);
          const samples = hrSamples(recorded.hr);
          const walkRoute = routeEligible(session) ? route : [];
          // Each block's HR, distance and pace, as the current app's walk saves them (#3641). A walk
          // paced from the strap also stores its cadence and each block's adherence (#2242).
          return pace && pace.startMs === session.startMs
            ? {
                segments: pace.segments(segments, samples, walkRoute),
                ...pace.cadencePayload(activeSec),
              }
            : {
                segments: walkSegmentStats({
                  segments,
                  startMs: session.startMs!,
                  hrSamples: samples,
                  route: walkRoute,
                }),
              };
        })()
      : {}),
    ...(session.notes.trim() ? { notes: session.notes.trim() } : {}),
  });
}
// Times come back with seconds ("07:15:00") where they may have been held without.
function sameHeldValue(field: string, now: unknown, was: unknown) {
  if ((field === 'startTime' || field === 'endTime') && typeof now === 'string') {
    return now.slice(0, 5) === String(was).slice(0, 5);
  }
  return was === null ? now === null : sameActivityValue(field, now, was);
}
export function confirmedActivity(payload: ActivityPayload, rows: Record<string, unknown>[]) {
  return (
    rows.find(
      (row) =>
        z.uuid().safeParse(row.id).success &&
        (row.id === payload.id ||
          (!!payload.startTime &&
            sameActivityValue('startTime', row.startTime, payload.startTime))) &&
        Object.entries(payload).every(
          ([field, value]) =>
            field === 'id' || value === undefined || sameActivityValue(field, row[field], value),
        ),
    ) ?? null
  );
}
export class ActivityStore {
  // The guided walk's live pacer and what it has recorded. Kept in memory and tied to the walk by its
  // start time; a kill mid-walk loses the cadence of that walk, not the walk (#3525).
  pace: WalkPace | null = null;
  // A free walk's, run's, hike's or treadmill's cadence readings, tied to it the same way (#3648).
  cadence: CadenceLog | null = null;
  // What a kill left of the walk's pacer, held until the walk's own pacer is created and restored.
  private savedPace: PaceSnapshot | null = null;
  private current: ActivityState = emptyActivity;
  private listeners = new Set<() => void>();
  private writes: Promise<unknown> = Promise.resolve();
  private flushing: Promise<void> | null = null;
  private confirmedInRun = false;
  private generation = 0;
  private routeWrites: Promise<unknown> = Promise.resolve();
  private routeSavedMs = -Infinity;
  // The fix filter's speed-recovery memory. In memory only: a restart begins it afresh.
  private fixFilter: FixFilterState = initialFixFilterState;
  private routeTimer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private storage: ScopedStorage,
    private connection: AccountConnection,
    private uuid: () => string,
    private invalidate: () => void,
    private now = Date.now,
  ) {}
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<ActivityState>) {
    this.current = { ...this.current, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  async initialize() {
    const generation = this.generation;
    try {
      const raw = await this.storage.get(key);
      let record: unknown = raw ? JSON.parse(raw) : null;
      // A recording in progress that no longer parses is copied aside whole, with its route and
      // pace tally, before anything is written over it. The store then opens with no recording; if
      // a copy cannot be made it stays closed, as it always did (#4725).
      if (raw && sessionUnreadable(record)) {
        // The copy may be one an earlier open already made, so its stamp is the one the route and
        // pace copies are saved under; restore and Discard find them by it.
        const kept = await keepRaw(this.storage, key, raw, this.now());
        for (const companion of [routeKey, paceKey]) {
          const companionRaw = await this.storage.get(companion);
          if (companionRaw !== null) {
            await keepCompanion(this.storage, companion, kept.at, companionRaw);
          }
        }
        record = { ...(record as object), session: null };
      }
      // One queued change that no longer parses is set aside on its own; the rest open (#4720).
      const data = raw
        ? savedSchema.parse(
            isolateUnreadable(
              record,
              { rows: localRow, tests: localTest, runs: localRun },
              this.now(),
            ).value,
          )
        : null;
      if (
        data &&
        (data.origin !== this.connection.origin || data.userId !== this.connection.userId)
      ) {
        throw new Error('Wrong account.');
      }
      const route = await this.loadRoute(data?.session?.startMs ?? null);
      const savedPace = await this.loadPace(data?.session?.startMs ?? null);
      if (generation === this.generation) {
        this.savedPace = savedPace;
        this.publish({
          ready: true,
          session: data?.session ?? null,
          rows: data?.rows ?? [],
          tests: data?.tests ?? [],
          runs: data?.runs ?? [],
          unreadable: data?.unreadable ?? [],
          setAside: data?.setAside ?? [],
          removedHere: data?.removedHere ?? [],
          gone: data?.gone ?? [],
          held: data?.held ?? [],
          route,
          error: null,
        });
        // A recording kept by an earlier open comes back once this version reads it (#4725).
        // Its own guard: a storage that cannot list its keys must not close a store that opened.
        try {
          const kept = await this.restoreRecordings();
          if (generation === this.generation) {
            this.publish({ kept: this.annotated(kept) });
          }
        } catch {
          // Reported with a fixed message: nothing of the record, only that the step failed.
          reportError(new Error('Kept recordings could not be checked on open.'));
        }
        void this.sync();
      }
    } catch (failure) {
      if (generation === this.generation) {
        this.publish({
          error: failureNotice(
            'Could not open saved activities. Existing records have been kept.',
            failure,
          ),
        });
      }
    }
  }
  // Kept recordings that were left open too long to resume, by copy (#4745).
  private staleKept = new Map<string, NonNullable<KeptRecording['stale']>>();
  private annotated(kept: KeptRecord[]): KeptRecording[] {
    return kept.map((record) => {
      const stale = this.staleKept.get(record.id);
      return stale ? { ...record, stale } : record;
    });
  }
  // The kept copy's recording, if it reads, belongs to this account, and its route (the copy saved
  // under the same stamp) is for that recording.
  private async readKept(record: KeptRecord) {
    const raw = await this.storage.get(record.id);
    if (raw === null) {
      return null;
    }
    const parsed = savedSchema.pick({ session: true }).safeParse(JSON.parse(raw));
    const owner = JSON.parse(raw) as { origin?: unknown; userId?: unknown };
    if (
      !parsed.success ||
      !parsed.data.session ||
      owner.origin !== this.connection.origin ||
      owner.userId !== this.connection.userId
    ) {
      return null;
    }
    const session = parsed.data.session;
    const copies: [string, string | null][] = [];
    for (const companion of [routeKey, paceKey]) {
      copies.push([companion, await this.storage.get(keptKey(companion, record.at))]);
    }
    const routeCopy = copies.find(([name]) => name === routeKey)?.[1] ?? null;
    const route = routeCopy ? routeSchema.safeParse(JSON.parse(routeCopy)) : null;
    const points = route?.success && route.data.startMs === session.startMs ? route.data.points : [];
    // The pace tally's last reading, seconds since the start (`walk-pace.ts` snapshot).
    const paceCopy = copies.find(([name]) => name === paceKey)?.[1] ?? null;
    let tallyAtMs: number | null = null;
    try {
      const pace = paceCopy ? paceSchema.safeParse(JSON.parse(paceCopy)) : null;
      if (pace?.success && pace.data.startMs === session.startMs && pace.data.readings.length) {
        tallyAtMs = session.startMs! + Math.max(...pace.data.readings.map(([sec]) => sec)) * 1000;
      }
    } catch {
      // An unreadable tally is no clock; the recording is judged on what else it has.
    }
    return { session, copies, points, tallyAtMs };
  }
  // Tries each kept recording again. One that now parses, with no other recording in progress, is
  // written back with its route and pace tally, and its copy goes only after that write is confirmed.
  // One left open for over four hours (`STALE_RECORDING_MS`) is not resumed: it would show weeks of
  // elapsed time. It stays kept, and Sync health offers to save it as it was or discard it (#4745).
  private async restoreRecordings(): Promise<KeptRecord[]> {
    const companions = [routeKey, paceKey];
    this.staleKept.clear();
    return restoreKept(
      this.storage,
      key,
      async (_raw, record) => {
        if (this.current.session) {
          return false;
        }
        const read = await this.readKept(record);
        if (!read) {
          return false;
        }
        const { session, copies, points, tallyAtMs } = read;
        if (recordingIsStale(session, points, this.now(), tallyAtMs)) {
          const last = recordingLastActivityMs(session, points, tallyAtMs)!;
          this.staleKept.set(record.id, {
            title: session.title,
            date: toAestDay(new Date(session.startMs!), this.connection.timezone ?? DEFAULT_TZ),
            savable: elapsedMs(finishedAsItWas(session, last), last) >= MIN_SAVED_MS,
          });
          return false;
        }
        // Decided inside the write, where no other write can interleave: a recording that is
        // there by then stays as it is, and the copy is kept.
        let applied = false;
        await this.write((data) => {
          if (data.session) {
            return data;
          }
          applied = true;
          return { ...data, session };
        });
        if (!applied) {
          return false;
        }
        // The route and pace copies go back with the recording, or the recording does not go back
        // at all: if one cannot be written the recording is taken off again and every copy stays
        // kept, rather than a live recording whose copy Sync health lists as unreadable (#4745).
        try {
          await this.putBackCompanions(session, copies);
        } catch (failure) {
          await this.write((data) =>
            data.session?.id === session.id ? { ...data, session: null } : data,
          ).catch(() => undefined);
          throw failure;
        }
        const stored = await this.loadRoute(session.startMs ?? null);
        this.savedPace = await this.loadPace(session.startMs ?? null);
        // A fix that arrived while this ran is in memory, maybe not yet saved: it stays, after
        // the kept points.
        this.publish({ route: keptFirst(stored, this.current.route) });
        return true;
      },
      companions,
    );
  }
  // Puts a kept recording's route and pace tally back. A live copy of the same recording (a fix
  // landed and was saved since the recording came back) is not skipped and not replaced: the kept
  // points go first and the live ones follow. A live copy of another recording is left alone.
  private async putBackCompanions(session: ActivitySession, copies: [string, string | null][]) {
    for (const [companion, copy] of copies) {
      if (copy === null) {
        continue;
      }
      const live = await this.storage.get(companion);
      if (live === null) {
        await this.storage.set(companion, copy);
      } else if (companion === routeKey) {
        const kept = routeSchema.safeParse(JSON.parse(copy));
        const now = routeSchema.safeParse(JSON.parse(live));
        if (
          kept.success &&
          now.success &&
          kept.data.startMs === session.startMs &&
          now.data.startMs === session.startMs
        ) {
          await this.storage.set(
            companion,
            JSON.stringify({ ...now.data, points: keptFirst(kept.data.points, now.data.points) }),
          );
        }
      }
    }
  }
  /**
   * Sync health's "Save to that day" for a kept recording that was left open too long (#4745): it
   * is saved as it stood at its last moment of activity, with its route, and its copy goes only
   * after that save is written. A recording in progress now is left as it is.
   */
  async saveKeptRecording(id: string) {
    const record = this.current.kept.find((entry) => entry.id === id && entry.stale);
    if (!record?.stale?.savable) {
      throw new Error('That recording cannot be saved.');
    }
    const read = await this.readKept(record);
    if (!read) {
      throw new Error('That recording cannot be saved.');
    }
    const last = recordingLastActivityMs(read.session, read.points, read.tallyAtMs)!;
    const payload = sessionPayload(
      finishedAsItWas(read.session, last),
      this.connection.timezone ?? DEFAULT_TZ,
      read.points,
    );
    // The row is written once. If a first Save wrote it but the copy would not go, a second Save
    // only tries the removal again: it must not replace the row with one rebuilt without the route,
    // whose copy the first removal may already have taken.
    await this.write((data) =>
      data.rows.some((row) => row.payload.id === payload.id)
        ? data
        : { ...data, rows: [...data.rows, { payload, pending: true }] },
    );
    this.invalidate();
    void this.sync();
    // The recording is saved from here on. A copy that will not go is reported as still listed,
    // never as a failed save; Discard clears it.
    try {
      await removeKept(this.storage, key, record, [routeKey, paceKey]);
      this.staleKept.delete(record.id);
      this.publish({ kept: this.annotated(await listKept(this.storage, key)) });
      return { copyLeft: false };
    } catch {
      // Only the copy is listed now: Sync health words it so, and offers no second Save.
      this.staleKept.set(record.id, { ...record.stale, saved: true });
      this.publish({ kept: this.annotated(this.current.kept) });
      return { copyLeft: true };
    }
  }
  // A route from another recording, or another account, is never attached to this one. Leftovers
  // are what a kill between saving an activity and clearing its route leaves behind.
  private async loadRoute(startMs: number | null) {
    const raw = await this.storage.get(routeKey);
    let saved: ReturnType<typeof routeSchema.safeParse> | null = null;
    try {
      saved = raw ? routeSchema.safeParse(JSON.parse(raw)) : null;
    } catch {}
    if (
      saved?.success &&
      startMs !== null &&
      saved.data.startMs === startMs &&
      saved.data.origin === this.connection.origin &&
      saved.data.userId === this.connection.userId
    ) {
      return saved.data.points;
    }
    if (raw) {
      await this.storage.remove(routeKey);
    }
    return [];
  }
  // The same rule for the pacer's tally: only this recording's, only this account's.
  private async loadPace(startMs: number | null) {
    const raw = await this.storage.get(paceKey);
    let saved: ReturnType<typeof paceSchema.safeParse> | null = null;
    try {
      saved = raw ? paceSchema.safeParse(JSON.parse(raw)) : null;
    } catch {}
    if (
      saved?.success &&
      startMs !== null &&
      saved.data.startMs === startMs &&
      saved.data.origin === this.connection.origin &&
      saved.data.userId === this.connection.userId
    ) {
      return { startMs, tallies: saved.data.tallies, readings: saved.data.readings };
    }
    if (raw) {
      await this.storage.remove(paceKey);
    }
    return null;
  }
  // Records one fix from the location adapter. Kept only while a route-recording activity is
  // running and not paused, and only past the shared fix filter.
  /** When the last fix the filter could use arrived: kept, or only dropped for standing still. The
   *  pacer reads it to tell a walker who stopped from a signal that went (#4253). */
  lastUsableMs: number | null = null;
  appendFix(point: RoutePoint) {
    const session = this.current.session;
    if (!this.current.ready || !session || session.mode !== 'active' || !routeEligible(session)) {
      return false;
    }
    if (session.pauseStartMs !== null) {
      // Not kept, but a good fix during a pause still shows the signal is there, so Resume does not
      // start on a stale "GPS lost".
      if (fixIsUsable(point, false)) this.lastUsableMs = this.now();
      return false;
    }
    const last = this.current.route.at(-1);
    const verdict = filterFix(
      last,
      last ? this.fixFilter : initialFixFilterState,
      point,
      speedCeilingMps(session.type.id),
    );
    this.fixFilter = verdict.state;
    if (fixIsUsable(point, verdict.keep)) {
      this.lastUsableMs = this.now();
    }
    if (!verdict.keep) {
      return false;
    }
    this.publish({ route: [...this.current.route, point] });
    this.scheduleCheckpoint();
    return true;
  }
  // At most one checkpoint per ROUTE_CHECKPOINT_MS: now if the last is old enough, else on a timer.
  private scheduleCheckpoint() {
    if (this.now() - this.routeSavedMs >= ROUTE_CHECKPOINT_MS) {
      void this.checkpoint().catch(() => {});
    } else if (!this.routeTimer) {
      this.routeTimer = setTimeout(
        () => {
          this.routeTimer = null;
          void this.checkpoint().catch(() => {});
        },
        ROUTE_CHECKPOINT_MS - (this.now() - this.routeSavedMs),
      );
    }
  }
  // The guided walk's pacer has counted another second, or a free activity's cadence has a new
  // reading. A recording with no route (a treadmill) has no fixes to trigger a checkpoint, so the
  // tally asks for one here.
  pacerUpdated() {
    const session = this.current.session;
    if (
      this.current.ready &&
      session?.mode === 'active' &&
      (this.pace?.startMs === session.startMs || this.cadence?.startMs === session.startMs)
    )
      this.scheduleCheckpoint();
  }
  // Writes the route as it stands. Called on a timer while recording, and on pause, finish and the
  // app leaving the foreground, so the points survive the app being killed or the phone restarting.
  checkpoint() {
    const generation = this.generation;
    if (this.routeTimer) {
      clearTimeout(this.routeTimer);
      this.routeTimer = null;
    }
    this.routeSavedMs = this.now();
    const result = this.routeWrites.then(async () => {
      const session = this.current.session;
      if (generation !== this.generation || !session || session.startMs === null) {
        return;
      }
      await this.storage.set(
        routeKey,
        JSON.stringify(
          routeSchema.parse({
            version: 1,
            origin: this.connection.origin,
            userId: this.connection.userId,
            startMs: session.startMs,
            points: this.current.route,
          }),
        ),
      );
      // The pacer's tally rides along, and a failure to keep it never costs the route above.
      const pace = this.pace;
      const cadence = this.cadence;
      const snapshot =
        pace && pace.startMs === session.startMs && pace.hasData
          ? () => pace.snapshot()
          : cadence && cadence.startMs === session.startMs && cadence.hasData
            ? () => ({ startMs: cadence.startMs, tallies: {}, readings: cadence.snapshot() })
            : null;
      if (snapshot) {
        // Built inside the guard too: a bad number in the snapshot must not reject the checkpoint.
        await Promise.resolve()
          .then(() =>
            this.storage.set(
              paceKey,
              JSON.stringify(
                paceSchema.parse({
                  version: 1,
                  origin: this.connection.origin,
                  userId: this.connection.userId,
                  ...snapshot(),
                }),
              ),
            ),
          )
          .catch(() => {});
      }
    });
    this.routeWrites = result.catch(() => undefined);
    return result;
  }
  private clearRoute() {
    if (this.routeTimer) {
      clearTimeout(this.routeTimer);
      this.routeTimer = null;
    }
    this.routeSavedMs = -Infinity;
    if (this.current.route.length) {
      this.publish({ route: [] });
    }
    const result = this.routeWrites.then(async () => {
      await this.storage.remove(routeKey);
      await this.storage.remove(paceKey);
    });
    this.routeWrites = result.catch(() => undefined);
    return result;
  }
  private write(change: (data: Data) => Data) {
    const generation = this.generation;
    const result = this.writes.then(async () => {
      if (!this.current.ready || generation !== this.generation) {
        throw new Error('Account unavailable.');
      }
      const data = change(this.current);
      const value = savedSchema.parse({
        version: 1,
        origin: this.connection.origin,
        userId: this.connection.userId,
        ...data,
      });
      await this.storage.set(key, JSON.stringify(value));
      if (generation !== this.generation) {
        throw new Error('Account changed.');
      }
      this.publish({
        session: value.session,
        rows: value.rows,
        tests: value.tests,
        runs: value.runs,
        unreadable: value.unreadable,
        setAside: value.setAside,
        removedHere: value.removedHere,
        gone: value.gone,
        held: value.held,
        error: null,
      });
    });
    this.writes = result.catch(() => undefined);
    return result;
  }
  start(type: ActivityType, guidance?: Guidance) {
    return this.write((data) => {
      if (data.session) {
        throw new Error('Resume or discard your current activity first.');
      }
      return {
        ...data,
        session: {
          id: this.uuid(),
          type,
          title: type.label,
          mode: 'pre',
          startMs: null,
          endMs: null,
          pausedMs: 0,
          pauseStartMs: null,
          pausedRanges: [],
          notes: '',
          distance: '',
          ...(guidance ? { guidance } : {}),
        },
      };
    });
  }
  update(
    patch: Partial<
      Pick<ActivitySession, 'title' | 'notes' | 'distance' | 'guidance' | 'target'>
    >,
  ) {
    return this.transition((session) => ({ ...session, ...patch }));
  }
  private transition(change: (session: ActivitySession) => ActivitySession) {
    return this.write((data) => {
      if (!data.session) {
        throw new Error('No activity in progress.');
      }
      return { ...data, session: change(data.session) };
    });
  }
  begin() {
    return this.transition((session) =>
      session.mode !== 'pre' ? session : { ...session, mode: 'active', startMs: this.now() },
    );
  }
  async pause() {
    // A failed route write must not hold up the recording; the points are still in memory.
    await this.checkpoint().catch(() => {});
    return this.transition((session) =>
      session.mode !== 'active'
        ? session
        : {
            ...session,
            pausedMs:
              session.pausedMs +
              (session.pauseStartMs === null
                ? 0
                : Math.max(0, this.now() - session.pauseStartMs)),
            pausedRanges: closePause(session, this.now()),
            pauseStartMs: session.pauseStartMs === null ? this.now() : null,
          },
    );
  }
  async finish() {
    // A failed route write must not hold up the recording; the points are still in memory.
    await this.checkpoint().catch(() => {});
    return this.transition((session) =>
      session.mode !== 'active'
        ? session
        : {
            ...session,
            mode: 'done',
            endMs: this.now(),
            pausedMs:
              session.pausedMs +
              (session.pauseStartMs === null
                ? 0
                : Math.max(0, this.now() - session.pauseStartMs)),
            pausedRanges: closePause(session, this.now()),
            pauseStartMs: null,
          },
    );
  }
  /** The pacer for the running guided walk, created on first use and dropped with the walk. */
  paceFor(session: ActivitySession): WalkPace | null {
    if (session.guidance?.kind !== 'walk' || session.startMs === null) return null;
    if (this.pace?.startMs !== session.startMs) {
      this.pace = new WalkPace(session.startMs, session.guidance.config);
      // A walk resumed after a kill carries on with what it had counted.
      if (this.savedPace?.startMs === session.startMs) this.pace.restore(this.savedPace);
      this.savedPace = null;
    }
    return this.pace;
  }
  /** The cadence log for a running free walk, run, hike or treadmill, created on first use (#3648). */
  cadenceFor(session: ActivitySession): CadenceLog | null {
    if (!logsCadence(session) || session.startMs === null) return null;
    if (this.cadence?.startMs !== session.startMs) {
      this.cadence = new CadenceLog(session.startMs);
      // A recording resumed after a kill carries on with the readings it had.
      if (this.savedPace?.startMs === session.startMs) this.cadence.restore(this.savedPace.readings);
      this.savedPace = null;
    }
    return this.cadence;
  }
  async discard() {
    this.lastUsableMs = null;
    this.pace = null;
    this.cadence = null;
    await this.write((data) => ({ ...data, session: null }));
    await this.clearRoute();
  }
  async save(
    timezone: string,
    metrics: { avgHr?: number | null; maxHr?: number | null; steps?: number | null } = {},
  ) {
    await this.write((data) => {
      if (!data.session) {
        throw new Error('No activity to save.');
      }
      const session = data.session;
      // The strap's cadence and covered steps, as the current app saves them for every foot
      // activity (#3648); a treadmill's own distance-based steps take precedence, as there. The
      // cadence is extra: if it ever fails the save schema, the activity is still saved.
      const cadence = this.current.session ? this.cadenceFor(session) : null;
      const build = (withCadence: boolean) => {
        const base = sessionPayload(session, timezone, this.current.route, null, {
          cadence: withCadence ? cadence : null,
        });
        // `metrics.steps` is the screen's estimate from the typed distance, never a device reading.
        const steps = savableStepEstimate(metrics.steps, base.durationMin);
        return activityPayload.parse({
          ...base,
          ...(metrics.avgHr != null ? { avgHr: Math.round(metrics.avgHr) } : {}),
          ...(metrics.maxHr != null ? { maxHr: Math.round(metrics.maxHr) } : {}),
          ...(steps !== undefined ? { steps } : {}),
        });
      };
      let payload: ActivityPayload;
      try {
        payload = build(true);
      } catch {
        payload = build(false);
      }
      return {
        ...data,
        session: null,
        ...(() => {
          const kept = replaceRow(data.rows, payload.id, data.setAside, 'activity');
          return { rows: [...kept.rows, { payload, pending: true, sent: kept.sent }], setAside: kept.setAside };
        })(),
      };
    });
    this.cadence = null;
    await this.clearRoute().catch(() => {});
    this.invalidate();
    void this.sync();
  }
  async completeRun(date: string, payload: unknown) {
    const record = PrescribedRunPatchBody.parse(payload);
    // A run already waiting to upload is left as it is. One that was set aside is replaced by this
    // complete, as a saved activity or fitness test replaces its set-aside row (replaceRow), so the
    // person is not stuck until they Retry or Discard it in Sync health (#4736).
    if (this.current.runs.some((row) => row.payload.id === record.id && !deadLettered(row))) {
      return;
    }
    await this.write((data) => {
      const kept = replaceRow(data.runs, record.id, data.setAside, 'prescribed run');
      return {
        ...data,
        runs: [...kept.rows, { date, payload: record, pending: true }],
        setAside: kept.setAside,
      };
    });
    this.invalidate();
    void this.sync();
  }
  async recordCompleted(type: ActivityType, minutes: number) {
    const duration = z.number().positive().max(1440).parse(minutes);
    await this.start(type);
    await this.transition((session) => ({
      ...session,
      mode: 'done',
      startMs: this.now() - duration * 60000,
      endMs: this.now(),
    }));
  }
  /**
   * Saves the finished guided walk, once when it ends and again whenever more of its heart rate has
   * reached the server (#3641): the strap's samples upload on their own timer, so the done screen
   * hands over the window's readings as they arrive and the walk and its blocks are saved with them.
   */
  async saveWalk(timezone: string, hr: HrWindow | null = null) {
    await this.write((data) => {
      const session = data.session;
      if (!session || session.guidance?.kind !== 'walk') {
        return data;
      }
      const guidance = session.guidance;
      const readings = hrSamples(hr).length;
      // #5256: the walk was deleted elsewhere. More heart rate must not queue it again.
      if (data.gone.includes(session.id)) {
        return data;
      }
      if (guidance.saved && readings <= (guidance.hrReadings ?? 0)) {
        return data;
      }
      if (!guidance.saved && elapsedMs(session, this.now()) < 60_000) {
        throw new Error('This walk is too short to save.');
      }
      // After a kill the pacer is rebuilt from its checkpoint, so a later save keeps its cadence.
      const pace = session.startMs !== null ? this.paceFor(session) : null;
      // The pacer's numbers and the heart rate are extra: if either ever fails the save schema, the
      // walk is still saved without it.
      let payload: ActivityPayload;
      try {
        payload = sessionPayload(session, timezone, this.current.route, pace, { hr });
      } catch {
        try {
          payload = sessionPayload(session, timezone, this.current.route, null, { hr });
        } catch {
          payload = sessionPayload(session, timezone, this.current.route);
        }
      }
      const saved = {
        ...session,
        guidance: { ...guidance, saved: true, hrReadings: Math.max(readings, guidance.hrReadings ?? 0) },
      };
      // This phone is deleting the walk: nothing is queued behind that delete.
      if (data.removedHere.includes(session.id)) {
        return {
          ...data,
          session: saved,
          held: [...data.held.filter((item) => item.id !== payload.id), payload].slice(
            -MAX_REMEMBERED_IDS,
          ),
        };
      }
      return {
        ...data,
        session: saved,
        ...(() => {
          const kept = replaceRow(data.rows, payload.id, data.setAside, 'activity');
          return { rows: [...kept.rows, { payload, pending: true, sent: kept.sent }], setAside: kept.setAside };
        })(),
      };
    });
    this.invalidate();
    void this.sync();
  }
  /** `held` is the activity an edit was made to, as the screen showed it. */
  async saveRecord(payload: unknown, held?: object) {
    const record = activityPayload.parse(payload);
    const before = held && fieldsBefore(held, Object.keys(record).filter((key) => key !== 'id'));
    await this.write((data) => {
      const kept = replaceRow(data.rows, record.id, data.setAside, 'activity');
      return { ...data, rows: [...kept.rows, { payload: record, pending: true, sent: kept.sent, before }], setAside: kept.setAside };
    });
    this.invalidate();
    void this.sync();
  }
  async saveFitness(timezone: string, profile: FitnessProfile, hr: HrWindow | null = null) {
    await this.write((data) => {
      if (!data.session) {
        throw new Error('No test to save.');
      }
      // The test's heart rate and, for a distance test, its GPS route, as the current app records
      // them (#3641).
      const result = fitnessResult(data.session, timezone, profile, {
        hr,
        route: this.current.route,
      });
      const record = result.activity ? activityPayload.parse(result.activity) : null;
      const savedRow = record
        ? replaceRow(data.rows, record.id, data.setAside, 'activity')
        : { rows: data.rows, setAside: data.setAside, sent: undefined };
      const savedTest = replaceRow(data.tests, result.payload.id, savedRow.setAside, 'fitness test');
      return {
        ...data,
        session: null,
        rows: record ? [...savedRow.rows, { payload: record, pending: true, sent: savedRow.sent }] : data.rows,
        tests: [...savedTest.rows, { payload: result.payload, pending: true }],
        setAside: savedTest.setAside,
      };
    });
    await this.clearRoute().catch(() => {});
    this.invalidate();
    void this.sync();
  }
  async finishGuided() {
    // A failed route write must not hold up the recording; the points are still in memory.
    await this.checkpoint().catch(() => {});
    await this.transition((session) => {
      if (session.mode !== 'active' || !session.guidance || session.startMs === null) {
        return session;
      }
      const seconds =
        session.guidance.kind === 'walk'
          ? walkPlan(session.guidance.config).totalSec
          : testDuration(session.guidance.protocol);
      return {
        ...session,
        mode: 'done',
        endMs:
          seconds !== undefined
            ? Math.min(this.now(), session.startMs + seconds * 1000)
            : this.now(),
      };
    });
  }
  sync() {
    if (this.flushing) {
      return this.flushing;
    }
    if (
      !this.current.ready ||
      (!this.current.rows.some((row) => row.pending && !deadLettered(row)) &&
        !this.current.tests.some((row) => row.pending && !deadLettered(row)) &&
        !this.current.runs.some((row) => row.pending && !deadLettered(row)))
    ) {
      return Promise.resolve();
    }
    const generation = this.generation;
    this.publish({ syncing: true });
    this.flushing = this.flush(generation).finally(() => {
      const confirmed = this.confirmedInRun;
      this.confirmedInRun = false;
      if (generation === this.generation) {
        this.flushing = null;
        this.publish({ syncing: false });
      }
      // #4469: once when the run ends, also one that stopped half way, not once per change. After
      // the queue is released, and caught: a listener that throws must not leave the store syncing
      // for ever. Not for a cancelled run (sign-out, clear account): that account is not read again.
      if (confirmed && generation === this.generation) {
        try {
          this.invalidate();
        } catch (failure) {
          reportError(failure);
        }
      }
    });
    return this.flushing;
  }
  private async flush(generation: number) {
    // A run whose PATCH failed without counting (5xx, 429, no connection) is passed over for the
    // rest of this flush so the runs behind it still upload; the failure is reported at the end.
    const deferred = new Set<string>();
    let deferredFailure: unknown;
    try {
      await this.writes;
      while (generation === this.generation) {
        await this.writes;
        if (generation !== this.generation) {
          return;
        }
        // A dead-lettered row, or one waiting out its backoff, is passed over so the rows behind
        // it still upload.
        const ready = (row: { pending: boolean; rejected?: Rejection }) =>
          row.pending &&
          !deadLettered(row) &&
          (row.rejected?.retryAt === undefined || row.rejected.retryAt <= this.now());
        let activityRow = this.current.rows.find(ready);
        let row = activityRow ?? this.current.tests.find(ready);
        const domain = activityRow ? 'activity_logs' : 'fitness_tests';
        if (!row) {
          const run = this.current.runs.find((row) => ready(row) && !deferred.has(row.payload.id));
          if (!run) {
            if (deferredFailure !== undefined) {
              throw deferredFailure;
            }
            return;
          }
          if (!this.connection.patch) {
            throw new Error('Run completion is unavailable.');
          }
          let response: unknown;
          try {
            response = await this.connection.patch(
              `/api/running-plan/runs/${run.payload.id}`,
              run.payload,
            );
          } catch (failure) {
            // Our own JSON 4xx (not a 429) counts against this run, so one run cannot hold the ones behind
            // it. A 5xx (the server's own trouble, as with pushes), a 429 or a lost connection says
            // nothing about it: it is not counted and is retried on the next sync, as is a 4xx from a proxy.
            // A sign-in refusal is not counted either: it would fail every run alike.
            if (refusalOf(failure) !== null) {
              if (generation !== this.generation) {
                return;
              }
              await this.reject('runs', run, (failure as Error).message);
              continue;
            }
            deferred.add(run.payload.id);
            deferredFailure ??= failure;
            continue;
          }
          if (generation !== this.generation) {
            return;
          }
          const parsed = z
            .object({
              run: z.object({
                id: z.string(),
                status: z.string(),
                activityLogId: z.string().nullish(),
                completedAs: z.string().nullish(),
              }),
            })
            .safeParse(response);
          if (
            !parsed.success ||
            Object.entries(run.payload).some(
              ([key, value]) =>
                value !== undefined &&
                parsed.data.run[key as keyof typeof parsed.data.run] !== value,
            )
          ) {
            await this.reject('runs', run, 'Run readback not confirmed.');
            continue;
          }
          await this.write((data) => ({
            ...data,
            runs: data.runs.map((row) =>
              row.payload.id === run.payload.id
                ? { ...row, pending: false, rejected: undefined }
                : row,
            ),
          }));
          this.confirmedInRun = true;
          continue;
        }
        // #5060: an earlier post got no answer and the row was edited since. The server is asked for
        // what was posted, and the row takes the id it is held under. The old version is never sent
        // again: it may not have left the phone.
        if (
          activityRow?.sent &&
          JSON.stringify(activityRow.sent) !== JSON.stringify(activityRow.payload)
        ) {
          const before = activityRow.sent;
          const day = z
            .object({ activityLogs: z.array(z.object({ id: z.string() }).passthrough()).optional() })
            .parse(await this.connection.get('/api/day-log', { date: before.date }));
          if (generation !== this.generation) {
            return;
          }
          const held = confirmedActivity(before, day.activityLogs ?? []);
          const from = activityRow.payload.id;
          await this.write((data) => {
            const asked = {
              ...data,
              rows: data.rows.map((item) =>
                item.payload.id === from ? { ...item, sent: undefined } : item,
              ),
            };
            return held && String(held.id) !== from ? filedUnder(asked, from, String(held.id)) : asked;
          });
          continue;
        }
        const id = row.payload.id;
        const markSent = (sent: ActivityPayload | undefined) =>
          this.write((data) => ({
            ...data,
            rows: data.rows.map((item) => (item.payload.id === id ? { ...item, sent } : item)),
          }));
        let answer: unknown;
        try {
          answer = await this.connection.post('/api/sync/push', {
            mutations: [{ id, domain, date: row.payload.date, payload: row.payload }],
          });
        } catch (failure) {
          // Our own JSON 4xx other than 429 refused the request itself, so it counts against this row, as the
          // current app does. A 429, a 5xx, a proxy's 4xx or a lost connection says nothing about it and retries.
          const refusal = refusalOf(failure);
          if (refusal !== null) {
            if (generation !== this.generation) {
              return;
            }
            if (activityRow?.sent) {
              await markSent(undefined);
            }
            await this.reject(activityRow ? 'rows' : 'tests', row, refusal);
            continue;
          }
          // No answer: the server may hold it, so it is remembered for any edit made since.
          if (activityRow && !activityRow.sent && generation === this.generation) {
            await markSent(activityRow.payload);
          }
          throw failure;
        }
        const ack = z
          .object({
            processed: z.number(),
            errors: z.array(
              z.object({
                id: z.string().optional(),
                domain: z.string(),
                date: z.string(),
                error: z.string().optional(),
                retryable: z.boolean().optional(),
              }),
            ),
            filed: z.array(z.object({ id: z.string(), rowId: z.uuid() })).optional(),
            warnings: z.unknown().optional(),
          })
          .parse(answer);
        if (generation !== this.generation) {
          return;
        }
        const failure = resolveFailedOutboxIds(
          [{ id, domain, date: row.payload.date }],
          ack.errors,
        ).get(id);
        if (failure?.retryable) {
          // The server could not write (its database is down): says nothing about this row.
          throw new Error(failure.error);
        }
        if (failure) {
          if (activityRow?.sent) {
            await markSent(undefined);
          }
          await this.reject(activityRow ? 'rows' : 'tests', row, failure.error);
          continue;
        }
        if (ack.processed !== 1 || ack.errors.length) {
          throw new Error('Upload not confirmed.');
        }
        if (activityRow && wasSkippedForDeletedRow(id, ack)) {
          await this.dropDeleted(id);
          this.confirmedInRun = true;
          continue;
        }
        if (activityRow) {
          // #5060: taken on the answer itself, so a failed read-back cannot lose it.
          const rowId = ack.filed?.find((entry) => entry.id === id)?.rowId;
          if (activityRow.sent) {
            await markSent(undefined);
          }
          if (rowId) {
            await this.write((data) => filedUnder(data, id, rowId));
            activityRow = { ...activityRow, payload: { ...activityRow.payload, id: rowId } };
            row = activityRow;
          }
        }
        const response = await this.connection.get(
          domain === 'activity_logs' ? '/api/day-log' : '/api/fitness-tests',
          domain === 'activity_logs' ? { date: row.payload.date } : { days: '730' },
        );
        if (generation !== this.generation) {
          return;
        }
        const read = z
          .object({
            date: z.string().optional(),
            activityLogs: z.array(z.object({ id: z.string() }).passthrough()).optional(),
            fitnessTests: z.array(z.object({ id: z.string() }).passthrough()).optional(),
          })
          .parse(response);
        const confirmed = activityRow
          ? confirmedActivity(activityRow.payload, read.activityLogs ?? [])
          : read.fitnessTests?.find((log) => log.id === row.payload.id);
        // #5265: the server took this edit, and the activity was changed again before this read.
        // Sending it again would put this older edit over that change.
        if (
          !confirmed &&
          activityRow &&
          overtaken(
            activityRow.before,
            read.activityLogs?.find((log) => log.id === row.payload.id),
            sameHeldValue,
          )
        ) {
          await this.write((data) => ({
            ...data,
            rows: data.rows.filter(
              (item) =>
                item.payload.id !== row.payload.id ||
                JSON.stringify(item.payload) !== JSON.stringify(row.payload),
            ),
          }));
          this.confirmedInRun = true;
          continue;
        }
        if (
          !confirmed ||
          (!activityRow &&
            Object.entries(row.payload).some(
              ([field, value]) =>
                value !== undefined &&
                (field === 'date'
                  ? String(confirmed.date).replace(/\//g, '-') !== value
                  : !sameActivityField(confirmed[field], value)),
            ))
        ) {
          // The server took the push but its day does not show it (#3638): an edit of a row deleted
          // elsewhere stays deleted. It counts like a refusal, so the rows behind it still upload.
          await this.reject(activityRow ? 'rows' : 'tests', row, 'Readback not confirmed.');
          continue;
        }
        await this.write((data) => ({
          ...data,
          rows: data.rows.map((item) =>
            activityRow &&
            item.payload.id === row.payload.id &&
            JSON.stringify(item.payload) === JSON.stringify(row.payload)
              ? {
                  ...item,
                  payload: { ...item.payload, id: String(confirmed.id) },
                  pending: false,
                  rejected: undefined,
                }
              : // Saved again while this one was on its way: the newer copy belongs to the same activity, so
                // it takes the server's id too. Under the old one it would clash with itself (#5012).
                activityRow && item.payload.id === row.payload.id
                ? { ...item, payload: { ...item.payload, id: String(confirmed.id) } }
                : item,
          ),
          session:
            activityRow && data.session?.id === activityRow.payload.id
              ? { ...data.session, id: String(confirmed.id) }
              : data.session,
          tests: data.tests.map((item) =>
            !activityRow &&
            item.payload.id === row.payload.id &&
            JSON.stringify(item.payload) === JSON.stringify(row.payload)
              ? { ...item, pending: false, rejected: undefined }
              : item,
          ),
        }));
        this.confirmedInRun = true;
      }
    } catch (failure) {
      if (generation === this.generation) {
        this.publish({
          error: failureNotice(
            'Saved on this phone. Activities will upload when connected.',
            failure,
          ),
        });
      }
    }
  }
  // #5256: the server wrote nothing because the activity is deleted. Every queued edit of it goes,
  // set-aside ones included, with the route they carry. A queued delete is in the history queue and
  // stays there. A run completion filed under it stays too: the run was still done.
  private dropDeleted(id: string) {
    return this.write((data) => ({
      ...data,
      rows: data.rows.filter((row) => row.payload.id !== id),
      held: data.held.filter((item) => item.id !== id),
      gone: remember(data.gone, id),
      setAside: data.removedHere.includes(id)
        ? data.setAside
        : addNotice(data.setAside, ACTIVITY_DELETED_NOTICE),
    }));
  }
  /** This phone is deleting the activity, so a skipped edit of it is not news. */
  noteDeleting(id: string) {
    return this.write((data) => ({ ...data, removedHere: remember(data.removedHere, id) }));
  }
  /** That delete was never saved, or was discarded: the activity stays. */
  async forgetDeleting(id: string) {
    let queued = false;
    await this.write((data) => {
      const held = data.held.find((item) => item.id === id);
      const next = {
        ...data,
        removedHere: data.removedHere.filter((entry) => entry !== id),
        held: data.held.filter((item) => item.id !== id),
      };
      if (!held) {
        return next;
      }
      queued = true;
      const kept = replaceRow(data.rows, id, data.setAside, 'activity');
      return {
        ...next,
        rows: [...kept.rows, { payload: held, pending: true, sent: kept.sent }],
        setAside: kept.setAside,
      };
    });
    if (queued) {
      this.invalidate();
      void this.sync();
    }
  }
  // Counts one server refusal against a queued item (an unchanged copy, in case it was edited
  // meanwhile): backoff until the fifth, then it is dead-lettered and the flush passes it over.
  private async reject(
    list: 'rows' | 'tests' | 'runs',
    row: { payload: { id: string }; rejected?: Rejection },
    error: string,
  ) {
    const rejected = countRefusal(row.rejected, error, this.now());
    const unchanged = (item: { payload: { id: string } }) =>
      item.payload.id === row.payload.id &&
      JSON.stringify(item.payload) === JSON.stringify(row.payload);
    await this.write((data) => ({
      ...data,
      [list]: (data[list] as { payload: { id: string } }[]).map((item) =>
        unchanged(item) ? { ...item, rejected } : item,
      ),
    }));
  }
  // Sync health's Retry: forget the refusals on one dead-lettered row and send it again now.
  async retryRejected(list: QueueList, id: string) {
    await this.write((data) => retryRow(data, list, id));
    await this.sync();
  }
  // The person has seen the replaced-row notice.
  async acknowledgeSetAside() {
    if (this.current.setAside.length) {
      await this.write((data) => ({ ...data, setAside: [] }));
    }
  }
  // Sync health's Discard of a change that could not be read: dropped from this phone only.
  async discardUnreadable(id: string) {
    const record = this.current.kept.find((entry) => entry.id === id);
    if (record) {
      await removeKept(this.storage, key, record, [routeKey, paceKey]);
      this.staleKept.delete(record.id);
      this.publish({ kept: this.annotated(await listKept(this.storage, key)) });
      return;
    }
    await this.write((data) => ({
      ...data,
      unreadable: data.unreadable.filter((entry) => entry.id !== id),
    }));
  }
  // Sync health's Discard: drop one dead-lettered row from this phone's queue only.
  async discardRejected(list: QueueList, id: string) {
    await this.write((data) => discardRow(data, list, id));
    this.invalidate();
  }
  cancel() {
    this.generation++;
    if (this.routeTimer) {
      clearTimeout(this.routeTimer);
      this.routeTimer = null;
    }
  }
  reconcile(ids: string[]) {
    if (!this.current.rows.some((row) => !row.pending && ids.includes(row.payload.id))) {
      return Promise.resolve();
    }
    return this.write((data) => ({
      ...data,
      rows: data.rows.filter((row) => row.pending || !ids.includes(row.payload.id)),
    }));
  }
}
