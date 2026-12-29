import { useEffect, useMemo, useState } from 'react';
import { formatKg } from '@trainingai/shared/format/units';
import type { DotsSex } from '@trainingai/shared/health/dots';
import { STRENGTH_STANDARDS, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import { AppText, Card, LineChart, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { exerciseHistorySpec } from '../../workouts/data/models';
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
  type RecordRow,
} from '../data/big-three';
import type { TrialGate } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { ReadFailedCard } from './ReadFailedCard';
import { SpokenRow } from './SpokenRow';
import { useRefreshOn } from './useRefreshOn';

/**
 * Big-three total and DOTS, on the Main lifts screen: mounted only once opened, so the year of body rows and the
 * three histories are not read until then. Estimated, not tested. Nothing else reads it and no friend surface
 * shows it.
 */
export function BigThree({
  records,
  sex,
  today,
  timezone,
  gate,
  refreshToken,
}: {
  records: readonly RecordRow[];
  sex: DotsSex | null;
  today: string;
  timezone: string;
  gate: TrialGate;
  refreshToken: number;
}) {
  const { theme } = useTheme();
  const body = useTrialResource(yearRowsSpec(today), gate);
  useRefreshOn(refreshToken, body.refresh);
  const names = bigThreeNames(records);
  const [histories, setHistories] = useState<Partial<Record<StrengthLift, readonly HistoryRow[]>>>({});
  const [failed, setFailed] = useState<readonly StrengthLift[]>([]);
  const [token, setToken] = useState(0);
  const [historyFailure, setHistoryFailure] = useState<string | null>(null);
  useEffect(() => {
    if (refreshToken > 0) setToken((t) => t + 1);
  }, [refreshToken]);
  const missing = BIG_THREE.filter((lift) => !names[lift]);
  const waiting = BIG_THREE.filter((lift) => names[lift] && !histories[lift] && !failed.includes(lift));
  const rows = body.data?.measuredOverview;
  const series = useMemo(
    () => (rows && sex && missing.length === 0 ? bigThreeSeries(estimatesByLift(records, histories, timezone), rows, sex, today) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, histories, rows, sex, today, timezone],
  );
  const latest = series[series.length - 1] ?? null;
  const retry = () => {
    body.refresh();
    setFailed([]);
    setHistoryFailure(null);
    setToken((t) => t + 1);
  };
  return (
    <Stack gap="lg">
      {missing.length > 0 ? (
        <AppText tone="muted">{`Needs all three lifts. Log a ${missing.map((lift) => STRENGTH_STANDARDS[lift].label.toLowerCase()).join(' and a ')} (named exactly so) and the total shows here.`}</AppText>
      ) : !rows && body.error ? (
        <ReadFailedCard failure={body.error} title="Couldn’t load your weigh-ins" actionLabel="Retry weigh-ins" loading={body.refreshing} onRetry={retry} />
      ) : failed.length > 0 ? (
        <ReadFailedCard failure={historyFailure}
          title="Couldn’t read the history of every lift"
          message={`The history of ${failed.map((lift) => STRENGTH_STANDARDS[lift].label.toLowerCase()).join(' and ')} could not be read, so no total is shown. Try again.`}
          actionLabel="Retry big three total"
          onRetry={retry}
        />
      ) : !sex ? (
        <AppText tone="muted">The DOTS score needs to know which table to use, asked above.</AppText>
      ) : !rows || waiting.length > 0 ? (
        <Card>
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        </Card>
      ) : !latest ? (
        <AppText tone="muted">No point to show yet. A point needs a best estimate for all three lifts and a weigh-in in the 90 days before it.</AppText>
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
              <SpokenRow
                key={lift}
                label={STRENGTH_STANDARDS[lift].label}
                text={maxText(latest.bests[lift], latest.bestDays[lift], latest.day)}
                spoken={maxLabel(STRENGTH_STANDARDS[lift].label, latest.bests[lift], latest.bestDays[lift], latest.day)}
                labelProps={{ variant: 'label' }}
                textProps={{ variant: 'caption', style: { fontVariant: ['tabular-nums'] } }}
              />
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
        </>
      )}
      {BIG_THREE.map((lift) =>
        names[lift] ? (
          <HistoryReader
            key={`${lift}:${names[lift]}`}
            lift={lift}
            name={names[lift]!}
            gate={gate}
            token={token}
            onRead={(read) => setHistories((held) => ({ ...held, [lift]: read }))}
            onFail={(error) => {
              setHistoryFailure(error);
              setFailed((held) => (held.includes(lift) ? held : [...held, lift]));
            }}
          />
        ) : null,
      )}
    </Stack>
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
  onFail: (error: string) => void;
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
    else if (history.error) onFail(history.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.data, history.error, lift]);
  return null;
}
