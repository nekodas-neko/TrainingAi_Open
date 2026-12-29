import { useEffect, useState } from 'react';
import { AppButton, AppText, Card, ConfirmationCard, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { feedSpec, friendsSpec } from '../../social/data/models';
import { cheerAllQuestion, itemSpoken } from '../data/cheer-queue';
import { reactionsSpec } from '../data/friend-reactions';
import { useCheerQueue, type CheerBatch } from '../data/useCheerQueue';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from './InlineRetry';
import { ReadFailedCard } from './ReadFailedCard';
import { useRefreshOn, useReportRefreshing } from './useRefreshOn';

/**
 * The friends' records and finished workouts of the last 7 days that you have not cheered. A cheer is the same
 * one Friends → Activity sends; "Cheer all" asks first and sends them one at a time.
 */
export function CheerTab({
  today,
  timezone,
  refreshToken,
  onWaiting,
  onRefreshing,
  sending,
}: {
  today: string;
  timezone: string | null | undefined;
  refreshToken: number;
  /** Which ones are waiting, once that is known. */
  onWaiting: (keys: readonly string[]) => void;
  onRefreshing: (refreshing: boolean) => void;
  sending: CheerBatch;
}) {
  const { theme } = useTheme();
  const feed = useTrialResource(feedSpec, 'on');
  const list = useTrialResource(reactionsSpec, 'on');
  const friends = useTrialResource(friendsSpec, 'on');
  const queue = useCheerQueue('on', today, timezone, { feed, list, friends }, sending);
  const refresh = () => {
    feed.refresh();
    list.refresh();
    friends.refresh();
  };
  useRefreshOn(refreshToken, refresh);
  useReportRefreshing(feed.refreshing || list.refreshing || friends.refreshing, onRefreshing);
  const [asking, setAsking] = useState(false);
  const items = queue.items ?? [];
  const count = queue.items?.length ?? null;
  const known = queue.items;
  useEffect(() => {
    if (known) onWaiting(known.map((item) => `${item.eventKind}:${item.eventId}`));
    // The confirm card counts the list as it is now: it closes when nothing is left to send.
    if (count === 0) setAsking(false);
  }, [known, count, onWaiting]);
  const busy = queue.batch.running || queue.busyId !== null;
  if (!queue.items) {
    return feed.error || list.error ? (
      <ReadFailedCard failure={[feed.error, list.error]} title="Couldn’t load your friends’ activity" loading={feed.refreshing || list.refreshing} onRetry={refresh} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  return (
    <>
      {feed.error || list.error ? <InlineRetry failure={[feed.error, list.error]} message="Couldn’t update. This is the last copy." onRetry={refresh} what="your friends’ activity" /> : null}
      {queue.batch.summary && (
        <AppText accessibilityRole="alert" tone={queue.batch.summary.includes(' of ') ? 'danger' : undefined}>
          {queue.batch.summary}
        </AppText>
      )}
      {items.length === 0 ? (
        queue.batch.summary ? null : (
          <StateCard title="Nothing to cheer" message="Records and finished workouts from your friends in the past week show here until you cheer them." />
        )
      ) : (
        <>
          <AppButton
            title={`Cheer all ${items.length}`}
            variant="secondary"
            icon="thumbsUp"
            busy={queue.batch.running}
            disabled={busy}
            onPress={() => setAsking(true)}
            accessibilityLabel={`Cheer all ${items.length}`}
          />
          {asking && (
            <ConfirmationCard
              title={`Cheer all ${items.length}?`}
              message={cheerAllQuestion(items.length)}
              confirmLabel="Send cheers"
              cancelLabel="Not now"
              busy={queue.batch.running}
              onConfirm={() => {
                setAsking(false);
                void queue.cheerAll();
              }}
              onCancel={() => setAsking(false)}
            />
          )}
          <Card padded={false}>
            {items.map((item, index) => (
              <Stack
                key={`${item.eventKind}:${item.eventId}`}
                style={{
                  padding: theme.spacing.md,
                  borderBottomWidth: index === items.length - 1 ? 0 : 1,
                  borderBottomColor: theme.colors.border,
                }}
                gap="xs"
              >
                <Stack direction="row" align="center">
                  <Stack style={{ flex: 1 }} gap="xs" accessible accessibilityLabel={itemSpoken(item)}>
                    <AppText variant="caption">{item.what}</AppText>
                    <AppText variant="micro" tone="muted">
                      {item.when}
                    </AppText>
                  </Stack>
                  <AppButton
                    title="Cheer"
                    variant="surface"
                    icon="thumbsUp"
                    busy={queue.busyId === item.eventId}
                    disabled={busy}
                    onPress={() => void queue.cheer(item)}
                    accessibilityLabel={`Cheer: ${itemSpoken(item)}`}
                  />
                </Stack>
                {queue.problem?.eventId === item.eventId && (
                  <AppText variant="finePrint" tone="danger" accessibilityRole="alert">
                    {queue.problem.text}
                  </AppText>
                )}
              </Stack>
            ))}
          </Card>
        </>
      )}
      <AppText variant="caption" tone="muted">
        Only you and the friend whose record or workout it is can see a cheer, and it goes when you stop being friends. A cheer can be taken back from Friends → Activity.
      </AppText>
    </>
  );
}
