import { plural } from '@trainingai/shared/format/plural';
import { formatMs } from '@trainingai/shared/format/units';
import { AppText, Disclosure, LineChart, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { formatDuration } from '../../../shared/hooks/useClock';
import {
  aggregateHrRecoveryByExercise,
  formatRecoveryRate,
} from '@trainingai/shared/health/hr-recovery-by-exercise';
import { workoutHrSpec } from '../data/models';
import {
  exercisesWithoutRest,
  REST_NOT_MEASURED,
  setHrLine,
  sparseWorkoutHrNote,
  workoutHrFiguresShown,
} from '../data/hr-rest';
import { ResourceCard } from './ResourceCard';
import type { WorkoutRecord } from '../logging/workout';

export function WorkoutHrRecovery({ workout }: { workout: WorkoutRecord }) {
  const { theme } = useTheme();
  return (
    <ResourceCard
      title="HR recovery"
      spec={workoutHrSpec(workout.id)}
      disabled={workout.pending.length > 0}
    >
      {(data) => {
        if (!data.ready) {
          return (
            <AppText variant="caption" tone="muted">
              Recorded HR is still being prepared. Try again shortly.
            </AppText>
          );
        }
        const origin = new Date(data.startedAt ?? workout.startedAt).getTime();
        const readings = data.readings
          .slice()
          .sort((x, y) => Date.parse(x.timestamp) - Date.parse(y.timestamp));
        const points = readings.flatMap((x, index) => {
          const at = Date.parse(x.timestamp);
          if (!Number.isFinite(at)) {
            return [];
          }
          const point = {
            label: `${formatDuration((at - origin) / 1000)} · bpm`,
            x: (at - origin) / 1000,
            value: x.bpm as number | null,
          };
          const previous = readings[index - 1];
          return previous && at - Date.parse(previous.timestamp) > 5000
            ? [{ ...point, value: null }, point]
            : [point];
        });
        const bands = data.setStats.flatMap((x) =>
          x.setStartMs === null || x.setEndMs === null
            ? []
            : [
                {
                  from: (x.setStartMs - origin) / 1000,
                  to: (x.setEndMs - origin) / 1000,
                  label: `${x.exerciseName}, set ${x.setNumber}`,
                  color: theme.colors.brand,
                },
              ],
        );
        const sparse = sparseWorkoutHrNote(data.hrDense, readings.length, data.setStats);
        return (
          <Stack>
            <AppText variant="caption" tone="muted">
              Recorded cardiovascular observations. They do not establish muscular
              readiness or when you should start.
            </AppText>
            <AppText variant="finePrint" tone="muted">
              Source: {data.summary?.source ?? 'not supplied'} ·{' '}
              {data.summary?.fromSnapshot
                ? 'saved summary; full trace unavailable'
                : `${readings.length} recorded readings`}
            </AppText>
            {data.summary && workoutHrFiguresShown(data.summary.readingsCount) && (
              <AppText variant="caption">
                Mean {data.summary.avgBpm ?? '—'} bpm · Peak {data.summary.peakBpm ?? '—'}{' '}
                bpm
                {data.workoutHrvMs == null
                  ? ''
                  : ` · Rest HRV ${formatMs(data.workoutHrvMs)}`}
              </AppText>
            )}
            {points.length > 0 ? (
              <LineChart
                label="Recorded workout heart rate"
                unit="bpm"
                points={points}
                bands={bands}
                interactive
                tone="heart"
              />
            ) : (
              <AppText variant="caption" tone="muted">
                No recorded HR trace is available for this workout.
              </AppText>
            )}
            {sparse && (
              <AppText variant="caption" tone="muted">
                {sparse}
              </AppText>
            )}
            {aggregateHrRecoveryByExercise(data.setStats).map((x) => (
              <AppText key={x.exerciseName} variant="caption">
                {x.exerciseName} · {formatRecoveryRate(x.medianHrr1)} · {x.sampleCount}/
                {plural(x.totalSets, 'set', 'sets')} measured
              </AppText>
            ))}
            {(sparse ? [] : exercisesWithoutRest(data.setStats)).map((name) => (
              <AppText key={name} variant="caption" tone="muted">
                {name} · {REST_NOT_MEASURED}
              </AppText>
            ))}
            {data.setStats.map((x, index) => {
              const line = setHrLine(data.hrDense, x, readings.length);
              return (
                <Disclosure key={index} title={`${x.exerciseName} · set ${x.setNumber}`}>
                  {line.kind === 'figures' && <AppText variant="caption">{line.text}</AppText>}
                  {line.kind === 'note' && (
                    <AppText variant="caption" tone="muted">
                      {line.text}
                    </AppText>
                  )}
                  {line.kind === 'figures' && x.hrr1 === null && (
                    <AppText variant="finePrint" tone="muted">
                      {REST_NOT_MEASURED}
                    </AppText>
                  )}
                  <AppText variant="micro" tone="muted">
                    {x.setStartMs === null
                      ? 'Start time unavailable'
                      : `Start ${formatDuration((x.setStartMs - origin) / 1000)}`}{' '}
                    ·{' '}
                    {x.setEndMs === null
                      ? 'End time unavailable'
                      : `End ${formatDuration((x.setEndMs - origin) / 1000)}`}
                    . Set shading identifies effort, including superset partners. Gaps stay
                    disconnected.
                  </AppText>
                </Disclosure>
              );
            })}
          </Stack>
        );
      }}
    </ResourceCard>
  );
}
