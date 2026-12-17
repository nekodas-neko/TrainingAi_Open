import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { BreakHourRow } from '../components/BreakHourRow';
import { TrialOff } from '../components/TrialOff';
import { BREAK_NIGHTS, breaksState, breaksView, fewLine, noWindowLine, summaryLines } from '../data/night-breaks';
import { spokenCard } from '../data/spoken';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: when in the night the awake time falls, by the hour after falling asleep, over the last 30 nights, from the stage
 * sequence the sleep read already carries. It says so when that sequence is not on the phone. It gives no cause, reads no
 * night as good or bad, and changes no score.
 */
export function NightBreaksTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('night-breaks', today);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const view = sleep.data ? breaksView(sleep.data, today) : null;
  const state = view ? breaksState(view) : null;
  const shown = trialView({ gate, hasData: !!view, loading: sleep.loading, empty: state === 'empty' });
  const lines = view ? summaryLines(view) : [];
  const most = view ? Math.max(...view.hours.map((h) => h.minutes)) : 0;
  return (
    <PageLayout
      title="When the night breaks"
      subtitle={`Trial · last ${BREAK_NIGHTS} nights`}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="When the night breaks" busy={sleep.loading} error={sleep.data ? sleep.error : null} onRetry={sleep.refresh} /> : undefined}
    >
      <TabPanel refreshing={sleep.refreshing} onRefresh={gate === 'on' ? sleep.refresh : undefined}>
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
              title="Couldn’t load your sleep"
              message="Check your connection and try again."
              action="Retry"
              loading={sleep.refreshing}
              onAction={sleep.refresh}
            />
          ) : state === 'empty' ? (
            <StateCard title={`No nights in the last ${BREAK_NIGHTS} days`} message="Once your sleep has been recorded for a few nights, when it breaks shows here." />
          ) : state === 'no-stages' ? (
            <StateCard
              title="The stage sequence isn’t on this phone"
              message="These nights have no stage-by-stage record here, so there is nothing to show about when they broke."
            />
          ) : state === 'no-window' ? (
            <StateCard title="The night’s times aren’t on this phone" message={noWindowLine(view)} />
          ) : state === 'few' ? (
            <StateCard title="Not enough nights yet" message={fewLine(view)} />
          ) : (
            <>
              <Card accessible accessibilityLabel={spokenCard(...lines)}>
                {lines.map((line) => (
                  <AppText key={line} variant="label">
                    {line}
                  </AppText>
                ))}
              </Card>
              <Card>
                <AppText variant="heading">By hour after falling asleep</AppText>
                <AppText variant="caption" tone="muted">
                  Minutes in awake periods during the night, a night on average, over the {view.staged.length} nights with a stage sequence. The time before falling asleep and after the last sleep is left out, and so is a night with only part of the sleep recorded.
                </AppText>
                {view.hours.map((hour) => (
                  <BreakHourRow key={hour.hour} hour={hour} most={most} />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                A description only: it gives no cause, it is not a score, and nothing in the app reads it.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
