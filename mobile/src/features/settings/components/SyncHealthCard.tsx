import { failureLine } from '../../../core/sync/clock';
import { useEffect, useState } from 'react';
import { AppButton, AppText, Card, ConfirmationCard, Stack } from '../../../shared/ui';
import { useActivities } from '../../activities/data/ActivityProvider';
import {
  activityRetryState,
  failedHeading,
  isActivityList,
  itemDetail,
  itemTitle,
  retryNotice,
  type FailedItem,
  SAVED_COPY_DISCARD_MESSAGE,
  SAVED_COPY_DISCARD_TITLE,
  STALE_RECORDING_DISCARD_MESSAGE,
  STALE_RECORDING_DISCARD_TITLE,
} from '../../activities/data/sync-health';
import type { SetAsideQueue } from '../../../core/sync/set-aside';
import { useNutrition } from '../../nutrition/data/NutritionProvider';
import { useHistoryQueue } from '../../workouts/data/HistoryQueueProvider';
import { useWorkoutJournal } from '../../workouts/logging/WorkoutJournalProvider';
import { useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import { useHealthClock, useHealthSelector } from '../../health/data/HealthDataProvider';
import { useHomeState } from '../../home/data/HomeProvider';
import { useStrapSession } from '../../devices/strap/StrapProvider';
import { useScaleSession } from '../../devices/scale/ScaleProvider';
import { useSetAsideCount, useUnsaved, unsavedNote } from '../data/device-uploads';
import { SYNC_STEP_LIMIT_MS, withDeadline } from '../../../core/sync/deadline';
import { discardHistoryChange } from '../../activities/data/activity-delete';
const RETRY_SLOW =
  'Still retrying. The change stays saved on this phone and uploads on its own.';
// Every Preview outbox that sets a refused change aside (`core/sync/set-aside.ts`, #3638), as one
// list. Each hook re-renders this card when its queue changes.
function useSetAsideQueues(): SetAsideQueue[] {
  const activities = useActivities(),
    nutrition = useNutrition(),
    history = useHistoryQueue(),
    journal = useWorkoutJournal(),
    training = useTrainingSync(),
    health = useHealthClock().store,
    home = useHomeState().store,
    strap = useStrapSession(),
    scale = useScaleSession();
  // Re-render when the Health queue changes; the lists themselves are read from the stores below.
  useHealthSelector((state) => state.operations);
  useHealthSelector((state) => state.unreadable);
  // The card re-renders when a device outbox sets a batch aside or one leaves it.
  useSetAsideCount(strap);
  useSetAsideCount(scale);
  const queues: SetAsideQueue[] = [];
  const activityStore = activities.store;
  if (activityStore) {
    queues.push({
      failed: activities.failed,
      retry: (item) =>
        isActivityList(item.list) ? activityStore.retryRejected(item.list, item.id) : Promise.resolve(),
      discard: (item) =>
        isActivityList(item.list)
          ? activityStore.discardRejected(item.list, item.id)
          : item.unreadable
            ? activityStore.discardUnreadable(item.id)
            : Promise.resolve(),
      save: (item) => activityStore.saveKeptRecording(item.id),
      state: (item) =>
        item.unreadable ? 'failing' : activityRetryState(activityStore.getSnapshot(), item),
      failure: () => activityStore.getSnapshot().error,
    });
  }
  for (const store of [
    nutrition.store,
    history.queue,
    journal.controller,
    training.store,
    health,
    home,
  ]) {
    if (store) {
      queues.push({
        failed: store.failed(),
        retry: (item) => store.retryRejected(item.id),
        discard: (item) =>
          store === history.queue
            ? discardHistoryChange(history.queue, activityStore, item.id, item.unreadable)
            : store.discardRejected(item.id, item.unreadable),
        state: (item) => store.retryState(item.id),
        failure: () => {
          const snapshot: { error?: unknown; message?: unknown } = store.getSnapshot();
          return [snapshot.error, snapshot.message];
        },
      });
    }
  }
  for (const device of [strap, scale]) {
    if (device) {
      queues.push({
        failed: device.failed(),
        retry: (item) => device.retryRejected(item.id),
        discard: (item) => device.discardRejected(item.id),
        state: (item) => device.retryState(item.id),
        failure: () => device.lastFailure(),
      });
    }
  }
  return queues;
}
// The current app's More → Sync health card (`components/more/sync-health-card.tsx`), for every
// change Preview has set aside: activities, nutrition, workouts, history edits, programs and
// injuries. The current app discards without asking; Preview asks first, as #3130 specified.
export function SyncHealthCard() {
  const queues = useSetAsideQueues(),
    [busy, setBusy] = useState(false),
    [discarding, setDiscarding] = useState<FailedItem | null>(null),
    [notice, setNotice] = useState<string | null>(null),
    strap = useStrapSession(),
    scale = useScaleSession();
  const unsaved = unsavedNote(useUnsaved(scale), useUnsaved(strap));
  const failed = queues.flatMap((queue) => queue.failed);
  const history = useHistoryQueue();
  const activityState = useActivities();
  const training = useTrainingSync();
  const journal = useWorkoutJournal();
  const replacedNotices = [
    ...history.setAside,
    ...activityState.setAside,
    ...(training.setAside ?? []),
    ...(journal.data.notices ?? []),
  ];
  // The notice is kept until the card has been on screen, then goes.
  const seen = replacedNotices.length > 0;
  useEffect(
    () => () => {
      if (seen) {
        void history.queue?.acknowledgeSetAside().catch(() => {});
        void activityState.store?.acknowledgeSetAside().catch(() => {});
        void training.store?.acknowledgeSetAside().catch(() => {});
        void journal.controller?.acknowledgeSetAside().catch(() => {});
      }
    },
    [seen, history.queue, activityState.store, training.store, journal.controller],
  );
  // A change that could not be read has no Retry: it cannot be sent as it is (#4720).
  const retryable = failed.filter((item) => !item.unreadable);
  const queueOf = (item: FailedItem) =>
    queues.find((queue) =>
      queue.failed.some((entry) => entry.list === item.list && entry.id === item.id),
    );
  if (failed.length === 0 && !notice && !unsaved && replacedNotices.length === 0) {
    return null;
  }
  async function retry(items: FailedItem[]) {
    if (busy) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const retried = items.flatMap((item) => {
        const queue = queueOf(item);
        return queue ? [{ item, queue }] : [];
      });
      for (const { item, queue } of retried) {
        await withDeadline(Promise.resolve(queue.retry(item)), SYNC_STEP_LIMIT_MS, RETRY_SLOW);
      }
      setNotice(
        retryNotice(
          retried.map(({ item, queue }) => queue.state(item)),
          retried.map(({ queue }) => queue.failure?.()),
        ),
      );
    } catch (cause) {
      setNotice(cause instanceof Error && cause.message === RETRY_SLOW ? RETRY_SLOW : failureLine(cause, 'Retry failed'));
    } finally {
      setBusy(false);
    }
  }
  async function save(item: FailedItem) {
    const queue = queueOf(item);
    if (!queue?.save) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const saved = await queue.save(item);
      setNotice(
        saved?.copyLeft
          ? 'Recording saved. A copy is still listed here: discard it.'
          : 'Recording saved',
      );
    } catch {
      setNotice('Could not save that recording');
    } finally {
      setBusy(false);
    }
  }
  async function discard(item: FailedItem) {
    setDiscarding(null);
    const queue = queueOf(item);
    if (!queue) {
      return;
    }
    setBusy(true);
    try {
      await queue.discard(item);
      setNotice('Change discarded');
    } catch {
      setNotice('Could not discard that change');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Card tone={failed.length ? 'heart' : 'neutral'}>
        {failed.length > 0 && (
          <>
            <AppText variant="subheading">{failedHeading(failed.length)}</AppText>
            {failed.map((item) => (
              <Stack key={`${item.list}:${item.id}`}>
                <AppText variant="caption">{itemTitle(item)}</AppText>
                <AppText variant="caption" tone="muted" numberOfLines={2}>
                  {itemDetail(item)}
                </AppText>
                <Stack direction="row">
                  {item.saveable && (
                    <AppButton
                      title="Save to that day"
                      disabled={busy}
                      onPress={() => void save(item)}
                    />
                  )}
                  {!item.unreadable && (
                    <AppButton
                      title="Retry"
                      variant="secondary"
                      disabled={busy}
                      onPress={() => void retry([item])}
                    />
                  )}
                  <AppButton
                    title="Discard"
                    variant="danger"
                    disabled={busy}
                    onPress={() => setDiscarding(item)}
                  />
                </Stack>
              </Stack>
            ))}
            {retryable.length > 1 && (
              <AppButton
                title={`Retry all ${retryable.length}`}
                busy={busy}
                onPress={() => void retry(retryable)}
              />
            )}
          </>
        )}
        {unsaved && (
          <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
            {unsaved}
          </AppText>
        )}
        {replacedNotices.map((text) => (
          <AppText key={text} variant="caption" tone="muted" accessibilityLiveRegion="polite">
            {text}
          </AppText>
        ))}
        {notice && (
          <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
            {notice}
          </AppText>
        )}
      </Card>
      {discarding && (
        <ConfirmationCard
          danger
          title={
            discarding.copyOfSaved
              ? SAVED_COPY_DISCARD_TITLE
              : typeof discarding.saveable === 'boolean'
                ? STALE_RECORDING_DISCARD_TITLE
                : 'Discard this change?'
          }
          message={
            discarding.copyOfSaved
              ? SAVED_COPY_DISCARD_MESSAGE
              : typeof discarding.saveable === 'boolean'
              ? STALE_RECORDING_DISCARD_MESSAGE
              : 'It is removed from the list waiting to upload and will not be sent. Anything already on the server is left as it is.'
          }
          confirmLabel="Discard"
          cancelLabel="Keep it"
          onConfirm={() => void discard(discarding)}
          onCancel={() => setDiscarding(null)}
        />
      )}
    </>
  );
}
