import { useState } from 'react';
import { spokenCard, spokenRow } from '../data/spoken';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { todayInTz } from '@trainingai/shared/date-utils';
import { EXPERIMENT_DAYS } from '@trainingai/shared/health/behaviour-insights';
import {
  AppButton,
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
  SAYS,
  behaviourDaysSpec,
  behavioursFor,
  metricOption,
  metricsFor,
  trialRows,
  type BehaviourKey,
  type MetricKey,
} from '../data/behaviour-trial';
import { experimentView, type ExperimentAction } from '../data/experiment';
import { trialView } from '../data/trial-state';
import { useExperiment } from '../data/useExperiment';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { ComparisonLines } from '../components/ComparisonLines';
import { ExperimentConfirm } from '../components/ExperimentConfirm';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: one 14-day experiment at a time. The start date is kept on this phone, per account; nothing is
 * sent to the server. After 14 days it shows the 14 days before beside the 14 days during, by the same
 * rule as Behaviour insights.
 */
export function SelfExperimentTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('self-experiments', today);
  const { experiment, readFailed, retry, startAgain, saveFailed, start, end } = useExperiment();
  const state = useTrialResource(yearRowsSpec(today), gate);
  // The days read adds check-in answers, supplements and daily scores; without it only the body rows' choices are offered.
  const days = useTrialResource(behaviourDaysSpec, gate);
  const hasDays = !!days.data;
  const [behaviour, setBehaviour] = useState<BehaviourKey>('steps');
  const [metric, setMetric] = useState<MetricKey>('rhr');
  const [asking, setAsking] = useState<ExperimentAction | null>(null);
  // `measuredOverview: null` is the server saying its history read failed: no rows, not an empty history.
  const history = trialRows(state.data?.measuredOverview ?? null, days.data?.days);
  const view = experiment ? experimentView(experiment, history, today, hasDays) : null;
  const finishedNeedsRows = view?.state === 'finished' && view.needsRows;
  const shown = trialView({
    gate,
    hasData: experiment !== undefined && !finishedNeedsRows,
    loading: experiment === undefined || (!!finishedNeedsRows && (state.loading || days.loading)),
    empty: false,
  });
  return (
    <PageLayout
      title="Self-experiments"
      subtitle={`Trial · ${EXPERIMENT_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' && view?.state === 'finished' ? (
          <StatusIndicator
            label="Self-experiments"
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
          ) : readFailed ? (
            <StoredFailedCard onRetry={retry} onStartAgain={startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your readings"
              message="Check your connection and try again."
              action="Retry"
              loading={state.refreshing || days.refreshing}
              onAction={() => {
                state.refresh();
                days.refresh();
              }}
            />
          ) : (
            <>
              {saveFailed && <SaveFailedNote />}
              <AppText tone="muted">{SAYS}</AppText>
              {!experiment || !view ? (
                <Card>
                  <AppText variant="heading">Start an experiment</AppText>
                  <AppText tone="muted">
                    Pick one change and one morning reading. It runs for {EXPERIMENT_DAYS} days from today, and then
                    the {EXPERIMENT_DAYS} days before it are set beside the {EXPERIMENT_DAYS} days during it.
                  </AppText>
                  <ChipPicker
                    label="Change to try"
                    value={behaviour}
                    options={behavioursFor(hasDays).map((entry) => ({ label: entry.plan, value: entry.key }))}
                    onChange={(value) => value && setBehaviour(value)}
                  />
                  <ChipPicker
                    label="Reading to watch"
                    value={metric}
                    options={metricsFor(hasDays).map(metricOption)}
                    onChange={(value) => value && setMetric(value)}
                    horizontal
                  />
                  <AppButton title="Start today" onPress={() => start({ behaviour, metric, start: today })} />
                </Card>
              ) : (
                <Card>
                  <Stack
                    gap="md"
                    accessible
                    accessibilityLabel={spokenCard(
                      view.title,
                      `Started ${view.started}`,
                      view.state === 'running'
                        ? view.progress
                        : [view.headline, ...(view.enough ? view.lines.map((line) => spokenRow(line.label, line.text)) : []), view.periods].join('. '),
                    )}
                  >
                    <AppText variant="heading">{view.title}</AppText>
                    <AppText variant="caption" tone="muted">
                      Started {view.started}
                    </AppText>
                    {view.state === 'running' ? (
                      <AppText variant="label">{view.progress}</AppText>
                    ) : (
                      <>
                        <AppText variant="label" tone={view.enough ? undefined : 'muted'}>
                          {view.headline}
                        </AppText>
                        {view.enough && (
                          <ComparisonLines lines={view.lines} />
                        )}
                        <AppText variant="caption" tone="muted">
                          {view.periods}
                        </AppText>
                      </>
                    )}
                  </Stack>
                  <Stack direction="row" gap="md">
                    <AppButton
                      title={view.state === 'running' ? 'End this experiment' : 'Clear experiment'}
                      variant="surface"
                      onPress={() => setAsking(view.state === 'running' ? 'end' : 'clear')}
                    />
                    <AppButton
                      title="Restart experiment from today"
                      variant="surface"
                      onPress={() => setAsking('restart')}
                    />
                  </Stack>
                </Card>
              )}
            </>
          )}
        </Stack>
      </TabPanel>
      <ExperimentConfirm
        action={asking}
        onCancel={() => setAsking(null)}
        onConfirm={(action) => {
          setAsking(null);
          if (action === 'restart') {
            if (experiment) start({ ...experiment, start: today });
          } else end();
        }}
      />
    </PageLayout>
  );
}
