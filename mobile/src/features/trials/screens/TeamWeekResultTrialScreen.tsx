import { Share } from 'react-native';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { challengesSpec, scoreboardSpec, teamTwoNote, type ChallengeSummary, type TeamWeek } from '../data/friend-challenges';
import { RESULT_NOTE, finishedTeamWeeks, resultText, weekDates } from '../data/team-week-lines';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: after a team week ends, its group result as a short text to share: the dates, the group total against
 * the target, how many people and whether it was reached. It is the group figure only, so no one is named or
 * ranked. The text goes out only through the phone's share sheet, as Your month's does; nothing is sent from here.
 */
export function TeamWeekResultTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('team-week-result', today);
  const list = useTrialResource(challengesSpec, gate);
  const weeks = list.data ? finishedTeamWeeks(list.data.challenges) : [];
  const shown = trialView({ gate, hasData: !!list.data, loading: list.loading, empty: weeks.length === 0 });
  return (
    <PageLayout
      title="Team week result"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Team week result" busy={list.loading} error={list.data ? list.error : null} onRetry={list.refresh} />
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
            <StateCard
              error
              title="Couldn’t load your team weeks"
              message="Check your connection and try again."
              action="Retry"
              loading={list.refreshing}
              onAction={list.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No team week has ended"
              message="When a team week you were in ends, its result shows here to share. The server keeps only the last few."
            />
          ) : (
            <>
              {weeks.map((challenge) => (
                <ResultCard key={challenge.id} challenge={challenge} gate={gate} />
              ))}
              <AppText variant="caption" tone="muted">
                {RESULT_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

function ResultCard({ challenge, gate }: { challenge: ChallengeSummary; gate: TrialGate }) {
  const { theme } = useTheme();
  const board = useTrialResource(scoreboardSpec(challenge.id), gate);
  const week: TeamWeek | null = board.data && 'total' in board.data ? board.data : null;
  const two = week ? teamTwoNote(week) : null;
  const dates = weekDates(challenge.startsOn, challenge.endsOn);
  const text = week ? resultText(challenge, week) : null;
  return (
    <Card accessible={!!text} accessibilityLabel={text ? `${text}${two ? ` ${two}` : ''}` : undefined}>
      <Stack gap="sm">
        {text ? (
          <>
            <AppText variant="heading">{text}</AppText>
            {two && (
              <AppText variant="caption" tone="muted">
                {two}
              </AppText>
            )}
            <AppButton
              title="Share this result"
              variant="surface"
              accessibilityLabel={`Share the team week result for ${dates}`}
              onPress={() => void Share.share({ message: text }).catch(() => undefined)}
            />
          </>
        ) : board.error || board.data ? (
          <InlineRetry message="Couldn’t load this team week’s result." onRetry={board.refresh} what={`the ${dates} result`} />
        ) : (
          <Skeleton style={{ height: theme.sizes.touchTarget * 2 }} />
        )}
      </Stack>
    </Card>
  );
}
