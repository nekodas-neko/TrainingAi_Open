import { useMemo, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, Disclosure, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ChallengeCard, type ChallengeControls } from '../components/ChallengeCards';
import { CrewTotalsSection } from '../components/CrewTotalsSection';
import { NewChallenge } from '../components/NewChallenge';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TargetFigures } from '../components/TargetFigures';
import { TrialOff } from '../components/TrialOff';
import { challengesSpec } from '../data/friend-challenges';
import { CATCH_UP_NOTE, RESULT_NOTE } from '../data/team-week-lines';
import { trialView } from '../data/trial-state';
import { useChallengeWrites } from '../data/useFriendChallenges';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialLinks } from '../components/TrialLinks';
import { useTrialGateWithRetry } from '../data/useTrials';

/**
 * Trial: challenges between friends in one place (#4612): the running ones with what is left, a new one, the
 * finished ones with their result, and crew totals. Invites are answered on Friends, so this only points there.
 * The figures for a target and the crew totals are read when their section is opened.
 */
export function ChallengesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const links = useTrialLinks();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('challenges', today);
  const list = useTrialResource(challengesSpec, gate);
  const writes = useChallengeWrites();
  const [starting, setStarting] = useState(false);
  const [started, setStarted] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const challenges = list.data?.challenges ?? [];
  const invites = challenges.filter((c) => c.myState === 'invited' && !c.finished).length;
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
  const refresh = () => {
    list.refresh();
    setRefreshToken((n) => n + 1);
  };
  return (
    <PageLayout
      title="Challenges"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Challenges" busy={list.loading} error={list.data ? list.error : null} onRetry={list.refresh} /> : undefined}
    >
      <TabPanel refreshing={list.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : gate === 'failed' ? (
            <ReadFailedCard failure={null} title="Couldn’t load your challenges" onRetry={retry} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              {shown === 'failed' && <ReadFailedCard failure={list.error} title="Couldn’t load your challenges" loading={list.refreshing} onRetry={list.refresh} />}
              {shown === 'empty' && <StateCard title="No challenges yet" message="Start one below. Invites from friends arrive on More → Friends." />}
              {invites > 0 && (
                <Card>
                  <Stack gap="sm">
                    <AppText>{`${plural(invites, 'invite is', 'invites are')} waiting for you on Friends.`}</AppText>
                    {links && <AppButton title="Open Friends" variant="surface" onPress={links.friends} />}
                  </Stack>
                </Card>
              )}
              {running.length > 0 && (
                <Stack gap="md">
                  <AppText variant="eyebrow" tone="muted">Running</AppText>
                  {running.map((c) => (
                    <ChallengeCard key={c.id} challenge={c} gate={gate} today={today} controls={controls} />
                  ))}
                  {running.some((c) => c.mode === 'team') && (
                    <AppText variant="caption" tone="muted">{CATCH_UP_NOTE}</AppText>
                  )}
                </Stack>
              )}
              {starting ? (
                <NewChallenge writes={writes} onClose={() => setStarting(false)} onStarted={() => setStarted(true)} />
              ) : (
                <AppButton
                  title="New challenge"
                  onPress={() => {
                    setStarted(false);
                    setStarting(true);
                  }}
                />
              )}
              {started && (
                <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
                  Challenge started.
                </AppText>
              )}
              {/* These two read as soon as they are opened, so they wait for the switches: a saved list can
                  draw this page before the Trial is known to be on (#5083). */}
              {gate === 'on' && (
                <Disclosure title="Figures for a target">
                  <TargetFigures today={today} refreshToken={refreshToken} />
                </Disclosure>
              )}
              {finished.length > 0 && (
                <Stack gap="md">
                  <AppText variant="eyebrow" tone="muted">Finished</AppText>
                  {finished.map((c) => (
                    <ChallengeCard key={c.id} challenge={c} gate={gate} today={today} controls={controls} />
                  ))}
                  {finished.some((c) => c.mode === 'team') && (
                    <AppText variant="caption" tone="muted">{RESULT_NOTE}</AppText>
                  )}
                </Stack>
              )}
              {/* A rematch, or a new challenge that failed after its sheet was closed. */}
              {(writes.problem?.key === 'rematch' || (writes.problem?.key === 'create' && !starting)) && (
                <AppText variant="finePrint" tone="danger" accessibilityRole="alert">
                  {writes.problem.text}
                </AppText>
              )}
              {gate === 'on' && (
                <Disclosure title="Crew totals">
                  <CrewTotalsSection refreshToken={refreshToken} />
                </Disclosure>
              )}
              <AppText variant="caption" tone="muted">
                Each person sees the others’ one figure for the seven days, nothing else. Leaving, declining or unfriending takes someone off the board. No score, plan or achievement is affected.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
