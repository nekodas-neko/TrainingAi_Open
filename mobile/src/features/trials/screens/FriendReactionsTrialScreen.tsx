import { useEffect, useRef } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, Icon, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { receivedLine, receivedReactions, reactionWhen, reactionsSpec } from '../data/friend-reactions';
import { trialView } from '../data/trial-state';
import { useReactionsSeen } from '../data/useFriendReactions';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: who cheered your records and finished workouts. Opening it with the list in view marks what is
 * there as seen, which clears the count on Friends. The cheer itself is given from Friends → Activity.
 */
export function FriendReactionsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('friends-reactions', today);
  const list = useTrialResource(reactionsSpec, gate);
  const { seenAt, markSeen } = useReactionsSeen();
  const rows = receivedReactions(list.data?.reactions ?? []);
  // What was new when the screen opened stays marked for as long as it is open.
  const openedAt = useRef<string | null | undefined>(undefined);
  if (openedAt.current === undefined && seenAt !== undefined) openedAt.current = seenAt;
  const asOf = list.data?.asOf;
  useEffect(() => {
    if (gate === 'on' && asOf && !list.error) markSeen(asOf);
  }, [gate, asOf, list.error, markSeen]);
  const shown = trialView({ gate, hasData: !!list.data, loading: list.loading, empty: rows.length === 0 });
  // With no earlier place, everything is new.
  const isNew = (createdAt: string) => !openedAt.current || Date.parse(createdAt) > Date.parse(openedAt.current);
  return (
    <PageLayout
      title="Friends’ reactions"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Friends’ reactions" busy={list.loading} error={list.data ? list.error : null} onRetry={list.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={list.refreshing} onRefresh={gate === 'on' ? list.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your reactions"
              message="Check your connection and try again."
              action="Retry"
              loading={list.refreshing}
              onAction={list.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No reactions yet"
              message="When a friend cheers a record or finished workout of yours, it shows here."
            />
          ) : (
            <Card padded={false}>
              {rows.map((row, index) => (
                <Stack
                  key={row.id}
                  direction="row"
                  align="center"
                  accessible
                  accessibilityLabel={`${receivedLine(row)}, ${reactionWhen(row)}${isNew(row.createdAt) ? ', new' : ''}`}
                  style={{
                    padding: theme.spacing.md,
                    minHeight: theme.sizes.touchTarget,
                    borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                    borderBottomColor: theme.colors.border,
                  }}
                >
                  <Icon name="thumbsUp" tone={isNew(row.createdAt) ? 'brand' : 'muted'} />
                  <Stack style={{ flex: 1 }} gap="xs">
                    <AppText variant="caption">{receivedLine(row)}</AppText>
                    <AppText variant="micro" tone="muted">
                      {reactionWhen(row)}
                      {isNew(row.createdAt) ? ' · new' : ''}
                    </AppText>
                  </Stack>
                </Stack>
              ))}
            </Card>
          )}
          {shown === 'ready' || shown === 'empty' ? (
            <AppText variant="caption" tone="muted">
              Cheer a friend from More → Friends → Activity. Only you and the friend whose record or workout it is can see a cheer, and it goes when you stop being friends.
            </AppText>
          ) : null}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
