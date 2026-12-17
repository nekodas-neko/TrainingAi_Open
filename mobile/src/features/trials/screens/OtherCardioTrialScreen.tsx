import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { CARDIO_NOTE, CARDIO_WEEKS, otherCardio, otherCardioSpec, totalCard, weekCard } from '../data/other-cardio';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: every recorded activity that is not a run, by its stored type, for each of the last 12 weeks (Monday to
 * Sunday) and in total. Reads the activity list Race times reads; nothing is saved or sent.
 */
export function OtherCardioTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('other-cardio', today);
  const logs = useTrialResource(otherCardioSpec, gate);
  const result = logs.data ? otherCardio(logs.data.activityLogs, today) : null;
  const shown = trialView({ gate, hasData: !!result, loading: logs.loading, empty: !!result && result.sessions === 0 });
  const total = result ? totalCard(result.total) : null;
  return (
    <PageLayout
      title="Other cardio by type"
      subtitle={`Trial · last ${CARDIO_WEEKS} weeks`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Other cardio by type" busy={logs.loading} error={result ? logs.error : null} onRetry={logs.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={logs.refreshing} onRefresh={gate === 'on' ? logs.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !result || !total ? (
            <StateCard
              error
              title="Couldn’t load your activities"
              message="Check your connection and try again."
              action="Retry"
              loading={logs.refreshing}
              onAction={logs.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No other cardio in the last 12 weeks" message="Record a walk, ride or swim, or let one sync in, and each week’s sessions show here by type." />
          ) : (
            <>
              <Card accessible accessibilityLabel={total.label}>
                <AppText variant="heading">{total.title}</AppText>
                <Stack gap="xs">
                  {total.lines.map((line) => (
                    <AppText key={line} style={{ fontVariant: ['tabular-nums'] }}>{line}</AppText>
                  ))}
                </Stack>
              </Card>
              {result.weeks.map((week, index) => {
                const card = weekCard(week, index === 0);
                return (
                  <Card key={card.key} accessible accessibilityLabel={card.label}>
                    <AppText variant="label">{card.title}</AppText>
                    {card.lines.map((line) => (
                      <AppText key={line} variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>{line}</AppText>
                    ))}
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">{CARDIO_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
