import { useEffect } from 'react';
import { AppText, Card, Icon, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { receivedLine, receivedReactions, reactionWhen, reactionsSpec } from '../data/friend-reactions';
import { useReactionsSeen } from '../data/useFriendReactions';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from './InlineRetry';
import { ReadFailedCard } from './ReadFailedCard';
import { useRefreshOn, useReportRefreshing } from './useRefreshOn';

/**
 * Who cheered your records and finished workouts. Opening this tab with the list in view marks what is there as
 * seen, which clears the count on Friends. `openedAt` is where "new" counts from, fixed for the visit by the screen.
 */
export function YourCheersTab({
  openedAt,
  refreshToken,
  onRefreshing,
}: {
  openedAt: { current: string | null | undefined };
  refreshToken: number;
  onRefreshing: (refreshing: boolean) => void;
}) {
  const { theme } = useTheme();
  const list = useTrialResource(reactionsSpec, 'on');
  useRefreshOn(refreshToken, list.refresh);
  useReportRefreshing(list.refreshing, onRefreshing);
  const { seenAt, markSeen } = useReactionsSeen();
  // What was new when the screen first showed this stays marked for as long as it is open.
  if (openedAt.current === undefined && seenAt !== undefined) openedAt.current = seenAt;
  const asOf = list.data?.asOf;
  const failed = list.error;
  useEffect(() => {
    if (asOf && !failed && openedAt.current !== undefined) markSeen(asOf);
  }, [asOf, failed, markSeen, openedAt, seenAt]);
  if (!list.data) {
    return list.error ? (
      <ReadFailedCard failure={list.error} title="Couldn’t load your reactions" loading={list.refreshing} onRetry={list.refresh} />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const rows = receivedReactions(list.data.reactions);
  // With no earlier place, everything is new.
  const isNew = (createdAt: string) => !openedAt.current || Date.parse(createdAt) > Date.parse(openedAt.current);
  return (
    <>
      {list.error ? <InlineRetry failure={list.error} message="Couldn’t update. This is the last copy." onRetry={list.refresh} what="your reactions" /> : null}
      {rows.length === 0 ? (
        <StateCard title="No reactions yet" message="When a friend cheers a record or finished workout of yours, it shows here." />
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
      <AppText variant="caption" tone="muted">
        Cheer a friend from More → Friends → Activity. Only you and the friend whose record or workout it is can see a cheer, and it goes when you stop being friends.
      </AppText>
    </>
  );
}
