import type { ReactNode } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { exerciseHistorySpec } from '../../workouts/data/models';
import { loadLabel } from '../../workouts/logging/preferences';
import type { LiftBest } from '../data/record-age';
import { notEnough } from '../data/not-enough';
import { HISTORY_SESSIONS, LADDER_MAX_REPS, RECENT_DAYS, filledRungs, recentCount, repLadder, rungLabel } from '../data/rep-records';
import { REPS_LOST_BASIS, repsLostSessions, sessionRow, summarise, summaryLine, summarySpoken } from '../data/reps-lost';
import type { TrialGate } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import { countLine, hasRecords, recordRows, volumeRecords, volumeText } from '../data/volume-records';
import { ReadFailedCard } from './ReadFailedCard';
import { SpokenRow } from './SpokenRow';
import { useRefreshOn } from './useRefreshOn';

const figures = { fontVariant: ['tabular-nums' as const] };
const right = { fontVariant: ['tabular-nums' as const], flexShrink: 1, textAlign: 'right' as const };

/**
 * The chosen lift's logged sets, read once: the best at each rep count, then "More on this lift" (best set, best
 * session by volume, most reps, and reps lost first to last set). `level` is drawn at the top of that card.
 */
export function LiftHistory({
  lift,
  unit,
  today,
  gate,
  refreshToken,
  level,
}: {
  lift: LiftBest;
  unit: 'kg' | 'lb';
  today: string;
  gate: TrialGate;
  refreshToken: number;
  level: ReactNode;
}) {
  const { theme } = useTheme();
  const history = useTrialResource(exerciseHistorySpec(lift.exerciseName), gate);
  useRefreshOn(refreshToken, history.refresh);
  const name = lift.label.toLowerCase();
  if (!history.data) {
    return (
      <>
        {history.error ? (
          <ReadFailedCard failure={history.error} title={`Couldn’t load ${name}`} actionLabel={`Retry ${name} history`} loading={history.refreshing} onRetry={history.refresh} />
        ) : (
          <Card>
            <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          </Card>
        )}
        {level ? <Card><AppText variant="heading">More on this lift</AppText>{level}</Card> : null}
      </>
    );
  }
  const rungs = repLadder(history.data.entries, today);
  const volume = volumeRecords(history.data.entries, today);
  const sessions = repsLostSessions(history.data.entries, today);
  const summary = summarise(sessions);
  return (
    <>
      <Card>
        <AppText variant="heading">Best at each rep count</AppText>
        {filledRungs(rungs).length === 0 ? (
          <AppText tone="muted">{`${notEnough('sets', 0, 1, `of ${name} at 1 to ${LADDER_MAX_REPS} reps`)}. Deload sessions are left out.`}</AppText>
        ) : (
          <>
            <AppText variant="caption" tone="muted">
              {recentCount(rungs) === 0
                ? `No rung was set in the last ${RECENT_DAYS} days.`
                : `${recentCount(rungs)} of ${filledRungs(rungs).length} rungs were set in the last ${RECENT_DAYS} days.`}
            </AppText>
            {rungs.map((rung) => {
              const weight = rung.weightKg === null ? null : loadLabel(rung.weightKg, unit);
              return (
                <SpokenRow
                  key={rung.reps}
                  label={rung.reps === 1 ? '1 rep' : `${rung.reps} reps`}
                  text={weight && rung.day ? `${weight} · ${formatDateDisplay(rung.day, 'short')}${rung.recent ? ' · new' : ''}` : '—'}
                  spoken={rungLabel(rung, weight)}
                  labelProps={{ variant: 'label' }}
                  textProps={{ variant: 'caption', tone: rung.recent ? 'text' : 'muted', style: right }}
                />
              );
            })}
            <AppText variant="caption" tone="muted">
              {`The heaviest weight lifted for exactly that many reps, from the latest ${HISTORY_SESSIONS} sessions of the lift. Deload sessions are left out. “New” means set in the last ${RECENT_DAYS} days.`}
            </AppText>
          </>
        )}
      </Card>
      <Card>
        <AppText variant="heading">More on this lift</AppText>
        {level}
        {hasRecords(volume) ? (
          <>
            <AppText variant="caption" tone="muted">{countLine(volume)}</AppText>
            {recordRows(lift.label, volume, { load: (kg) => loadLabel(kg, unit), volume: (kg) => volumeText(kg, unit) }).map((row) => (
              <SpokenRow key={row.key} label={row.label} text={row.text} spoken={row.spoken} labelProps={{ variant: 'label' }} textProps={{ variant: 'caption', style: right }} />
            ))}
            <AppText variant="caption" tone="muted">
              A session’s volume is the total the app stored for that lift. A set’s figure is its weight times its reps.
            </AppText>
          </>
        ) : (
          <AppText tone="muted">{`No logged set of ${name} to read yet. Deload sessions are left out.`}</AppText>
        )}
        <AppText variant="subheading">Reps lost, first set to last</AppText>
        {sessions.length === 0 ? (
          <AppText tone="muted">{`${notEnough('sessions', 0, 1, `of ${name}`)}. Deload sessions are left out.`}</AppText>
        ) : (
          <>
            <AppText variant="caption" tone="muted" accessible accessibilityLabel={summarySpoken(lift.label, summary)}>
              {summaryLine(summary)}
            </AppText>
            {sessions.map((session) => {
              const row = sessionRow(session, loadLabel(session.topKg, unit));
              return (
                <Stack key={session.key} direction="row" justify="space-between" gap="sm" accessible accessibilityLabel={row.spoken}>
                  <AppText variant="label">{formatDateDisplay(session.day, 'short')}</AppText>
                  <AppText variant="caption" style={right}>{row.text}</AppText>
                </Stack>
              );
            })}
            <AppText variant="caption" tone="muted" style={figures}>{REPS_LOST_BASIS}</AppText>
          </>
        )}
      </Card>
    </>
  );
}
