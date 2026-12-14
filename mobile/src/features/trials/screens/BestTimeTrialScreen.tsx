import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { CAUSE_LINE, TIME_LABEL, bestTime, groupLines } from '../data/best-time';
import { liftingSessionsSpec } from '../data/readiness-lifts';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the completed sessions of the last 180 days grouped by time of day, then by weekday, with each group's
 * sessions, strength against the person's own usual and set heart rate. Association only, said on the screen.
 */
export function BestTimeTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('best-time', today);
  const read = useTrialResource(liftingSessionsSpec, gate);
  const result = read.data ? bestTime(read.data.sessions, today, timezone) : null;
  const shown = trialView({ gate, hasData: !!result, loading: read.loading, empty: false });
  return (
    <PageLayout
      title="Best time to train"
      subtitle="Trial · last 180 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Best time to train" busy={read.loading} error={result ? read.error : null} onRetry={read.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={read.refreshing} onRefresh={gate === 'on' ? read.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !result ? (
            <StateCard
              error
              title="Couldn’t load your sessions"
              message="Check your connection and try again."
              action="Retry"
              loading={read.refreshing}
              onAction={read.refresh}
            />
          ) : (
            <>
              <Card accessible accessibilityLabel={`${CAUSE_LINE} ${plural(result.sessions, 'completed session', 'completed sessions')} in the last 180 days.`}>
                <AppText variant="heading">{CAUSE_LINE}</AppText>
                <AppText variant="caption" tone="muted">{`${plural(result.sessions, 'completed session', 'completed sessions')} in the last 180 days`}</AppText>
              </Card>
              <AppText variant="heading" accessibilityRole="header">Time of day</AppText>
              {result.byTime.map((g) => {
                const b = groupLines(TIME_LABEL[g.group], g);
                return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'session', 'sessions')} lines={b.lines} label={b.label} />;
              })}
              <AppText variant="heading" accessibilityRole="header">Weekday</AppText>
              {result.byWeekday.map((g) => {
                const b = groupLines(g.group, g);
                return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'session', 'sessions')} lines={b.lines} label={b.label} />;
              })}
              <AppText variant="caption" tone="muted">
                {`Time of day is when the session started, in your time zone: morning before 11:00, midday 11:00 to 16:00, evening from 16:00. Weekdays run Monday to Sunday. Lifts are the average of your session’s estimated one-rep maxes against your own usual for each exercise. A group needs at least 5 sessions before a figure is shown. ${CAUSE_LINE} Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
