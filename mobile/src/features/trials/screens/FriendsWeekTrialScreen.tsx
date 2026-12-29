import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Avatar, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TouchSurface } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { feedSpec, leaderboardSpec } from '../../social/data/models';
import { MilestonesSection } from '../components/MilestonesSection';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { SinceSection } from '../components/SinceSection';
import { TrialOff } from '../components/TrialOff';
import { useTrialLinks } from '../components/TrialLinks';
import { bestStreakText, currentStreakText, lastTrainedText, weekCard, weekRows, youLine, type WeekRow } from '../data/friends-progress';
import { OPENS_PROFILE_HINT } from '../data/pr-wall';
import { spokenCard } from '../data/spoken';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry } from '../data/useTrials';

const streakText = (row: WeekRow) => (row.currentDays === null ? bestStreakText(row.bestDays) : currentStreakText(row.currentDays));

/**
 * Trial: your friends this week (#4612). What is new since you last looked, then everyone with their sessions,
 * streak and when they last trained, then who is close to a round number. The leaderboard and the feed are read
 * once and every part uses them; a part whose read failed says so and leaves the others shown.
 */
export function FriendsWeekTrialScreen({ onBack, openProfile }: { onBack: () => void; openProfile: (id: string) => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const links = useTrialLinks();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('friends-weekly', today);
  const board = useTrialResource(leaderboardSpec, gate);
  const feed = useTrialResource(feedSpec, gate);
  const [refreshToken, setRefreshToken] = useState(0);
  const refresh = () => {
    board.refresh();
    feed.refresh();
    setRefreshToken((n) => n + 1);
  };
  const entries = board.data?.entries;
  const noFriends = !!entries && entries.every((entry) => entry.isSelf);
  const have = !!entries && !!feed.data;
  const rows = entries && feed.data ? weekRows(entries, feed.data.events, today, timezone) : [];
  const card = entries && feed.data ? weekCard(entries, feed.data.events, today, timezone) : null;
  const failed = (!board.data && board.error !== null) || (!feed.data && feed.error !== null);
  const loading = (
    <Card>
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    </Card>
  );
  const person = (row: WeekRow, index: number) => {
    const sessions = plural(row.sessions, 'session', 'sessions');
    const records = row.records > 0 ? `${plural(row.records, 'record', 'records')} in the recent feed` : '';
    const trained = lastTrainedText(row.daysAgo, row.neverTrained);
    const spoken = spokenCard(`${row.place}, ${row.name}`, `${sessions} this week`, streakText(row), trained, records);
    const content = (
      <Stack
        direction="row"
        align="center"
        gap="md"
        accessible={row.isSelf}
        accessibilityLabel={row.isSelf ? spoken : undefined}
        style={{ padding: theme.spacing.md, borderBottomWidth: index === rows.length - 1 ? 0 : 1, borderBottomColor: theme.colors.border }}
      >
        <AppText variant="label">{row.place}</AppText>
        <Avatar name={row.name} uri={row.avatar} size={theme.sizes.touchTarget} />
        <Stack style={{ flex: 1 }} gap="xs">
          <AppText variant="label">{row.name}</AppText>
          <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
            {streakText(row)} · {sessions}
          </AppText>
          <AppText variant="micro" tone="muted">
            {records ? `${trained} · ${records}` : trained}
          </AppText>
        </Stack>
      </Stack>
    );
    return row.isSelf ? (
      <Stack key={row.userId}>{content}</Stack>
    ) : (
      <TouchSurface key={row.userId} accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint={OPENS_PROFILE_HINT} onPress={() => openProfile(row.userId)}>
        {content}
      </TouchSurface>
    );
  };
  return (
    <PageLayout
      title="Friends’ week"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Friends’ week" busy={board.loading || feed.loading} error={have ? (board.error ?? feed.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={board.refreshing || feed.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title="Couldn’t load your friends’ week" onRetry={retry} />
          ) : gate !== 'on' ? (
            loading
          ) : (
            <>
              <SinceSection switchGate={gate} today={today} timezone={timezone} feed={feed} refreshToken={refreshToken} />
              {noFriends ? (
                <StateCard
                  title="No friends yet"
                  message="Add friends and their week will show here."
                  action={links ? 'Open Friends' : undefined}
                  onAction={links?.friends}
                />
              ) : failed ? (
                <ReadFailedCard failure={[board.error, feed.error]} title="Couldn’t load your friends’ week" loading={board.refreshing || feed.refreshing} onRetry={refresh} />
              ) : !have || !card ? (
                loading
              ) : (
                <>
                  <AppText variant="eyebrow" tone="muted">
                    This week
                  </AppText>
                  {card.quiet ? <AppText>No friend has trained yet this week.</AppText> : null}
                  <Card padded={false}>{rows.map(person)}</Card>
                  <AppText tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                    {youLine(card.you)}
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    {card.streaksAreCurrent
                      ? 'Streaks count training days up to today, with each friend’s own rest days allowed.'
                      : 'The streak is each friend’s best so far, not the current one. Last trained comes from their latest activity in the feed.'}{' '}
                    Records are from the latest activity in the feed.
                  </AppText>
                </>
              )}
              {entries ? <MilestonesSection entries={entries} today={today} stale={board.error !== null} hidden={noFriends} /> : null}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
