import { useEffect, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ConfirmationCard, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { cheerAllQuestion, itemSpoken } from '../data/cheer-queue';
import { trialView } from '../data/trial-state';
import { feedSpec, friendsSpec } from '../../social/data/models';
import { reactionsSpec } from '../data/friend-reactions';
import { useCheerQueue } from '../data/useCheerQueue';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGate } from '../data/useTrials';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: the friends' records and finished workouts of the last 7 days that you have not cheered. A cheer
 * is the same one Friends → Activity sends; "Cheer all" asks first and sends them one at a time.
 */
export function CheerQueueTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('cheer-queue', today);
  const feed = useTrialResource(feedSpec, gate);
  const list = useTrialResource(reactionsSpec, gate);
  const friends = useTrialResource(friendsSpec, gate);
  const queue = useCheerQueue(gate, today, timezone, { feed, list, friends });
  const refresh = () => {
    feed.refresh();
    list.refresh();
    friends.refresh();
  };
  const [asking, setAsking] = useState(false);
  const items = queue.items ?? [];
  // The confirm card counts the list as it is now: it closes when nothing is left to send, so it never reopens on a stale count.
  useEffect(() => {
    if (items.length === 0) setAsking(false);
  }, [items.length]);
  const shown = trialView({
    gate,
    hasData: !!queue.items,
    loading: feed.loading || list.loading,
    empty: items.length === 0 && !queue.batch.summary,
  });
  const failed = !queue.items && !!(feed.error || list.error);
  const busy = queue.batch.running || queue.busyId !== null;
  return (
    <PageLayout
      title="Cheer queue"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Cheer queue"
            busy={feed.loading || list.loading}
            error={queue.items ? (feed.error ?? list.error) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={feed.refreshing || list.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || failed ? (
            <StateCard
              error
              title="Couldn’t load your friends’ activity"
              message="Check your connection and try again."
              action="Retry"
              loading={feed.refreshing || list.refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              {queue.batch.summary && (
                <AppText accessibilityRole="alert" tone={queue.batch.summary.includes(' of ') ? 'danger' : undefined}>
                  {queue.batch.summary}
                </AppText>
              )}
              {items.length === 0 ? (
                <StateCard title="Nothing to cheer" message="Records and finished workouts from your friends in the past week show here until you cheer them." />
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
                          <AppText variant="micro" tone="danger" accessibilityRole="alert">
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
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
