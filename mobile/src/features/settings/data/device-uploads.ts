import { useSyncExternalStore } from 'react';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { waitingCount } from '../../../core/sync/set-aside.ts';
import { UPLOAD_BATCH } from '../../devices/strap/HrOutbox.ts';

/**
 * What the strap and scale outboxes add to Data & Sync's "changes waiting to upload" (#3655). Each
 * weigh-in is one change. The strap saves a sample a second, so its samples count as the uploads
 * still to send (`UPLOAD_BATCH` samples each): a walk's heart rate is a change or two, not a
 * thousand, and any sample left makes the count non-zero.
 */
export function deviceUploadsWaiting(queued: { strapSamples: number; scaleReadings: number }) {
  return Math.ceil(Math.max(0, queued.strapSamples) / UPLOAD_BATCH) + Math.max(0, queued.scaleReadings);
}

type QueuedSource = { subscribe: (listener: () => void) => () => void; getSnapshot: () => { queued: number } };
const noSubscribe = () => () => {};

/** One outbox's published `queued`, zero where that device's provider is not mounted. */
export function useQueued(session: QueuedSource | null) {
  const read = () => session?.getSnapshot().queued ?? 0;
  return useSyncExternalStore(session?.subscribe ?? noSubscribe, read, read);
}

/** How many batches a device outbox has set aside; re-renders Sync health when it changes. */
export function useSetAsideCount(
  session: { subscribe: QueuedSource['subscribe']; getSnapshot: () => { setAside: number } } | null,
) {
  return useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    () => session?.getSnapshot().setAside ?? 0,
    () => 0,
  );
}

/** Weigh-ins the scale's cap dropped; zero without a scale. */
export function useCutReadings(session: { subscribe: QueuedSource['subscribe']; getSnapshot: () => { cut: number } } | null) {
  return useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    () => session?.getSnapshot().cut ?? 0,
    () => 0,
  );
}

/**
 * Samples the strap's outbox dropped, in both ways it can: the server refused them for good (#4350),
 * or the four-hour cap cut them while the phone was offline (#4565). Zero without a strap.
 */
export function useDroppedSamples(
  session: {
    subscribe: QueuedSource['subscribe'];
    getSnapshot: () => { refused: number; cut: number };
  } | null,
) {
  const refused = useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    () => session?.getSnapshot().refused ?? 0,
    () => 0,
  );
  const cut = useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    () => session?.getSnapshot().cut ?? 0,
    () => 0,
  );
  return { refused, cut };
}
/** The line under "waiting to upload" when the strap lost samples; null when it lost none. */
export function refusedSamplesNote(refused: number, cut = 0) {
  if (refused <= 0 && cut <= 0) return null;
  if (cut <= 0)
    return refused === 1
      ? "1 heart-rate sample from your strap couldn't be uploaded and was dropped."
      : `${formatCount(refused)} heart-rate samples from your strap couldn't be uploaded and were dropped.`;
  const over = `${formatCount(cut)} ${cut === 1 ? 'was' : 'were'} dropped after more than four hours without a connection`;
  if (refused <= 0)
    return `${formatCount(cut)} heart-rate ${cut === 1 ? 'sample' : 'samples'} from your strap ${
      cut === 1 ? 'was' : 'were'
    } dropped after more than four hours without a connection.`;
  const total = refused + cut;
  return `${formatCount(total)} heart-rate samples from your strap were dropped: ${formatCount(
    refused,
  )} couldn't be uploaded, and ${over}.`;
}

/** The line under "waiting to upload" when the scale's 50-reading cap dropped weigh-ins (#4719). */
export function cutReadingsNote(cut: number) {
  if (cut <= 0) return null;
  return `${formatCount(cut)} ${
    cut === 1 ? 'weigh-in from your scale was' : 'weigh-ins from your scale were'
  } dropped after too many waited to upload.`;
}

/** The count of strap samples or scale readings held in memory only, for the "Not saved" note. */
export function useUnsaved(session: { subscribe: QueuedSource['subscribe']; getSnapshot: () => { unsaved: number } } | null) {
  return useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    () => session?.getSnapshot().unsaved ?? 0,
    () => 0,
  );
}

