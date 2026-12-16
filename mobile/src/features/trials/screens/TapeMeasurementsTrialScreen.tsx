import { todayInTz } from '@trainingai/shared/date-utils';
import { spokenCard } from '../data/spoken';
import {
  AppText,
  Card,
  LineChart,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { tapeSpec, tapeView } from '../data/tape-trial';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/** Trial: one chart per tape measurement saved on the account. Read only; there is nothing to enter here. */
export function TapeMeasurementsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('tape-measurements', today);
  const state = useTrialResource(tapeSpec(today), gate);
  // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no readings.
  const history = state.data?.measuredOverview ?? null;
  const charts = history ? tapeView(history) : null;
  const shown = trialView({
    gate,
    hasData: !!charts,
    loading: state.loading,
    empty: !!charts && charts.length === 0,
  });
  return (
    <PageLayout
      title="Tape measurements"
      subtitle="Trial · last 366 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Tape measurements"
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
          ) : shown === 'failed' || !charts ? (
            <StateCard
              error
              title="Couldn’t load your measurements"
              message="Check your connection and try again."
              action="Retry"
              loading={state.refreshing}
              onAction={state.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No tape measurements yet"
              message="Waist, chest, arm, thigh, hip and neck measurements saved on your account will chart here."
            />
          ) : (
            charts.map((chart) => {
              const count = `${chart.readings === 1 ? `1 reading · ${chart.latestDate}` : `${chart.readings} readings · latest ${chart.latestDate}`}${chart.change ? ` · ${chart.change}` : ''}`;
              return (
              <Card key={chart.key}>
                <Stack gap="md" accessible accessibilityLabel={spokenCard(`${chart.label}: ${chart.latest}`, count)}>
                  <Stack direction="row" justify="space-between" align="center">
                    <AppText variant="heading">{chart.label}</AppText>
                    <AppText variant="label">{chart.latest}</AppText>
                  </Stack>
                  <AppText variant="caption" tone="muted">
                    {count}
                  </AppText>
                </Stack>
                {chart.points && (
                  <LineChart
                    label={`${chart.label} over time`}
                    unit="cm"
                    points={chart.points}
                    axisLabels={chart.axisLabels}
                    height={theme.sizes.weekVolumeChart}
                    readable
                    gridlines
                    yAxis
                    dots="all"
                  />
                )}
              </Card>
              );
            })
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
