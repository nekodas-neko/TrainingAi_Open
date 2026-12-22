import { todayInTz } from '@trainingai/shared/date-utils';
import { notEnough } from '../data/not-enough';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { MIN_DELOADS, WINDOW, deloadLookbackSpec, kindText, liftText, lookback, vitalText, weekText } from '../data/deload-lookback';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { TrialOff } from '../components/TrialOff';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { E1RM_GLOSS, HRV_GLOSS } from '../data/terms';

/**
 * Trial: each past deload week with the best estimated one-rep max of the main lifts and the resting heart
 * rate and HRV in the 2 weeks before and after it. Comparisons and counts only, never advice.
 */
export function DeloadLookbackTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('deload-lookback', today);
  const sessions = useTrialResource(deloadLookbackSpec, gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const unitOfLift = useWeightUnitsByName();
  const rows = body.data?.measuredOverview;
  const result = sessions.data && rows ? lookback(sessions.data, rows, today) : null;
  const busy = sessions.loading || body.loading;
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: false });
  const refresh = () => {
    sessions.refresh();
    body.refresh();
  };
  const refreshing = sessions.refreshing || body.refreshing;
  const kg = (lift: { exerciseName: string }, value: number) => oneRmTextIn(value, 'weighted', unitOfLift(lift.exerciseName)) ?? '';
  return (
    <PageLayout
      title="Deload look-back"
      subtitle="Trial · past deload weeks"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Deload look-back"
            busy={busy}
            error={result ? (sessions.error ?? body.error) : null}
            onRetry={refresh}
          />
        ) : undefined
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
          ) : shown === 'failed' || !result ? (
            <ReadFailedCard
              title="Couldn’t load your deloads"
              loading={refreshing}
              onRetry={refresh}
            />
          ) : !result.enough ? (
            <StateCard
              title="Not enough deloads yet"
              message={`${notEnough('deloads', result.count, MIN_DELOADS)}.`}
            />
          ) : (
            <>
              <Card accessible accessibilityLabel={`${result.sentence} Based on ${result.compared} of ${result.count} deloads.`}>
                <AppText variant="heading">{result.sentence}</AppText>
                <AppText variant="caption" tone="muted">{`Based on ${result.compared} of ${result.count} deloads.`}</AppText>
              </Card>
              {result.comparisons.map((c) => {
                const lifts = c.lifts.map((l) => liftText(l, kg(l, l.before), kg(l, l.after)));
                const rhr = `Resting heart rate: ${vitalText(c.rhr, 'bpm')}`;
                const hrv = `HRV: ${vitalText(c.hrv, 'ms')}`;
                const title = `${kindText(c.deload)}, ${weekText(c.deload)}`;
                return (
                  <Card key={c.deload.start} accessible accessibilityLabel={`${title}. ${c.complete ? [...lifts, rhr, hrv].join('. ') : `The ${WINDOW} days after are not over yet.`}`}>
                    <AppText variant="heading">{kindText(c.deload)}</AppText>
                    <AppText variant="caption" tone="muted">{weekText(c.deload)}</AppText>
                    {!c.complete ? (
                      <AppText tone="muted">{`The ${WINDOW} days after are not over yet.`}</AppText>
                    ) : (
                      <Stack gap="xs">
                        {lifts.length === 0 ? (
                          <AppText tone="muted">{`No main lift was logged in both the ${WINDOW} days before and after.`}</AppText>
                        ) : (
                          lifts.map((line) => <AppText key={line}>{line}</AppText>)
                        )}
                        <AppText tone="muted">{rhr}</AppText>
                        <AppText tone="muted">{hrv}</AppText>
                      </Stack>
                    )}
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">
                {`A deload week is one the plan set as a deload or one you started early. Each comparison is the best estimated one-rep max in the ${WINDOW} days before it and the ${WINDOW} days after, from sessions that were not deloads; a lift counts as higher when its after figure is above its before figure. Comparisons only, with no advice. Nothing in the app reads it. ${E1RM_GLOSS} ${HRV_GLOSS}`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
