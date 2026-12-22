import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { friendsSpec } from '../../social/data/models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { acceptedFriends } from '../data/friend-compare';
import { FriendPicker } from '../components/FriendPicker';
import { TrialOff } from '../components/TrialOff';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { E1RM_GLOSS } from '../data/terms';

/** Trial: your best lifts beside a friend’s. The comparison itself sits on each friend's profile; this opens it. */
export function LiftCompareTrialScreen({
  onBack,
  openProfile,
}: {
  onBack: () => void;
  openProfile: (id: string) => void;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('lift-compare', todayInTz(timezone));
  const friends = useTrialResource(friendsSpec, gate);
  const shown = trialView({ gate, hasData: !!friends.data, loading: friends.loading, empty: false });
  return (
    <PageLayout
      title="Lift compare"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Lift compare"
            busy={friends.loading}
            error={friends.data ? friends.error : null}
            onRetry={friends.refresh}
          />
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
            <ReadFailedCard
              title="Couldn’t load your friends"
              loading={friends.refreshing}
              onRetry={friends.refresh}
            />
          ) : (
            <FriendPicker
              friends={acceptedFriends(friends.data?.friendships)}
              intro={`Open a friend’s profile to see the exercises you both log, with each of your best estimated one-rep maxes side by side. ${E1RM_GLOSS}`}
              openProfile={openProfile}
            />
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
