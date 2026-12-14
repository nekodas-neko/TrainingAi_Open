import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, ChipPicker, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { loadLabel } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { exerciseHistorySpec, recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { liftBests } from '../data/record-age';
import {
  HISTORY_SESSIONS,
  LADDER_MAX_REPS,
  RECENT_DAYS,
  filledRungs,
  recentCount,
  repLadder,
  rungLabel,
} from '../data/rep-records';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';
import { formatDateDisplay } from '@trainingai/shared/date-utils';

/**
 * Trial: for one main lift, the heaviest weight lifted at 1 to 12 reps, with the date, and which of
 * those were set in the last 30 days. Read from the lift's logged sets; nothing else reads it.
 */
export function RepRangeRecordsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('rep-range-records', today);
  const records = useTrialResource(recordsSpec, gate);
  const unitOfLift = useWeightUnitsByName();
  const lifts = records.data ? liftBests(records.data.records, timezone) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = lifts.find((lift) => lift.lift === picked) ?? lifts[0] ?? null;
  const history = useTrialResource(exerciseHistorySpec(chosen?.exerciseName ?? ''), chosen ? gate : 'off');
  const shown = trialView({ gate, hasData: !!records.data, loading: records.loading, empty: !!records.data && lifts.length === 0 });
  const rungs = history.data ? repLadder(history.data.entries, today) : null;
  const unit = chosen ? unitOfLift(chosen.exerciseName) : 'kg';
  const refresh = () => {
    records.refresh();
    history.refresh();
  };
  return (
    <PageLayout
      title="Rep-range records"
      subtitle="Trial · 1 to 12 reps"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Rep-range records"
            busy={records.loading || history.loading}
            error={records.data ? (records.error ?? history.error) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing || history.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your lifts"
              message="Check your connection and try again."
              action="Retry"
              loading={records.refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title="No main lift logged yet"
              message="Log a squat, bench press, deadlift, overhead press or barbell row, and its rep ranges show here."
            />
          ) : (
            <>
              <ChipPicker
                label="Lift"
                value={chosen?.lift ?? null}
                options={lifts.map((lift) => ({ label: lift.label, value: lift.lift }))}
                onChange={(value) => value && setPicked(value)}
              />
              {!rungs ? (
                history.error ? (
                  <StateCard
                    error
                    title="Couldn’t load this lift"
                    message="Check your connection and try again."
                    action="Retry"
                    loading={history.refreshing}
                    onAction={history.refresh}
                  />
                ) : (
                  <Card>
                    <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                  </Card>
                )
              ) : filledRungs(rungs).length === 0 ? (
                <StateCard
                  title="Not enough data yet"
                  message={`No logged set of ${chosen?.label.toLowerCase() ?? 'this lift'} at 1 to ${LADDER_MAX_REPS} reps so far. Deload sessions are left out.`}
                />
              ) : (
                <Card>
                  <AppText variant="heading">{chosen?.label}</AppText>
                  <AppText variant="caption" tone="muted">
                    {recentCount(rungs) === 0
                      ? `No rung was set in the last ${RECENT_DAYS} days.`
                      : `${recentCount(rungs)} of ${filledRungs(rungs).length} rungs were set in the last ${RECENT_DAYS} days.`}
                  </AppText>
                  {rungs.map((rung) => {
                    const weight = rung.weightKg === null ? null : loadLabel(rung.weightKg, unit);
                    return (
                      <Stack
                        key={rung.reps}
                        direction="row"
                        justify="space-between"
                        accessible
                        accessibilityLabel={rungLabel(rung, weight)}
                      >
                        <AppText variant="label">{rung.reps === 1 ? '1 rep' : `${rung.reps} reps`}</AppText>
                        <AppText
                          variant="caption"
                          tone={rung.recent ? 'text' : 'muted'}
                          style={{ fontVariant: ['tabular-nums'] }}
                        >
                          {weight && rung.day ? `${weight} · ${formatDateDisplay(rung.day, 'short')}${rung.recent ? ' · new' : ''}` : '—'}
                        </AppText>
                      </Stack>
                    );
                  })}
                </Card>
              )}
              <AppText variant="caption" tone="muted">
                {`The heaviest weight lifted for exactly that many reps, from the latest ${HISTORY_SESSIONS} sessions of the lift. Deload sessions are left out. “New” means set in the last ${RECENT_DAYS} days. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
