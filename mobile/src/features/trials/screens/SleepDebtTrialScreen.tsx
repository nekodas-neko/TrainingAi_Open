import { useState } from 'react';
import { notEnough } from '../data/not-enough';
import { todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  Card,
  ConfirmationCard,
  NumericStepper,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  SwitchRow,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { DEBT_MIN_NIGHTS, DELETE_NEED_CONFIRM, WINDOWS, debtLabel, debtLine, draftAfterCancel, durationText, isPaused, needFromParts, partsFromNeed, sleepDebt } from '../data/sleep-debt';
import { trialView } from '../data/trial-state';
import { useSleepNeed } from '../data/useSleepNeed';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';
import { StoredFailedCard } from '../components/StoredFailedCard';

/**
 * Trial: how far behind the person's own sleep need the last 7 and 14 nights add up to. The need is typed
 * here and stays on this phone; until it is, nothing shows. Nights only, never naps (the sleep list's
 * nights). It is not a score, gives no advice, and nothing else in the app reads it.
 */
export function SleepDebtTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('sleep-debt', today);
  const sleep = useTrialResource(sleepSpec(today), gate);
  const need = useSleepNeed(today);
  const [hours, setHours] = useState('8');
  const [minutes, setMinutes] = useState('0');
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const showNeed = (saved: number) => {
    const parts = partsFromNeed(saved);
    setHours(parts.hours);
    setMinutes(parts.minutes);
  };
  const typed = needFromParts(hours, minutes);
  const needMinutes = need.state.needMinutes;
  const asking = need.loaded && (needMinutes === null || editing);
  const paused = isPaused(need.state, today);
  const shown = trialView({ gate, hasData: !!sleep.data && need.loaded, loading: sleep.loading || !need.loaded, empty: false });
  const debts =
    sleep.data && needMinutes !== null ? WINDOWS.map((window) => sleepDebt(sleep.data!, needMinutes, need.state.pauses, today, window)) : [];
  // The need stays when the Trial is off (#4788), so deleting it is reachable there too, and only here.
  const deleteNeed =
    need.loaded && needMinutes !== null ? (
      confirmingDelete ? (
        <ConfirmationCard
          title={DELETE_NEED_CONFIRM.title}
          message={DELETE_NEED_CONFIRM.message}
          confirmLabel={DELETE_NEED_CONFIRM.confirm}
          cancelLabel={DELETE_NEED_CONFIRM.cancel}
          danger
          onConfirm={() => {
            need.deleteNeed();
            setConfirmingDelete(false);
            setEditing(false);
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      ) : (
        <AppButton title="Delete my sleep need" variant="danger" onPress={() => setConfirmingDelete(true)} />
      )
    ) : null;
  return (
    <PageLayout
      title="Sleep debt"
      subtitle="Trial · last 7 and 14 nights"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Sleep debt" busy={sleep.loading} error={sleep.data ? sleep.error : null} onRetry={sleep.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={sleep.refreshing} onRefresh={gate === 'on' ? sleep.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <>
              <TrialOff />
              {deleteNeed}
            </>
          ) : need.failed ? (
            <StoredFailedCard onRetry={need.retry} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your sleep"
              message="Check your connection and try again."
              action="Retry"
              loading={sleep.refreshing}
              onAction={sleep.refresh}
            />
          ) : asking ? (
            <Card>
              <AppText variant="heading">How much sleep do you aim for each night?</AppText>
              <AppText tone="muted">Between 4 and 12 hours. It stays on this phone, and nothing shows until you set it.</AppText>
              <Stack direction="row" gap="md">
                <NumericStepper label="Hours" value={hours} onChange={setHours} min={4} max={12} unit="h" inline />
                <NumericStepper label="Minutes" value={minutes} onChange={setMinutes} min={0} max={55} step={5} unit="min" inline />
              </Stack>
              {typed === null && <AppText tone="muted">Enter a need from 4 h to 12 h.</AppText>}
              <AppButton
                title="Save my sleep need"
                disabled={typed === null}
                onPress={() => {
                  if (typed === null) return;
                  need.setNeed(typed);
                  setEditing(false);
                }}
              />
              {needMinutes !== null && (
                <AppButton title="Cancel" variant="ghost" accessibilityLabel="Cancel, keep your current target" onPress={() => {
                    const next = draftAfterCancel(needMinutes);
                    setHours(next.hours);
                    setMinutes(next.minutes);
                    setEditing(next.editing);
                  }}
                />
              )}
              {need.saveFailed && <AppText tone="muted">Couldn’t save that. It was not saved on this phone. Try it again.</AppText>}
            </Card>
          ) : (
            <>
              {debts.map((debt) => (
                <Card key={debt.window} accessible accessibilityLabel={debtLabel(debt)}>
                  <AppText variant="eyebrow" tone="muted">{`Last ${debt.window} nights`}</AppText>
                  <AppText variant="heading">{debtLine(debt)}</AppText>
                  {debt.debtMinutes !== null && (
                    <AppText variant="caption" tone="muted">
                      {`Based on ${debt.nights} ${debt.nights === 1 ? 'night' : 'nights'}.`}
                    </AppText>
                  )}
                  {debt.debtMinutes === null && (
                    <AppText variant="caption" tone="muted">{`${notEnough('nights', debt.nights, DEBT_MIN_NIGHTS)}.`}</AppText>
                  )}
                </Card>
              ))}
              <Card>
                <SwitchRow label="Pause the ledger (illness or travel)" value={paused} onValueChange={need.setPaused} />
                <AppText variant="caption" tone="muted">
                  {paused ? 'Nights since you paused are left out.' : 'While paused, new nights are left out.'}
                </AppText>
                {needMinutes !== null && (
                  <Stack direction="row" justify="space-between" align="center">
                    <AppText variant="caption" tone="muted">{`Your target: ${durationText(needMinutes)} a night`}</AppText>
                    <AppButton
                      title="Change"
                      variant="ghost"
                      accessibilityLabel="Change your sleep target"
                      onPress={() => {
                        showNeed(needMinutes);
                        setEditing(true);
                      }}
                    />
                  </Stack>
                )}
                {need.saveFailed && <AppText tone="muted">Couldn’t save that. Your last change was not saved on this phone. Try it again.</AppText>}
              </Card>
              {deleteNeed}
              <AppText variant="caption" tone="muted">
                A short night adds the gap to your own target and a long night pays it back, never below zero. Nights only, with naps left out; a night marked partial is left out too. A comparison, not a score. Nothing in the app reads it.
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
