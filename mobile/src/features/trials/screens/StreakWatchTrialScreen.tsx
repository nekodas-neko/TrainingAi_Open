import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Avatar, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TouchSurface } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { feedSpec, leaderboardSpec } from '../../social/data/models';
import { bestStreakText, currentStreakText, lastTrainedText, streakRows } from '../data/friends-progress';
import { OPENS_PROFILE_HINT } from '../data/pr-wall';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: each friend's best streak and when they last trained. The leaderboard has a best streak and no
 * current one, and the feed holds the latest finished sessions, so the screen says exactly that.
 */
const streakText = (row: { currentDays: number | null; bestDays: number }) =>
  row.currentDays === null ? bestStreakText(row.bestDays) : currentStreakText(row.currentDays);

export function StreakWatchTrialScreen({
  onBack,
  openProfile,
}: {
  onBack: () => void;
  openProfile: (id: string) => void;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('streak-watch', today);
  const board = useTrialResource(leaderboardSpec, gate);
  const feed = useTrialResource(feedSpec, gate);
  const rows = board.data && feed.data ? streakRows(board.data.entries, feed.data.events, today, timezone) : [];
  const shown = trialView({
    gate,
    hasData: !!board.data && !!feed.data,
    loading: board.loading || feed.loading,
    empty: rows.length === 0,
  });
  const refresh = () => {
    board.refresh();
    feed.refresh();
  };
  return (
    <PageLayout
      title="Streak watch"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Streak watch"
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
            <StateCard
              error
              title="Couldn’t load your friends"
              message="Check your connection and try again."
              action="Retry"
              loading={board.refreshing || feed.refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No friends yet" message="Add friends and their streaks will show here." />
          ) : (
            <>
              <Card padded={false}>
                {rows.map((row, index) => (
                  <TouchSurface
                    key={row.userId}
                    accessibilityRole="button"
                    accessibilityLabel={`${row.name}: ${streakText(row)}, ${lastTrainedText(row.daysAgo, row.neverTrained)}`}
                    accessibilityHint={OPENS_PROFILE_HINT}
                    onPress={() => openProfile(row.userId)}
                  >
                    <Stack
                      direction="row"
                      align="center"
                      style={{
                        padding: theme.spacing.md,
                        borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                        borderBottomColor: theme.colors.border,
                      }}
                    >
                      <Avatar name={row.name} uri={row.avatar} size={theme.sizes.touchTarget} />
                      <Stack style={{ flex: 1 }} gap="xs">
                        <AppText variant="label">{row.name}</AppText>
                        <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                          {streakText(row)}
                        </AppText>
                        <AppText variant="micro" tone="muted">
                          {lastTrainedText(row.daysAgo, row.neverTrained)}
                        </AppText>
                      </Stack>
                    </Stack>
                  </TouchSurface>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {rows.some((row) => row.currentDays !== null)
                  ? 'Streaks count training days up to today, with each friend’s own rest days allowed.'
                  : 'The streak is each friend’s best so far, not the current one. Last trained comes from their latest activity in the feed.'}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
