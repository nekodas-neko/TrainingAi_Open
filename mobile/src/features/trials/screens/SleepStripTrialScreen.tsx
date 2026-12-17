import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SleepStripRow } from '../components/SleepStripRow';
import { TrialOff } from '../components/TrialOff';
import { AXIS_MARKS, STRIP_NIGHTS, STRIP_NOTE, fewLine, leftOutLines, stripState, stripView } from '../data/sleep-strip';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';

/**
 * Trial: the last 4 weeks of nights as thin bars on one clock axis, from the 56-night read the other night Trials share.
 * It draws what was recorded: no target, no score and no colour that says a night was good or bad. It changes no score.
 */
export function SleepStripTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('sleep-strip', today);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const view = sleep.data ? stripView(sleep.data, today, timezone) : null;
  const state = view ? stripState(view) : null;
  const shown = trialView({ gate, hasData: !!view, loading: sleep.loading, empty: state === 'empty' });
  const leftOut = view ? leftOutLines(view) : [];
  return (
    <PageLayout
      title="Sleep strip"
      subtitle={`Trial · last ${STRIP_NIGHTS} nights`}
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Sleep strip" busy={sleep.loading} error={sleep.data ? sleep.error : null} onRetry={sleep.refresh} /> : undefined}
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
            <StateCard title={`No nights in the last ${STRIP_NIGHTS} days`} message="Once your sleep has been recorded for a few nights, they are drawn here." />
          ) : state === 'few' ? (
            <>
              <StateCard title="Not enough nights yet" message={fewLine(view)} />
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
            </>
          ) : (
            <>
              <Card>
                <AppText variant="heading">Your nights</AppText>
                <AppText variant="caption" tone="muted">{`${view.bars.length} nights, newest first. Tap a night to hear it.`}</AppText>
                <Stack gap="sm">
                  {view.bars.map((bar) => (
                    <SleepStripRow key={bar.date} bar={bar} />
                  ))}
                </Stack>
                <Stack direction="row" justify="space-between" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
                  {AXIS_MARKS.map((mark) => (
                    <AppText key={mark.text} variant="caption" tone="muted">
                      {mark.text}
                    </AppText>
                  ))}
                </Stack>
              </Card>
              {leftOut.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{STRIP_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
