import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TimeField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import {
  BEDTIME_KEY,
  BEDTIME_NIGHTS,
  BEDTIME_NOTE,
  bedtimePlan,
  emptyBedtime,
  notEnoughText,
  readBedtime,
  saveBedtime,
  sleepMedians,
  wakeTimeExists,
  WAKE_SKIPPED_TEXT,
  type BedtimeState,
} from '../data/bedtime-plan';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

/**
 * Trial: type tomorrow's wake time and see it counted back over your own median sleep hours and time to fall asleep
 * from the last 30 nights. A subtraction, not a target and not advice. The wake time is kept on this phone under the
 * account's key and stays when the Trial is switched off.
 */
export function BedtimePlanTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('bedtime-plan', today);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const stored = useTrialStored<BedtimeState>(BEDTIME_KEY, readBedtime, saveBedtime, emptyBedtime);
  const medians = sleep.data ? sleepMedians(sleep.data, today) : null;
  const plan = medians ? bedtimePlan(stored.value.wake, medians, today, timezone) : null;
  const skipped = !wakeTimeExists(stored.value.wake, today, timezone);
  const short = medians ? notEnoughText(medians) : null;
  const shown = trialView({ gate, hasData: !!medians && stored.loaded, loading: sleep.loading || !stored.loaded, empty: false });
  return (
    <PageLayout
      title="Bedtime for tomorrow"
      subtitle={`Trial · last ${BEDTIME_NIGHTS} nights`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Bedtime for tomorrow" busy={sleep.loading} error={sleep.data ? sleep.error : null} onRetry={sleep.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={sleep.refreshing} onRefresh={gate === 'on' ? sleep.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !medians ? (
            <StateCard
              error
              title="Couldn’t load your sleep"
              message="Check your connection and try again."
              action="Retry"
              loading={sleep.refreshing}
              onAction={sleep.refresh}
            />
          ) : (
            <>
              <Card>
                <TimeField
                  label={`Wake time on ${shiftDateStr(today, 1)}`}
                  value={stored.value.wake ?? ''}
                  onChange={(wake) => stored.change({ wake: wake || null })}
                  timezone={timezone}
                  optional
                />
              </Card>
              <Card accessible accessibilityLabel={plan ? plan.label : (short ?? (skipped ? WAKE_SKIPPED_TEXT : 'Type a wake time to see the bedtime.'))}>
                <Stack gap="xs">
                  <AppText variant="heading">Counted back from your wake time</AppText>
                  {short ? (
                    <AppText style={{ fontVariant: ['tabular-nums'] }}>{short}</AppText>
                  ) : plan ? (
                    <>
                      <AppText style={{ fontVariant: ['tabular-nums'] }}>{plan.line}</AppText>
                      <AppText variant="caption" tone="muted">
                        Median of your last {medians.nights} nights.
                      </AppText>
                    </>
                  ) : skipped ? (
                    <AppText style={{ fontVariant: ['tabular-nums'] }}>{WAKE_SKIPPED_TEXT}</AppText>
                  ) : (
                    <AppText tone="muted">Type a wake time to see it counted back.</AppText>
                  )}
                </Stack>
              </Card>
              {stored.saveFailed ? <SaveFailedNote /> : null}
              <AppText variant="caption" tone="muted">{BEDTIME_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
