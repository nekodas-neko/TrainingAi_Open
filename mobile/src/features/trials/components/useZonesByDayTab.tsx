import { useEffect } from 'react';
import { noHrDataCopy } from '@trainingai/shared/health/hr-source-copy';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { raceRunsSpec } from '../data/race-trial';
import { liftsWithin } from '../data/shared-reads';
import { trainingLiftsSpec } from '../data/training-days';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import { ZONES_NOTE, ZONE_DAYS, ZONE_WEEKS, zonesByDay, zonesByDaySpec } from '../data/zones-by-day';
import { FigureRow } from './FigureRow';
import type { MealsTab as OpenTab } from './meals-tab';
import { ReadFailedCard } from './ReadFailedCard';

/**
 * Zones, "By day": the average minutes in zones 1 to 2 and zones 3 to 5 on days you lifted, days you logged a run and
 * every other day, over the last 12 weeks. Reads the zone minutes, the lifting sessions and the runs, only while the
 * tab is open.
 */
export function useZonesByDayTab(gate: TrialGate, today: string): OpenTab {
  const { theme } = useTheme();
  const zoneSpec = zonesByDaySpec(today);
  const zones = useTrialResource(zoneSpec, gate);
  const resources = useWorkoutResources();
  // The zone minutes are held in memory only (never saved). Leaving the screen, or switching the Trial off, drops them,
  // so the next visit reads again and never paints the last visit's figures first. Declared after the read so its reader
  // is released before this runs, and synchronous (#4834).
  const { path: zonePath, query: zoneQuery } = zoneSpec;
  useEffect(() => () => resources?.dropUnread({ path: zonePath, query: zoneQuery }), [resources, zonePath, zoneQuery.from, zoneQuery.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const lifts = useTrialResource(trainingLiftsSpec, gate);
  const runs = useTrialResource(raceRunsSpec, gate);
  // Every kind of day needs its read: one that failed is a failed tab, never averages from fewer sources.
  const result =
    zones.data && lifts.data && runs.data
      ? zonesByDay(today, zones.data.days, liftsWithin(lifts.data.sessions, today, ZONE_DAYS), runs.data.activityLogs)
      : null;
  const reads = [zones, lifts, runs];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const refresh = () => reads.forEach((r) => r.refresh());
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: !!result && result.covered === 0 });
  return {
    subtitle: `Trial · last ${ZONE_WEEKS} weeks`,
    busy,
    error: result ? (reads.find((r) => r.error)?.error ?? null) : null,
    refreshing,
    refresh,
    body: () =>
      shown === 'loading' ? (
        <Card>
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        </Card>
      ) : !result ? (
        <ReadFailedCard failure={reads.map((read) => read.error)} title="Couldn’t load your zone minutes" loading={refreshing} onRetry={refresh} />
      ) : shown === 'empty' ? (
        <AppText tone="muted">{`No zone minutes in the last ${ZONE_DAYS} days. ${noHrDataCopy(zones.data?.hasHrSource, 'range')}`}</AppText>
      ) : (
        <>
          <AppText variant="caption" tone="muted">{result.coverage}</AppText>
          <Card>
            <Stack gap="md">
              {result.rows.map((row) => (
                <FigureRow key={row.kind} title={row.title} lines={[`${row.days} ${row.days === 1 ? 'day' : 'days'}`, row.text]} label={row.label} />
              ))}
            </Stack>
          </Card>
          <AppText variant="caption" tone="muted">{ZONES_NOTE}</AppText>
        </>
      ),
  };
}
