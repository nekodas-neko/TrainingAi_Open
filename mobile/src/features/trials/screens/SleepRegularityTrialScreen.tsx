import { formatDateDisplay, formatTimeOfDay, todayInTz } from '@trainingai/shared/date-utils';
import { spokenCard } from '../data/spoken';
import { notEnough } from '../data/not-enough';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  REGULARITY_MIN_NIGHTS,
  REGULARITY_NIGHTS,
  bedLine,
  nightLabel,
  regularity,
  regularityNights,
  wakeLine,
} from '../data/sleep-regularity';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: how much bed and wake times vary over the last 14 nights, from the sleep the phone already reads.
 * One plain figure each, and the nights behind it. It is not a score and nothing else reads it.
 */
export function SleepRegularityTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('sleep-regularity', today);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const view = sleep.data ? regularity(regularityNights(sleep.data, today), timezone) : null;
  const bedBasis = !view ? '' : view.bedSpread === null ? `${notEnough('nights', view.bedNights, REGULARITY_MIN_NIGHTS)}.` : `Based on ${view.bedNights} nights.`;
  const wakeBasis = !view ? '' : view.wakeSpread === null ? `${notEnough('nights', view.wakeNights, REGULARITY_MIN_NIGHTS)}.` : `Based on ${view.wakeNights} nights.`;
  const shown = trialView({ gate, hasData: !!view, loading: sleep.loading, empty: !!view && view.nights.length === 0 });
  return (
    <PageLayout
      title="Sleep regularity"
      subtitle={`Trial · last ${REGULARITY_NIGHTS} nights`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Sleep regularity"
            busy={sleep.loading}
            error={sleep.data ? sleep.error : null}
            onRetry={sleep.refresh}
          />
        ) : undefined
      }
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
          ) : shown === 'empty' ? (
            <StateCard
              title="No nights in the last 14 days"
              message="Once your sleep has been recorded for a few nights, how much your times vary shows here."
            />
          ) : (
            <>
              <Card accessible accessibilityLabel={spokenCard(bedLine(view), bedBasis, wakeLine(view), wakeBasis)}>
                <AppText variant="heading">{bedLine(view)}</AppText>
                <AppText variant="caption" tone="muted">
                  {bedBasis}
                </AppText>
                <AppText variant="heading">{wakeLine(view)}</AppText>
                <AppText variant="caption" tone="muted">
                  {wakeBasis}
                </AppText>
              </Card>
              <Card>
                <AppText variant="heading">The nights</AppText>
                <AppText variant="caption" tone="muted">
                  Times are in your timezone. A night with only part of the sleep recorded is left out.
                </AppText>
                {view.nights.map((night) => (
                  <Stack
                    key={night.date}
                    direction="row"
                    justify="space-between"
                    accessible
                    accessibilityLabel={nightLabel(night, timezone ?? undefined)}
                  >
                    <AppText variant="label">{formatDateDisplay(night.date, 'short')}</AppText>
                    <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                      {night.bedAt ? formatTimeOfDay(night.bedAt, timezone ?? undefined) : '—'} to{' '}
                      {night.wakeAt ? formatTimeOfDay(night.wakeAt, timezone ?? undefined) : '—'}
                    </AppText>
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                A comparison only: it is not a score, and nothing in the app reads it.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
