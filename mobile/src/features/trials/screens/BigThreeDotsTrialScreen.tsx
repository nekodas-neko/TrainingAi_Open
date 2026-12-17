import { useEffect, useMemo, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { formatKg } from '@trainingai/shared/format/units';
import { standardsSex, STRENGTH_STANDARDS, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import {
  AppButton,
  AppText,
  Card,
  LineChart,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { profileSpec } from '../../health/data/models';
import { exerciseHistorySpec, recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  BIG_THREE,
  BIG_THREE_BASIS,
  bigThreeNames,
  bigThreeSeries,
  chartPoints,
  dotsText,
  estimatesByLift,
  maxLabel,
  maxText,
  pointLabel,
  pointsCountLine,
  type HistoryRow,
} from '../data/big-three';
import { trialView, type TrialGate } from '../data/trial-state';
import { useStrengthSex } from '../data/useStrengthSex';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StartAgain } from '../components/StartAgain';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: the best estimated one-rep maxes of the squat, bench press and deadlift as a total, beside body weight and the
 * DOTS score for it, with a 12-month line. Estimated, not tested. Nothing else reads it and no friend surface shows it.
 */
export function BigThreeDotsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('big-three-dots', today);
  const records = useTrialResource(recordsSpec, gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const profile = useTrialResource(profileSpec, gate);
  const phone = useStrengthSex();
  const names = records.data ? bigThreeNames(records.data.records) : null;
  const [histories, setHistories] = useState<Partial<Record<StrengthLift, readonly HistoryRow[]>>>({});
  const [failed, setFailed] = useState<readonly StrengthLift[]>([]);
  const [token, setToken] = useState(0);
  const sex = standardsSex(profile.data?.user.sex, phone.sex);
  const chosenOnPhone = !standardsSex(profile.data?.user.sex, null) && !!phone.sex;
  const shown = trialView({
    gate,
    hasData: !!records.data && !!body.data?.measuredOverview,
    loading: records.loading || body.loading,
    empty: false,
  });
  const missing = names ? BIG_THREE.filter((lift) => !names[lift]) : [];
  const waiting = names ? BIG_THREE.filter((lift) => names[lift] && !histories[lift] && !failed.includes(lift)) : [];
  const series = useMemo(
    () =>
      records.data && body.data?.measuredOverview && sex && missing.length === 0
        ? bigThreeSeries(estimatesByLift(records.data.records, histories, timezone), body.data.measuredOverview, sex, today)
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records.data, histories, body.data, sex, today, timezone],
  );
  const askSex = shown === 'ready' && !sex && phone.loaded && !profile.loading;
  const refresh = () => {
    records.refresh();
    body.refresh();
    profile.refresh();
    setToken((t) => t + 1);
  };
  const latest = series[series.length - 1] ?? null;
  return (
    <PageLayout
      title="Big-three total and DOTS"
      subtitle="Trial · last 12 months"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Big-three total and DOTS"
            busy={records.loading || body.loading}
            error={records.data && body.data ? (records.error ?? body.error) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing || body.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              loading={records.refreshing || body.refreshing}
              onAction={refresh}
            />
          ) : !sex && (phone.failed || (!!profile.error && !profile.data)) ? (
            <Stack gap="md">
              <StateCard
                error
                title="Couldn’t read which constants to use"
                message="Your profile or your saved answer could not be read, so none are picked for you. Try again."
                action="Retry"
                loading={profile.refreshing}
                onAction={() => {
                  profile.refresh();
                  phone.retry();
                }}
              />
              {phone.startAgain ? <StartAgain onConfirm={phone.startAgain} what="your saved answer" /> : null}
            </Stack>
          ) : askSex ? (
            <Card>
              <AppText variant="heading">Which constants should score you?</AppText>
              <AppText tone="muted">
                Your account does not record this, and DOTS uses different constants for men and women. Your answer stays on this phone.
              </AppText>
              <AppButton title="Men’s constants" variant="surface" onPress={() => phone.answer('male')} />
              <AppButton title="Women’s constants" variant="surface" onPress={() => phone.answer('female')} />
              {phone.saveFailed ? <SaveFailedNote /> : null}
            </Card>
          ) : missing.length > 0 ? (
            <StateCard
              title="Needs all three lifts"
              message={`Log a ${missing.map((lift) => STRENGTH_STANDARDS[lift].label.toLowerCase()).join(' and a ')} (named exactly so) and the total shows here.`}
            />
          ) : failed.length > 0 ? (
            <StateCard
              error
              title="Couldn’t read the history of every lift"
              message={`The history of ${failed.map((lift) => STRENGTH_STANDARDS[lift].label.toLowerCase()).join(' and ')} could not be read, so no total is shown. Try again.`}
              action="Retry"
              onAction={refresh}
            />
          ) : !sex || waiting.length > 0 ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : !latest ? (
            <StateCard
              title="No point to show yet"
              message="A point needs a best estimate for all three lifts and a weigh-in in the 90 days before it. Log a weigh-in and it shows here."
            />
          ) : (
            <>
              <Card>
                <AppText variant="heading">Latest: {dotsText(latest.dots)} DOTS score</AppText>
                <AppText
                  variant="caption"
                  tone="muted"
                  accessible
                  accessibilityLabel={`Estimated total ${formatKg(latest.totalKg, { trim: true })} at body weight ${formatKg(latest.bodyweightKg, { trim: true })}`}
                >
                  {`Estimated total ${formatKg(latest.totalKg, { trim: true })} · body weight ${formatKg(latest.bodyweightKg, { trim: true })}`}
                </AppText>
                {BIG_THREE.map((lift) => (
                  <Stack
                    key={lift}
                    direction="row"
                    justify="space-between"
                    accessible
                    accessibilityLabel={maxLabel(STRENGTH_STANDARDS[lift].label, latest.bests[lift], latest.bestDays[lift], latest.day)}
                  >
                    <AppText variant="label">{STRENGTH_STANDARDS[lift].label}</AppText>
                    <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                      {maxText(latest.bests[lift], latest.bestDays[lift], latest.day)}
                    </AppText>
                  </Stack>
                ))}
              </Card>
              <Card>
                <AppText variant="heading">DOTS score over 12 months</AppText>
                <AppText variant="caption" tone="muted">
                  {pointsCountLine(series)}
                </AppText>
                <LineChart
                  label="DOTS score, 30 days apart"
                  unit="points"
                  height={theme.sizes.sparkline}
                  points={chartPoints(series, today)}
                  readable
                  yAxis
                  gaps="connect"
                  interactive
                />
                {series.slice(-4).map((p) => (
                  <AppText key={p.day} variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }} accessible accessibilityLabel={pointLabel(p, today)}>
                    {pointLabel(p, today)}
                  </AppText>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {BIG_THREE_BASIS}
              </AppText>
              {chosenOnPhone && <AppButton title="Change constants" variant="ghost" onPress={phone.clear} />}
              {phone.saveFailed ? <SaveFailedNote /> : null}
            </>
          )}
          {names &&
            BIG_THREE.map((lift) =>
              names[lift] ? (
                <HistoryReader
                  key={`${lift}:${names[lift]}`}
                  lift={lift}
                  name={names[lift]!}
                  gate={gate}
                  token={token}
                  onRead={(rows) => setHistories((held) => ({ ...held, [lift]: rows }))}
                  onFail={() => setFailed((held) => (held.includes(lift) ? held : [...held, lift]))}
                />
              ) : null,
            )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

/** Reads one lift's history through the gate and hands the sessions up; draws nothing. */
function HistoryReader({
  lift,
  name,
  gate,
  token,
  onRead,
  onFail,
}: {
  lift: StrengthLift;
  name: string;
  gate: TrialGate;
  token: number;
  onRead: (rows: readonly HistoryRow[]) => void;
  onFail: () => void;
}) {
  const history = useTrialResource(exerciseHistorySpec(name), gate);
  const { refresh } = history;
  useEffect(() => {
    if (token > 0) refresh();
    // Only a new token asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => {
    if (history.data) onRead(history.data.entries);
    else if (history.error) onFail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.data, history.error, lift]);
  return null;
}
