import { useMemo } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { challengesSpec } from '../data/friend-challenges';
import { trialView } from '../data/trial-state';
import { useChallengeWrites } from '../data/useFriendChallenges';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ChallengeCard, InviteCard, type ChallengeControls } from '../components/ChallengeCards';
import { TrialOff } from '../components/TrialOff';
import { useTrialLinks } from '../components/TrialLinks';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * Trial: seven-day challenges between friends. Invites to answer, challenges running with their
 * scoreboards, and the last few that ended with a Rematch. A challenge is started from a friend's row in
 * Friends → Manage; every figure here is the server's count of finished workouts.
 */
export function FriendChallengesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const links = useTrialLinks();
  const today = todayInTz(timezone);
  const gate = useTrialGate('friends-challenges', today);
  const list = useTrialResource(challengesSpec, gate);
  const writes = useChallengeWrites();
  const challenges = list.data?.challenges ?? [];
  const invites = challenges.filter((c) => c.myState === 'invited');
  const running = challenges.filter((c) => c.myState === 'accepted' && !c.finished);
  const finished = challenges.filter((c) => c.myState === 'accepted' && c.finished);
  const shown = trialView({ gate, hasData: !!list.data, loading: list.loading, empty: challenges.length === 0 });
  const controls: ChallengeControls = useMemo(
    () => ({
      busyKey: writes.busyKey,
      problem: writes.problem,
      onAccept: (id) => void writes.run(id, 'accept', (a) => a.accept(id)),
      onDecline: (id) => void writes.run(id, 'decline', (a) => a.decline(id)),
      onLeave: (id) => void writes.run(id, 'leave', (a) => a.leave(id)),
      onCancel: (id) => void writes.run(id, 'cancel', (a) => a.cancel(id)),
      onRematch: (metric, inviteeIds) => void writes.run('rematch', 'create', (a) => a.create(metric, inviteeIds)),
    }),
    [writes],
  );
  return (
    <PageLayout
      title="Friends’ challenges"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Friends’ challenges" busy={list.loading} error={list.data ? list.error : null} onRetry={list.refresh} />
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
            <ReadFailedCard
              title="Couldn’t load your challenges"
              loading={list.refreshing}
              onRetry={list.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No challenges yet"
              message="Start one from More → Friends → Manage: tap the crossed swords on a friend. Invites from friends show here."
              action={links ? 'Open Friends' : undefined}
              onAction={links?.friends}
            />
          ) : (
            <>
              {invites.length > 0 && (
                <Stack gap="md">
                  <AppText variant="eyebrow" tone="muted">Invites</AppText>
                  {invites.map((c) => (
                    <InviteCard key={c.id} challenge={c} controls={controls} />
                  ))}
                </Stack>
              )}
              {running.length > 0 && (
                <Stack gap="md">
                  <AppText variant="eyebrow" tone="muted">Running</AppText>
                  {running.map((c) => (
                    <ChallengeCard key={c.id} challenge={c} gate={gate} today={today} controls={controls} />
                  ))}
                </Stack>
              )}
              {finished.length > 0 && (
                <Stack gap="md">
                  <AppText variant="eyebrow" tone="muted">Finished</AppText>
                  {finished.map((c) => (
                    <ChallengeCard key={c.id} challenge={c} gate={gate} today={today} controls={controls} />
                  ))}
                </Stack>
              )}
              {writes.problem?.key === 'rematch' && (
                <AppText variant="micro" tone="danger" accessibilityRole="alert">
                  {writes.problem.text}
                </AppText>
              )}
            </>
          )}
          {(shown === 'ready' || shown === 'empty') && (
            <AppText variant="caption" tone="muted">
              Each person sees the others’ one figure for the seven days, nothing else. Leaving, declining or unfriending takes someone off the board. No score, plan or achievement is affected.
            </AppText>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
