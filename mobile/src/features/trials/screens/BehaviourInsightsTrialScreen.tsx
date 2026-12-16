import { useState } from 'react';
import { spokenCard, spokenRow } from '../data/spoken';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppText,
  Card,
  ChipPicker,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  NOT_INCLUDED,
  NOT_INCLUDED_WITH_DAYS,
  SAYS,
  behaviourDaysSpec,
  behaviourRows,
  metricOption,
  metricsFor,
  trialRows,
  type MetricKey,
} from '../data/behaviour-trial';
import { refreshAll } from '../data/refresh-all';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { ComparisonLines } from '../components/ComparisonLines';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: how the mornings after days with more steps, water or protein than your own usual compare
 * with the mornings after days with less, over the last 90 days. Reads the year of body rows the app
 * already reads. Shows a difference only with at least five days on each side.
 */
export function BehaviourInsightsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('behaviour-insights', today);
  const state = useTrialResource(yearRowsSpec(today), gate);
  // Check-in answers, supplements and daily scores over 90 days; an older server does not answer, and the body rows alone are shown.
  const days = useTrialResource(behaviourDaysSpec, gate);
  const hasDays = !!days.data;
  // The days read failed (not just absent on an older server): say so, with its error and a retry.
  const daysFailed = !days.data && !!days.error;
  const [metric, setMetric] = useState<MetricKey>('rhr');
  // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no days.
  const history = trialRows(state.data?.measuredOverview ?? null, days.data?.days);
  const rows = history ? behaviourRows(history, metric, today, hasDays) : null;
  const shown = trialView({ gate, hasData: !!rows, loading: state.loading, empty: false });
  return (
    <PageLayout
      title="Behaviour insights"
      subtitle="Trial · last 90 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Behaviour insights"
            busy={state.loading}
            error={state.data ? state.error : null}
            onRetry={() => {
              state.refresh();
              days.refresh();
            }}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={state.refreshing} onRefresh={
          gate === 'on'
            ? () => {
                state.refresh();
                days.refresh();
              }
            : undefined
        }>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !rows ? (
            <StateCard
              error
              title="Couldn’t load your readings"
              message='Check your connection and try again.'
              action="Retry"
              actionLabel="Retry behaviour insights"
              loading={state.refreshing || days.refreshing}
              onAction={refreshAll(state, days)}
            />
          ) : (
            <>
              <AppText tone="muted">{SAYS}</AppText>
              <ChipPicker
                label="Morning reading"
                value={metric}
                options={metricsFor(hasDays).map(metricOption)}
                onChange={(value) => value && setMetric(value)}
                horizontal
              />
              {rows.map((row) => (
                <Card
                  key={row.key}
                  accessible
                  accessibilityLabel={spokenCard(row.title, row.headline, ...(row.enough ? row.lines.map((line) => spokenRow(line.label, line.text)) : []), row.rule)}
                >
                  <AppText variant="heading">{row.title}</AppText>
                  <AppText variant="label" tone={row.enough ? undefined : 'muted'}>
                    {row.headline}
                  </AppText>
                  {row.enough && <ComparisonLines lines={row.lines} />}
                  <AppText variant="caption" tone="muted">
                    {row.rule}
                  </AppText>
                </Card>
              ))}
              {daysFailed ? (
                <StateCard
                  error
                  title="Couldn’t load check-ins and supplements"
                  message={days.error ?? 'Check your connection and try again.'}
                  action="Retry"
                  actionLabel="Retry check-ins and supplements"
                  loading={days.refreshing}
                  onAction={days.refresh}
                />
              ) : (
                <AppText variant="caption" tone="muted">
                  {hasDays ? NOT_INCLUDED_WITH_DAYS : NOT_INCLUDED}
                </AppText>
              )}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
