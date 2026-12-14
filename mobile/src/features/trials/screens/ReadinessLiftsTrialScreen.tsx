import { todayInTz } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { bandLines, leftOutText, liftingSessionsSpec, readinessLifts } from '../data/readiness-lifts';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the lifting days of the last 180, grouped by that morning's readiness band, with each band's days, strength
 * against the person's own usual and set heart rate. A band under 5 days says so and shows no number.
 */
export function ReadinessLiftsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('readiness-lifts', today);
  const read = useTrialResource(liftingSessionsSpec, gate);
  const result = read.data ? readinessLifts(read.data.sessions, today) : null;
  const shown = trialView({ gate, hasData: !!result, loading: read.loading, empty: false });
  const leftOut = result ? leftOutText(result) : null;
  return (
    <PageLayout
      title="Readiness and lifts"
      subtitle="Trial · last 180 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Readiness and lifts" busy={read.loading} error={result ? read.error : null} onRetry={read.refresh} />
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
              <Card accessible accessibilityLabel={`${result.sentence} ${plural(result.liftingDays, 'lifting day', 'lifting days')} in the last 180 days.`}>
                <AppText variant="heading">{result.sentence}</AppText>
                <AppText variant="caption" tone="muted">{`${plural(result.liftingDays, 'lifting day', 'lifting days')} in the last 180 days`}</AppText>
              </Card>
              {result.groups.map((g) => {
                const b = bandLines(g);
                return <GroupCard key={g.group} title={b.title} count={plural(g.days, 'day', 'days')} lines={b.lines} label={b.label} />;
              })}
              {leftOut ? <AppText tone="muted">{leftOut}</AppText> : null}
              <AppText variant="caption" tone="muted">
                {`Each lifting day is placed in the readiness band of that morning’s score: High is 70 and over, Moderate 50 to 69, Low under 50. Lifts are the average of your session’s estimated one-rep maxes against your own usual for each exercise. A group needs at least 5 days before a figure is shown. This shows what happened, not what causes it. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