/** Shown in Data & Sync and Sync health while a device queue cannot be read; null when nothing is held (#4719). */
export function unsavedNote(readings: number, samples: number) {
  const parts = [
    readings > 0 ? `${formatCount(readings)} ${readings === 1 ? 'weigh-in' : 'weigh-ins'}` : null,
    samples > 0 ? `${formatCount(samples)} heart-rate ${samples === 1 ? 'sample' : 'samples'}` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return `Not saved on this phone yet: ${parts.join(' and ')} (the phone could not read its saved queue).`;
}

/** Readings or samples an account change dropped from memory (#4727); null when none. */
export function lostNote(readings: number, samples: number) {
  const parts = [
    readings > 0 ? `${formatCount(readings)} ${readings === 1 ? 'weigh-in' : 'weigh-ins'}` : null,
    samples > 0 ? `${formatCount(samples)} heart-rate ${samples === 1 ? 'sample' : 'samples'}` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join(' and ')} could not be saved on this phone.` : null;
}

/** The count dropped by an account change, for the dismissible note. */
export function useLost(session: { subscribe: QueuedSource['subscribe']; getSnapshot: () => { lost: number } } | null) {
  return useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    () => session?.getSnapshot().lost ?? 0,
    () => 0,
  );
}

type Queue = readonly object[];
/** What every counted store has waiting; the one place the Data & Sync tally is defined. */
export type PendingSources = {
  health: { operations: Queue };
  home: { operations: Queue };
  nutrition: { operations: Queue; http: Queue };
  training: { operations: Queue };
  journal: { data: { workouts: readonly { pending: Queue }[] } };
  imported: { pending: number };
  /** Rows still on their way up (a dead-lettered row is not one of them). */
  activities: { pending: number };
  history: { operations: Queue };
  devices: { strapSamples: number; scaleReadings: number };
};
export function pendingBy(s: PendingSources) {
  return {
    // A set-aside Health or Home change is listed in Sync health, not counted as waiting.
    Health: waitingCount(s.health.operations),
    Home: waitingCount(s.home.operations),
    Nutrition: s.nutrition.operations.length + s.nutrition.http.length,
    Training: s.training.operations.length,
    Workouts: s.journal.data.workouts.reduce((sum, row) => sum + row.pending.length, 0),
    'Health Connect': s.imported.pending,
    Activities: s.activities.pending,
    'History edits': s.history.operations.length,
    'Strap and scale': deviceUploadsWaiting(s.devices),
  };
}
/** The number the sign-out sheet and Data & Sync show, and what Sync now's result checks. */
export function pendingChanges(s: PendingSources) {
  return Object.values(pendingBy(s)).reduce((sum, count) => sum + count, 0);
}

/**
 * What exists on this phone only and has no upload to wait for: the recorded sets of a workout not yet
 * finished (they go up at Finish), and the Trials notes (never sent). Kept apart from `pendingBy`
 * because Sync now cannot clear these, so counting them there would leave every sync "not finished".
 */
export type PhoneOnlySources = {
  journal: {
    data: {
      workouts: readonly { status: string; exercises: readonly { sets: readonly { completedAt: number | null }[] }[] }[];
    };
  };
  trialNotes: number;
};
export function phoneOnlyBy(s: PhoneOnlySources) {
  const sets = s.journal.data.workouts
    .filter((workout) => workout.status === 'active')
    .reduce(
      (sum, workout) =>
        sum + workout.exercises.reduce((n, exercise) => n + exercise.sets.filter((set) => set.completedAt !== null).length, 0),
      0,
    );
  return { 'Unfinished workout': sets, 'Trials notes': Math.max(0, s.trialNotes) };
}
/** The lines the sign-out sheet and Data & Sync add under the waiting count; empty when there are none. */
export function phoneOnlyLines(s: PhoneOnlySources): string[] {
  const by = phoneOnlyBy(s);
  const lines: string[] = [];
  if (by['Unfinished workout'] > 0)
    lines.push(`Unfinished workout: ${plural(by['Unfinished workout'], 'set', 'sets')} on this phone only until you finish it.`);
  if (by['Trials notes'] > 0)
    lines.push(`Trials notes on this phone only: ${formatCount(by['Trials notes'])}.`);
  return lines;
}
