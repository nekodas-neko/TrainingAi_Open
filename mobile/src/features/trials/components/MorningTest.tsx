import { useState } from 'react';
import { EXPERIMENT_DAYS } from '@trainingai/shared/health/behaviour-insights';
import { AppButton, AppText, Card, ChipPicker, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { SAYS, behavioursFor, metricOption, metricsFor, trialRows, behaviourDaysSpec, type BehaviourKey, type MetricKey } from '../data/behaviour-trial';
import { experimentView, type ExperimentAction } from '../data/experiment';
import { spokenCard, spokenRow } from '../data/spoken';
import { useExperiment } from '../data/useExperiment';
import { yearRowsSpec } from '../data/year-rows';
import { ComparisonLines } from './ComparisonLines';
import { ExperimentConfirm } from './ExperimentConfirm';
import { Part, type PartRead } from './Part';
import { SaveFailedNote } from './SaveFailedNote';
import { StoredFailedCard } from './StoredFailedCard';

export type TestChoice = { behaviour: BehaviourKey; metric: MetricKey };

/**
 * One 14-day experiment at a time. The start date is kept on this phone, per account; nothing is sent to the server.
 * After 14 days it shows the 14 days before beside the 14 days during, by the same rule as the habits.
 */
export function MorningTest({
  today,
  body,
  days,
  choice,
  onChoice,
}: {
  today: string;
  body: PartRead & { data?: ReturnType<typeof yearRowsSpec>['schema']['_output'] | null };
  days: PartRead & { data?: (typeof behaviourDaysSpec)['schema']['_output'] | null };
  choice: TestChoice;
  onChoice: (choice: TestChoice) => void;
}) {
  const { theme } = useTheme();
  const { experiment, readFailed, retry, startAgain, saveFailed, start, end } = useExperiment();
  const hasDays = !!days.data;
  const [asking, setAsking] = useState<ExperimentAction | null>(null);
  // `measuredOverview: null` is the server saying its history read failed: no rows, not an empty history.
  const history = trialRows(body.data?.measuredOverview ?? null, days.data?.days);
  const view = experiment ? experimentView(experiment, history, today, hasDays) : null;

  if (readFailed) return <StoredFailedCard onRetry={retry} onStartAgain={startAgain} />;
  if (experiment === undefined)
    return (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  return (
    <Part reads={[body, days]} ready={!(view?.state === 'finished' && view.needsRows)} title="Couldn’t load your readings" actionLabel="Retry your experiment’s readings">
      {() => (
        <>
          {saveFailed && <SaveFailedNote />}
          <AppText tone="muted">{SAYS}</AppText>
          {!experiment || !view ? (
            <Card>
              <AppText variant="heading">Start an experiment</AppText>
              <AppText tone="muted">
                Pick one change and one morning reading. It runs for {EXPERIMENT_DAYS} days from today, and then the{' '}
                {EXPERIMENT_DAYS} days before it are set beside the {EXPERIMENT_DAYS} days during it.
              </AppText>
              <ChipPicker
                label="Change to try"
                value={choice.behaviour}
                options={behavioursFor(hasDays).map((entry) => ({ label: entry.plan, value: entry.key }))}
                onChange={(value) => value && onChoice({ ...choice, behaviour: value })}
              />
              <ChipPicker
                label="Reading to watch"
                value={choice.metric}
                options={metricsFor(hasDays).map(metricOption)}
                onChange={(value) => value && onChoice({ ...choice, metric: value })}
                horizontal
              />
              <AppButton title="Start today" onPress={() => start({ ...choice, start: today })} />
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
                    {view.enough && <ComparisonLines lines={view.lines} />}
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
                <AppButton title="Restart experiment from today" variant="surface" onPress={() => setAsking('restart')} />
              </Stack>
            </Card>
          )}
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
        </>
      )}
    </Part>
  );
}
