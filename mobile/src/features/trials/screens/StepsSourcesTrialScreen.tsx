import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SpokenRow } from '../components/SpokenRow';
import { TrialOff } from '../components/TrialOff';
import { spokenCard } from '../data/spoken';
import { STEPS_DAYS, dayLabel, dayText, stepLogsSpec, stepRowsSpec, stepsView, summaryLine } from '../data/steps-sources';
import { ZERO_STEPS_RULE_WITH_TREADMILL } from '../data/weekday-weekend';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: each of the last 28 whole days' steps, split into what the device counted and what logged treadmill sessions
 * add, the way the steps goal counts a day. Both reads are needed: a failed one is a failed screen, never a day
 * that looks like it had no treadmill steps. It changes no goal and no score.
 */
export function StepsSourcesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('steps-sources', today);
  const body = useTrialResource(stepRowsSpec(today), gate);
  const logs = useTrialResource(stepLogsSpec, gate);
  const rows = body.data?.measuredOverview;
  const view = rows && logs.data ? stepsView(rows, logs.data.activityLogs, today) : null;
  const reads = [body, logs];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  const shown = trialView({ gate, hasData: !!view, loading: busy, empty: !!view && view.withSteps === 0 });
  return (
    <PageLayout
      title="Where your steps came from"
      subtitle={`Trial · last ${STEPS_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? <StatusIndicator label="Where your steps came from" busy={busy} error={view ? error : null} onRetry={refresh} /> : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load your steps"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No steps in the last 28 days" message="Once steps are recorded, each day is split by where it came from here." />
          ) : (
            <>
              <Card accessible accessibilityLabel={spokenCard(summaryLine(view))}>
                <AppText variant="label">{summaryLine(view)}</AppText>
              </Card>
              <Card>
                <AppText variant="heading">The days</AppText>
                <AppText variant="caption" tone="muted">
                  Newest first, not counting today. A day counts the device’s steps plus the steps of logged treadmill sessions, as your steps goal does. {ZERO_STEPS_RULE_WITH_TREADMILL}
                </AppText>
                {view.days.map((day) => (
                  <SpokenRow
                    key={day.date}
                    label={dayLabel(day)}
                    text={dayText(day)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' } }}
                  />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                A breakdown only: it changes no goal or score, and nothing in the app reads it.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
