import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { NUTRIENT_DAYS_BASIS, dayRows, emptyDays, emptyDaysLine, hasNutrientDays, nutrientDaysSpec } from '../data/nutrient-days';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: per day, the fibre, sugar, sodium and saturated fat in what you logged, with how many foods had a value.
 * One read-only route; the figures advise nothing and no day is marked.
 */
export function NutrientDaysTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('nutrient-days', today);
  const days = useTrialResource(nutrientDaysSpec, gate);
  const answer = days.data;
  const shown = trialView({ gate, hasData: !!answer, loading: days.loading, empty: !!answer && !hasNutrientDays(answer) });
  const rows = answer ? dayRows(answer) : [];
  const gap = answer ? emptyDaysLine(emptyDays(answer)) : null;
  return (
    <PageLayout
      title="Other nutrients by day"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={
        gate === 'on' ? <StatusIndicator label="Other nutrients by day" busy={days.loading} error={answer ? days.error : null} onRetry={days.refresh} /> : undefined
      }
    >
      <TabPanel refreshing={days.refreshing} onRefresh={gate === 'on' ? days.refresh : undefined}>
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
              title="Couldn’t load your foods"
              message="Check your connection and try again."
              action="Retry"
              loading={days.refreshing}
              onAction={days.refresh}
            />
          ) : shown === 'empty' || !answer ? (
            <StateCard title="No food logged in the last 30 days" message="Log food and each day’s fibre, sugar, sodium and saturated fat show here." />
          ) : (
            <>
              {rows.map((row) => (
                <Card key={row.key}>
                  <Stack gap="xs" accessible accessibilityLabel={row.spoken}>
                    <AppText variant="heading">{row.title}</AppText>
                    {row.lines.map((line) => (
                      <AppText key={line} variant="caption" tone="muted">
                        {line}
                      </AppText>
                    ))}
                  </Stack>
                </Card>
              ))}
              {gap ? (
                <AppText variant="caption" tone="muted">
                  {gap}
                </AppText>
              ) : null}
              <AppText variant="caption" tone="muted">
                {NUTRIENT_DAYS_BASIS}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
