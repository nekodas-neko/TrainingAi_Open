import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { challengesSpec, scoreboardSpec, teamTwoNote, type ChallengeSummary, type TeamWeek } from '../data/friend-challenges';
import { CATCH_UP_NOTE, catchUpLine, catchUpSpoken, runningTeamWeeks, weekDates } from '../data/team-week-lines';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * Trial: on a running team week, what is left to the target and about how much a day that takes, as plain
 * arithmetic on the group total the scoreboard already returns. It reads no row of any one person, because a
 * team week has none, and so it names and compares no one. Nothing is sent or saved.
 */
export function TeamWeekCatchUpTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('team-week-catch-up', today);
  const list = useTrialResource(challengesSpec, gate);
  const weeks = list.data ? runningTeamWeeks(list.data.challenges) : [];
  const shown = trialView({ gate, hasData: !!list.data, loading: list.loading, empty: weeks.length === 0 });
  return (
    <PageLayout
      title="Team week catch-up"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Team week catch-up" busy={list.loading} error={list.data ? list.error : null} onRetry={list.refresh} />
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
              title="Couldn’t load your team weeks"
              loading={list.refreshing}
              onRetry={list.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No team week running"
              message="When you are in a team week, what is left to its target shows here. To start one, turn on the Friends’ challenges Trial, then start one from More → Friends → Manage."
            />
          ) : (
            <>
              {weeks.map((challenge) => (
                <CatchUpCard key={challenge.id} challenge={challenge} gate={gate} />
              ))}
              <AppText variant="caption" tone="muted">
                {CATCH_UP_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

function CatchUpCard({ challenge, gate }: { challenge: ChallengeSummary; gate: TrialGate }) {
  const { theme } = useTheme();
  const board = useTrialResource(scoreboardSpec(challenge.id), gate);
  const week: TeamWeek | null = board.data && 'total' in board.data ? board.data : null;
  const two = week ? teamTwoNote(week) : null;
  const title = `Team week, ${weekDates(challenge.startsOn, challenge.endsOn)}`;
  return (
    <Card accessible={!!week} accessibilityLabel={week ? `${catchUpSpoken(challenge.metric, week)}${two ? ` ${two}` : ''}` : undefined}>
      <Stack gap="sm">
        <AppText variant="eyebrow" tone="muted">
          {title}
        </AppText>
        {week ? (
          <>
            <AppText variant="heading">{catchUpLine(challenge.metric, week)}</AppText>
            {two && (
              <AppText variant="caption" tone="muted">
                {two}
              </AppText>
            )}
          </>
        ) : board.error || board.data ? (
          <InlineRetry message="Couldn’t load this team week’s total." onRetry={board.refresh} what="the team week" />
        ) : (
          <Skeleton style={{ height: theme.sizes.touchTarget }} />
        )}
      </Stack>
    </Card>
  );
}
