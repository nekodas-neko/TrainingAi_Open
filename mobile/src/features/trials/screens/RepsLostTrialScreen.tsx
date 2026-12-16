import { useEffect, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, ChipPicker, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { loadLabel } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { exerciseHistorySpec, recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { notEnough } from '../data/not-enough';
import { liftBests, type LiftBest } from '../data/record-age';
import { REPS_LOST_BASIS, repsLostSessions, sessionRow, summarise, summaryLine, summarySpoken } from '../data/reps-lost';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';
import { formatDateDisplay } from '@trainingai/shared/date-utils';

/**
 * Trial: for one main lift, the reps of each working set at a session's heaviest weight and how many were lost from
 * the first set to the last, over the last 12 sessions. A rough proxy for fatigue; nothing else reads it.
 */
export function RepsLostTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('reps-lost', today);
  const records = useTrialResource(recordsSpec, gate);
  const lifts = records.data ? liftBests(records.data.records, timezone) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = lifts.find((lift) => lift.lift === picked) ?? lifts[0] ?? null;
  const [refreshToken, setRefreshToken] = useState(0);
  const shown = trialView({ gate, hasData: !!records.data, loading: records.loading, empty: !!records.data && lifts.length === 0 });
  const refresh = () => {
    records.refresh();
    setRefreshToken((token) => token + 1);
  };
  return (
    <PageLayout
      title="Reps lost across sets"
      subtitle="Trial · last 12 sessions"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Reps lost across sets" busy={records.loading} error={records.data ? records.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              message="Log a squat, bench press, deadlift, overhead press or barbell row, and its reps lost across sets show here."
            />
          ) : (
            <>
              <ChipPicker
                label="Lift"
                value={chosen?.lift ?? null}
                options={lifts.map((lift) => ({ label: lift.label, value: lift.lift }))}
                onChange={(value) => value && setPicked(value)}
              />
              {chosen && <LiftSessions key={chosen.lift} lift={chosen} gate={gate} today={today} refreshToken={refreshToken} />}
              <AppText variant="caption" tone="muted">
                {REPS_LOST_BASIS}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

/** One lift's sessions: reads that lift's history alone, through the trial gate. */
function LiftSessions({ lift, gate, today, refreshToken }: { lift: LiftBest; gate: TrialGate; today: string; refreshToken: number }) {
  const { theme } = useTheme();
  const unitOfLift = useWeightUnitsByName();
  const history = useTrialResource(exerciseHistorySpec(lift.exerciseName), gate);
  const { refresh } = history;
  useEffect(() => {
    if (refreshToken > 0) refresh();
    // Only a new token asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);
  if (!history.data) {
    return history.error ? (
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
    );
  }
  const unit = unitOfLift(lift.exerciseName);
  const sessions = repsLostSessions(history.data.entries, today);
  if (sessions.length === 0) {
    return <StateCard title={notEnough('sessions', 0, 1)} message={`No logged set of ${lift.label.toLowerCase()} to read yet. Deload sessions are left out.`} />;
  }
  const summary = summarise(sessions);
  return (
    <Card>
      <AppText variant="heading">{lift.label}</AppText>
      <AppText variant="caption" tone="muted" accessible accessibilityLabel={summarySpoken(lift.label, summary)}>
        {summaryLine(summary)}
      </AppText>
      {sessions.map((session) => {
        const row = sessionRow(session, loadLabel(session.topKg, unit));
        return (
          <Stack key={session.key} direction="row" justify="space-between" accessible accessibilityLabel={row.spoken}>
            <AppText variant="label">{formatDateDisplay(session.day, 'short')}</AppText>
            <AppText variant="caption" style={{ fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' }}>
              {row.text}
            </AppText>
          </Stack>
        );
      })}
    </Card>
  );
}
