import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppText,
  BarChart,
  Card,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { movementSpec } from '../../health/data/models';
import { movementTrialView, movementWindow } from '../data/movement-trial';
import { trialMayRead, trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { TrialOff } from '../components/TrialOff';

/** Trial: hard sets by movement pattern over the last four weeks. Reads `/api/muscle-sets`, as Training does. */
export function MovementBalanceTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('movement-balance', today);
  const { from, to } = movementWindow(today);
  // Off, or not yet known to be on: the saved copy at most, no request.
  const state = useWorkoutResource(movementSpec(from, to), trialMayRead(gate));
  const view = state.data ? movementTrialView(state.data.muscles) : null;
  const shown = trialView({
    gate,
    hasData: !!view,
    loading: state.loading,
    empty: !!view && view.total === 0,
  });
  return (
    <PageLayout
      title="Movement balance"
      subtitle="Trial · last 4 weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Movement balance"
            busy={state.loading}
            error={state.data ? state.error : null}
            onRetry={state.refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={state.refreshing} onRefresh={gate === 'on' ? state.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !view ? (
            <StateCard
              error
              title="Couldn’t load your sets"
              message="Check your connection and try again."
              action="Retry"
              loading={state.refreshing}
              onAction={state.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No sets in the last 4 weeks"
              message="Log a workout and your sets by push, pull and legs will show here."
            />
          ) : (
            <>
              <Card>
                <AppText variant="heading">Sets by pattern</AppText>
                <AppText variant="caption" tone="muted">
                  Last 4 weeks · weighted sets. A set for a secondary muscle counts half.
                </AppText>
                <BarChart
                  label="Sets by movement pattern, last 4 weeks"
                  unit="sets"
                  height={theme.sizes.weekVolumeChart}
                  yAxis
                  tickCount={4}
                  bars={view.patterns.map((row) => ({
                    label: row.label,
                    value: row.sets,
                    colors: [row.key === 'other' ? theme.colors.muted : theme.training.movement],
                  }))}
                />
                {view.patterns.map((row) => (
                  <Stack key={row.key} direction="row" justify="space-between">
                    <AppText variant="label">{row.label}</AppText>
                    <AppText variant="caption" tone="muted">
                      {row.text} · {row.percent}
                    </AppText>
                  </Stack>
                ))}
              </Card>
              <Card>
                <AppText variant="heading">Upper and lower body</AppText>
                <AppText variant="caption" tone="muted">
                  Upper is push plus pull. Core and lower back are counted on their own.
                </AppText>
                {view.halves.map((row) => (
                  <Stack key={row.key} direction="row" justify="space-between">
                    <AppText variant="label">{row.label}</AppText>
                    <AppText variant="caption" tone="muted">
                      {row.text} · {row.percent}
                    </AppText>
                  </Stack>
                ))}
              </Card>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
