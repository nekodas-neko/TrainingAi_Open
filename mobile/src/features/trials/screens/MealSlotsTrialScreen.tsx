import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { MEAL_SLOTS_BASIS, hasSlots, slotRows } from '../data/meal-slots';
import { nutrientDaysSpec } from '../data/nutrient-days';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the average calories of each of your meal slots over the days you logged that slot, with the day count.
 * It reads the same route as Other nutrients by day; a slot not logged on a day is never a 0 in the average.
 */
export function MealSlotsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('meal-slots', today);
  const read = useTrialResource(nutrientDaysSpec, gate);
  const answer = read.data;
  const shown = trialView({ gate, hasData: !!answer, loading: read.loading, empty: !!answer && !hasSlots(answer) });
  const rows = answer ? slotRows(answer.slots) : [];
  return (
    <PageLayout
      title="Calories by meal slot"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={
        gate === 'on' ? <StatusIndicator label="Calories by meal slot" busy={read.loading} error={answer ? read.error : null} onRetry={read.refresh} /> : undefined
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
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your foods"
              message="Check your connection and try again."
              action="Retry"
              loading={read.refreshing}
              onAction={read.refresh}
            />
          ) : shown === 'empty' || !answer ? (
            <StateCard title="No food logged in the last 30 days" message="Log food in your meal slots and the average for each slot shows here." />
          ) : (
            <>
              <Card>
                <AppText variant="heading">Average calories per slot</AppText>
                {rows.map((row) => (
                  <Stack key={row.key} direction="row" justify="space-between" accessible accessibilityLabel={row.spoken}>
                    <AppText variant="label" style={{ flexShrink: 1 }}>{row.name}</AppText>
                    <AppText variant="caption" style={{ fontVariant: ['tabular-nums'], textAlign: 'right' }}>
                      {row.text}
                    </AppText>
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {MEAL_SLOTS_BASIS}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
