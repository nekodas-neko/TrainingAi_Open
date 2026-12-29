import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Avatar, Card, PageLayout, SegmentedControl, Skeleton, Stack, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { CompareAchievementsTab } from '../components/CompareAchievementsTab';
import { CompareLiftsTab } from '../components/CompareLiftsTab';
import { TogetherDays } from '../components/FriendCompareSections';
import { FriendPicker } from '../components/FriendPicker';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { useRefreshOn } from '../components/useRefreshOn';
import { acceptedFriends } from '../data/friend-compare';
import { trialView } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry } from '../data/useTrials';

const TABS = [
  { label: 'Lifts', value: 'lifts' as const },
  { label: 'Achievements', value: 'achievements' as const },
];

/**
 * Trial: you beside one friend (#4612). The days you both trained sit at the top; each tab reads only its own
 * figures, and only while it is open. Everything of the friend's is what the app's screens already showed,
 * held in memory and gone when the screen is left, the friend removed or the Trial switched off.
 */
export function CompareFriendTrialScreen({ onBack, friendId, tab: asked = null }: { onBack: () => void; friendId: string | null; tab?: string | null }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const { gate, retry } = useTrialGateWithRetry('compare-friend', todayInTz(timezone));
  const friends = useTrialResource(friendsSpec, gate);
  const [picked, setPicked] = useState<string | null>(friendId);
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>(TABS.find((option) => option.value === asked)?.value ?? 'lifts');
  const [refreshToken, setRefreshToken] = useState(0);
  useRefreshOn(refreshToken, friends.refresh);
  const accepted = acceptedFriends(friends.data?.friendships);
  // Someone no longer (or never) an accepted friend is never shown.
  const friend = accepted.find((row) => row.id === picked) ?? null;
  const shown = trialView({ gate, hasData: !!friends.data, loading: friends.loading, empty: false });
  return (
    <PageLayout title="Compare with a friend" subtitle="Trial · friends" onBack={onBack}>
      <TabPanel refreshing={friends.refreshing} onRefresh={gate === 'on' ? () => setRefreshToken((n) => n + 1) : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title="Couldn’t load your friends" onRetry={retry} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <ReadFailedCard failure={friends.error} title="Couldn’t load your friends" loading={friends.refreshing} onRetry={friends.refresh} />
          ) : !friend ? (
            <FriendPicker friends={accepted} onPick={setPicked} />
          ) : (
            <Stack key={friend.id} gap="lg">
              <Stack direction="row" align="center" gap="md">
                <Avatar name={friend.name} uri={friend.avatar} size={theme.sizes.touchTarget} />
                <AppText variant="heading">You and {friend.name}</AppText>
              </Stack>
              <TogetherDays userId={friend.id} friendName={friend.name} refreshToken={refreshToken} />
              <SegmentedControl label="What to compare" value={tab} options={TABS} onChange={setTab} />
              <Stack key={tab} gap="lg">
                {tab === 'lifts' ? (
                  <CompareLiftsTab friendId={friend.id} friendName={friend.name} refreshToken={refreshToken} />
                ) : (
                  <CompareAchievementsTab friendId={friend.id} friendName={friend.name} refreshToken={refreshToken} />
                )}
              </Stack>
              <AppButton title="Choose another friend" variant="surface" onPress={() => setPicked(null)} />
            </Stack>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
