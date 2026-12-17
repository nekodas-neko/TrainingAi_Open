import { useEffect } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { noHrDataCopy } from '@trainingai/shared/health/hr-source-copy';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { raceRunsSpec } from '../data/race-trial';
import { liftsWithin } from '../data/shared-reads';
import { trainingLiftsSpec } from '../data/training-days';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { ZONES_NOTE, ZONE_DAYS, ZONE_WEEKS, zonesByDay, zonesByDaySpec } from '../data/zones-by-day';

/**
 * Trial: the average minutes in zones 1 to 2 and zones 3 to 5 on days you lifted, days you logged a run and every other
 * day, over the last 12 weeks. Reads the zone minutes the Time in Zones card reads, the lifting sessions and the runs
 * the other Trials read; nothing is saved or sent.
 */
export function ZonesByDayTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('zones-by-day', today);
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
  // Every kind of day needs its read: one that failed is a failed screen, never averages from fewer sources.
  const result =
    zones.data && lifts.data && runs.data
      ? zonesByDay(today, zones.data.days, liftsWithin(lifts.data.sessions, today, ZONE_DAYS), runs.data.activityLogs)
      : null;
  const reads = [zones, lifts, runs];
  const busy = reads.some((r) => r.loading);
  const refreshing = reads.some((r) => r.refreshing);
  const noHeartRate = !!result && !!zones.data && result.covered === 0;
  const shown = trialView({ gate, hasData: !!result, loading: busy, empty: noHeartRate });
  const refresh = () => reads.forEach((r) => r.refresh());
  const error = reads.find((r) => r.error)?.error ?? null;
  return (
    <PageLayout
      title="Zones by kind of day"
      subtitle={`Trial · last ${ZONE_WEEKS} weeks`}
      onBack={onBack}
      actions={
        gate === 'on' ? <StatusIndicator label="Zones by kind of day" busy={busy} error={result ? error : null} onRetry={refresh} /> : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !result ? (
            <StateCard
              error
              title="Couldn’t load your zone minutes"
              message="Check your connection and try again."
              action="Retry"
              loading={refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard
              title={`No zone minutes in the last ${ZONE_DAYS} days`}
              message={noHrDataCopy(zones.data?.hasHrSource, 'range')}
            />
          ) : (
            <>
              <AppText variant="caption" tone="muted">{result.coverage}</AppText>
              {result.rows.map((row) => (
                <Card key={row.kind} accessible accessibilityLabel={row.label}>
                  <AppText variant="label">{row.title}</AppText>
                  <AppText variant="caption" tone="muted">{`${row.days} ${row.days === 1 ? 'day' : 'days'}`}</AppText>
                  <AppText style={{ fontVariant: ['tabular-nums'] }}>{row.text}</AppText>
                </Card>
              ))}
              <AppText variant="caption" tone="muted">{ZONES_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
