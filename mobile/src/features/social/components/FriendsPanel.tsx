import { failureLine } from '../../../core/sync/clock';
import { timeAgo } from '@trainingai/shared/format/time-ago';
import { Fragment, useState } from 'react';
import { View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import { TouchSurface } from '../../../shared/ui/TouchSurface';
import {
  AppButton,
  AppText,
  Avatar,
  Badge,
  Card,
  Icon,
  IconButton,
  SegmentedControl,
  StableContent,
  Stack,
  StatusIndicator,
  StateCard,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import {
  feedSpec,
  feedText,
  friendsSpec,
  leaderboardSpec,
  pendingRequests,
  rankLabel,
  rankValue,
  titleLabel,
  type Metric,
  type Period,
} from '../data/models';
import { ManageFriendsSheet } from './ManageFriendsSheet';
import { feedIconName, leaderIconName } from '../data/feed-icons';
import { myCheer } from '../../trials/data/friend-reactions';
import { useFriendReactionControls } from '../../trials/data/useFriendReactions';
import { SignInCard } from '../../account/components/SignIn';
function relative(iso: string) {
  return timeAgo(iso) ?? 'Date unavailable';
}
export function FriendsPanel({
  openProfile,
  openAccount,
  openWhoSeesWhat,
}: {
  openProfile: (id: string) => void;
  openAccount: () => void;
  openWhoSeesWhat: () => void;
}) {
  const { theme } = useTheme();
  const [view, setView] = useState('feed'),
    [manage, setManage] = useState(false),
    [period, setPeriod] = useState<Period>('weekly'),
    [metric, setMetric] = useState<Metric>('sessions');
  // The Friends' reactions trial (#4680): off, this reads nothing and the rows below are drawn as they always were.
  const reactions = useFriendReactionControls();
  const friends = useWorkoutResource(friendsSpec),
    feed = useWorkoutResource(feedSpec, view === 'feed'),
    leaderboard = useWorkoutResource(leaderboardSpec, view === 'leaderboard');
  const rows = friends.data?.friendships ?? [],
    pending = pendingRequests(rows).incoming.length;
  // Only a friends list that has been read can say whether there are any.
  const emptyFeedText = !friends.data
    ? 'Nothing to show yet.'
    : rows.some((row) => row.status === 'accepted')
      ? 'Nothing from your friends yet.'
      : 'Add friends to see their progress here.';
  const status = view === 'feed' ? feed : leaderboard;
  const entries = [...(leaderboard.data?.entries ?? [])].sort(
    (a, b) => rankValue(b, period, metric) - rankValue(a, period, metric),
  );
  const mine = entries.find((row) => row.isSelf),
    myValue = mine ? rankValue(mine, period, metric) : 0;
  return (
    <>
      <Stack direction="row" align="center">
        <Stack style={{ flex: 1 }}>
          <SegmentedControl
            appearance="tabs"
            label="Friends views"
            value={view}
            onChange={setView}
            options={[
              { value: 'feed', label: 'Activity' },
              { value: 'leaderboard', label: 'Leaderboard' },
            ]}
          />
        </Stack>
        <AppButton
          title={`Manage${pending ? ` (${pending})` : ''}`}
          icon="users"
          variant="surface"
          onPress={() => setManage(true)}
        />
      </Stack>
      <Stack direction="row" justify="space-between" align="center">
        <AppText variant="eyebrow" tone="muted">
          {view === 'feed' ? 'Friend activity' : 'Leaderboard'}
        </AppText>
        <StatusIndicator
          label="Community"
          busy={status.refreshing || friends.refreshing}
          error={status.error ?? friends.error}
          onRetry={() => {
            friends.refresh();
            status.refresh();
          }}
        />
      </Stack>
      {!friends.connected ? (
        <SignInCard
          otherwise={
            <StateCard
              title="Connect your account"
              message="Sign in to add friends and share your progress."
              action="Sign in"
              onAction={openAccount}
            />
          }
        />
      ) : (
        <>
          {view === 'leaderboard' && (
            <>
              <SegmentedControl
                appearance="tabs"
                size="xs"
                label="Leaderboard period"
                value={period}
                onChange={(value) => setPeriod(value as Period)}
                options={[
                  { value: 'weekly', label: 'This week' },
                  { value: 'alltime', label: 'All time' },
                ]}
              />
              <SegmentedControl
                appearance="tabs"
                size="xs"
                label="Leaderboard metric"
                value={metric}
                onChange={(value) => setMetric(value as Metric)}
                options={[
                  { value: 'sessions', label: 'Sessions' },
                  { value: 'volume', label: 'Volume' },
                  { value: 'streak', label: 'Streak' },
                ]}
              />
            </>
          )}
          <StableContent minHeight={220} loading={status.loading && !status.data}>
            {status.error && !status.data ? (
              <StateCard
                title={
                  view === 'feed'
                    ? 'Could not load friend activity'
                    : 'Could not load the leaderboard'
                }
                message={failureLine(status.error, 'Check your connection and retry.')}
                action="Retry"
                onAction={status.refresh}
              />
            ) : view === 'feed' ? (
              feed.data?.events.length ? (
                feed.data.events.map((event, index) => {
                  const user = feed.data!.users[event.userId];
                  const displayName = user?.displayName ?? event.displayName;
                  const equippedTitle = user?.equippedTitle ?? event.equippedTitle;
                  // A cheer goes only on a row the server named (a record or a finished workout), and only with the trial on.
                  const target =
                    reactions.on && event.eventKind && event.eventId
                      ? { kind: event.eventKind, id: event.eventId }
                      : null;
                  const mine = target ? myCheer(reactions.reactions, target.kind, target.id) : null;
                  const row = (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${displayName}: ${feedText(event)}`}
                      onPress={() => openProfile(event.userId)}
                      style={
                        target
                          ? { flex: 1, paddingVertical: theme.spacing.md }
                          : {
                              borderBottomWidth: 1,
                              borderBottomColor: theme.colors.border,
                              paddingVertical: theme.spacing.md,
                            }
                      }
                    >
                      <Stack direction="row" align="flex-start">
                        <Avatar
                          name={displayName}
                          uri={user?.avatar ?? event.avatar}
                          size={theme.sizes.touchTarget}
                        />
                        <Stack style={{ flex: 1 }} gap="xs">
                          <Stack direction="row" align="center" wrap>
                            <AppText variant="label">{displayName}</AppText>
                            {equippedTitle && (
                              <Badge label={titleLabel(equippedTitle)!} />
                            )}
                          </Stack>
                          <Stack direction="row" align="center">
                            <Icon
                              name={feedIconName(event.type)}
                              color={event.type === 'pr' ? theme.friends.purple : theme.friends.gold}
                            />
                            <AppText variant="caption" style={{ flex: 1 }}>
                              {feedText(event)}
                            </AppText>
                          </Stack>
                          <AppText variant="micro" tone="muted">
                            {relative(event.occurredAt)}
                          </AppText>
                        </Stack>
                      </Stack>
                    </Pressable>
                  );
                  const key = `${event.userId}:${event.occurredAt}:${index}`;
                  if (!target) return <Fragment key={key}>{row}</Fragment>;
                  return (
                    <View
                      key={key}
                      style={{ borderBottomWidth: 1, borderBottomColor: theme.colors.border }}
                    >
                      <Stack direction="row" align="flex-start">
                        {row}
                        <View style={{ paddingTop: theme.spacing.xs }}>
                          <IconButton
                            icon="thumbsUp"
                            label={mine ? `Take back your cheer for ${displayName}` : `Cheer ${displayName}`}
                            tone={mine ? 'brand' : 'muted'}
                            selected={!!mine}
                            busy={reactions.busyId === target.id}
                            onPress={() => void reactions.toggle(target.kind, target.id)}
                          />
                        </View>
                      </Stack>
                      {reactions.problem?.eventId === target.id && (
                        <AppText variant="finePrint" tone="danger" accessibilityRole="alert">
                          {reactions.problem.text}
                        </AppText>
                      )}
                    </View>
                  );
                })
              ) : (
                <StateCard
                  title="No friend activity yet"
                  message={emptyFeedText}
                />
              )
            ) : entries.length ? (
              entries.map((entry, index) => {
                const value = rankValue(entry, period, metric),
                  chasing =
                    !entry.isSelf &&
                    value > 0 &&
                    myValue > 0 &&
                    Math.abs(value - myValue) / Math.max(value, myValue) < 0.1;
                return (
                  <TouchSurface
                    key={entry.userId}
                    accessibilityRole="button"
                    accessibilityLabel={`Rank ${index + 1}, ${entry.displayName}${entry.isSelf ? ', you' : ''}, ${metric === 'streak' && period === 'weekly' ? 'current streak ' : ''}${rankLabel(value, period, metric)}`}
                    onPress={() => openProfile(entry.userId)}
                  >
                    <Card tone={entry.isSelf ? 'brand' : 'neutral'}>
                      <Stack direction="row" align="center">
                        <AppText variant="label">{index + 1}</AppText>
                        <Avatar
                          name={entry.displayName}
                          uri={entry.avatar}
                          size={theme.sizes.touchTarget}
                        />
                        <Stack style={{ flex: 1 }} gap="xxs">
                          <AppText variant="label">
                            {entry.displayName}
                            {entry.isSelf ? ' (you)' : ''}
                          </AppText>
                          {entry.equippedTitle && (
                            <AppText variant="micro" tone="brand">
                              {titleLabel(entry.equippedTitle)}
                            </AppText>
                          )}
                          {chasing && (
                            <AppText variant="micro" tone="muted">
                              Closing in on you
                            </AppText>
                          )}
                        </Stack>
                        <AppText variant="caption">{rankLabel(value, period, metric)}</AppText>
                        {index === 0 && <Icon name={leaderIconName} color={theme.friends.gold} />}
                      </Stack>
                    </Card>
                  </TouchSurface>
                );
              })
            ) : (
              <StateCard
                title="No data yet"
                message="Your friends’ training will appear here."
              />
            )}
          </StableContent>
          <AppButton title="Who sees what" variant="surface" onPress={openWhoSeesWhat} />
        </>
      )}
      <ManageFriendsSheet
        visible={manage}
        onClose={() => setManage(false)}
        rows={rows}
        openProfile={openProfile}
      />
    </>
  );
}
