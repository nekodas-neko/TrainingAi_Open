import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { friendsSpec } from '../../social/data/models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { acceptedFriends } from '../data/friend-compare';
import { FriendPicker } from '../components/FriendPicker';
import { TrialOff } from '../components/TrialOff';

/** Trial: the achievements you and a friend are both still working on. The list sits on each friend's profile; this opens it. */
export function ChasingTrophyTrialScreen({ onBack, openProfile }: { onBack: () => void; openProfile: (id: string) => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('chasing-trophy', todayInTz(timezone));
  const friends = useTrialResource(friendsSpec, gate);
  const shown = trialView({ gate, hasData: !!friends.data, loading: friends.loading, empty: false });
  return (
    <PageLayout
      title="Chasing the same trophy"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Chasing the same trophy" busy={friends.loading} error={friends.data ? friends.error : null} onRetry={friends.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={friends.refreshing} onRefresh={gate === 'on' ? friends.refresh : undefined}>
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
              loading={friends.refreshing}
              onAction={friends.refresh}
            />
          ) : (
            <FriendPicker
              friends={acceptedFriends(friends.data?.friendships)}
              intro="Open a friend’s profile to see the achievements neither of you has unlocked yet, with your own progress."
              openProfile={openProfile}
            />
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
