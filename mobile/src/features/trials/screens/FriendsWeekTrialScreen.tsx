import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { feedSpec, leaderboardSpec } from '../../social/data/models';
import { nameList, weekCard, youLine } from '../data/friends-progress';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';
import { useTrialLinks } from '../components/TrialLinks';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * Trial: this week among your friends, from the leaderboard and feed as they are sent today. Nothing
 * here is kept on the phone beyond the copies those two views already keep for Community.
 */
export function FriendsWeekTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const links = useTrialLinks();
  const today = todayInTz(timezone);
  const gate = useTrialGate('friends-week', today);
  const board = useTrialResource(leaderboardSpec, gate);
  const feed = useTrialResource(feedSpec, gate);
  const entries = board.data?.entries ?? [];
  const noFriends = !!board.data && entries.every((entry) => entry.isSelf);
  const card = board.data && feed.data ? weekCard(entries, feed.data.events, today, timezone) : null;
  const shown = trialView({
    gate,
    hasData: !!board.data && !!feed.data,
    loading: board.loading || feed.loading,
    empty: noFriends,
  });
  const refresh = () => {
    board.refresh();
    feed.refresh();
  };
  return (
    <PageLayout
      title="Friends’ week"
      subtitle="Trial · this week"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Friends’ week"
            busy={board.loading || feed.loading}
            error={board.data && feed.data ? (board.error ?? feed.error) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={board.refreshing || feed.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <ReadFailedCard
              title="Couldn’t load your friends’ week"
              loading={board.refreshing || feed.refreshing}
              onRetry={refresh}
            />
          ) : shown === 'empty' || !card ? (
            <StateCard
              title="No friends yet"
              message="Add friends and their week will show here."
              action={links ? 'Open Friends' : undefined}
              onAction={links?.friends}
            />
          ) : (
            <Card>
              <AppText variant="eyebrow" tone="muted">
                This week
              </AppText>
              {card.quiet ? (
                <AppText>No friend has trained yet this week.</AppText>
              ) : (
                <AppText style={{ fontVariant: ['tabular-nums'] }}>
                  Most sessions: {nameList(card.mostSessions.names)}, {plural(card.mostSessions.sessions, 'session', 'sessions')}
                </AppText>
              )}
              {card.records.length > 0 && (
                <AppText style={{ fontVariant: ['tabular-nums'] }}>
                  Records in the recent feed:{' '}
                  {card.records.map((row) => `${row.name} ${plural(row.count, 'record', 'records')}`).join(', ')}
                </AppText>
              )}
              {card.streaks.length > 0 && (
                <AppText style={{ fontVariant: ['tabular-nums'] }}>
                  {card.streaksAreCurrent ? 'Current streaks:' : 'Longest streaks:'}{' '}
                  {card.streaks.map((row) => `${row.name} ${plural(row.days, 'day', 'days')}`).join(', ')}
                </AppText>
              )}
              <AppText tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                {youLine(card.you)}
              </AppText>
            </Card>
          )}
          {shown === 'ready' && (
            <AppText variant="caption" tone="muted">
              {card?.streaksAreCurrent ? 'Streaks are each friend’s current one.' : 'Streaks are each friend’s best so far.'} Records are from the latest activity in the feed.
            </AppText>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
