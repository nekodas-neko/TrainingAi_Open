import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec, type SleepRow } from '../../health/data/models';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { TrialOff } from '../components/TrialOff';
import { RECORD_DAYS, beforeRecords, hrvNightsSpec, rowKey, rowLabel, rowLines } from '../data/before-records';
import { countedReadSpec, liftingReadSpec } from '../data/shared-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { E1RM_GLOSS, HRV_GLOSS } from '../data/terms';

/**
 * Trial: each personal record of the last 90 days with what came before it: that night's sleep, that morning's HRV
 * against your usual, the day before's protein and the days since your last session. A list, so each row is one record.
 */
export function BeforeRecordsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('before-records', today);
  const records = useTrialResource(recordsSpec, gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const counted = useTrialResource(countedReadSpec(today), gate);
  const vitals = useTrialResource(hrvNightsSpec, gate);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const unitOfLift = useWeightUnitsByName();
  const others = [sleep, counted, vitals, lifts];
  // The records must be read. Any other read that failed is named in each row ("not read"), and the status line says so.
  const settled = !others.some((r) => r.loading && !r.data);
  const rows =
    records.data && settled
      ? beforeRecords(records.data.records, today, timezone, {
          nights: (sleep.data as SleepRow[] | null) ?? null,
          counted: counted.data ?? null,
          vitals: vitals.data?.nights ?? null,
          lifts: lifts.data?.sessions ?? null,
        })
      : null;
  const busy = records.loading || !settled;
  const shown = trialView({ gate, hasData: !!rows, loading: busy, empty: !!rows && rows.length === 0 });
  const refresh = () => {
    records.refresh();
    sleep.refresh();
    counted.refresh();
    vitals.refresh();
    lifts.refresh();
  };
  const refreshing = records.refreshing || others.some((r) => r.refreshing);
  return (
    <PageLayout
      title="Before your records"
      subtitle={`Trial · last ${RECORD_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Before your records"
            busy={busy}
            error={rows ? (records.error ?? sleep.error ?? counted.error ?? vitals.error ?? lifts.error) : null}
            onRetry={refresh}
          />
        ) : undefined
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
          ) : shown === 'failed' || !rows ? (
            <ReadFailedCard failure={[records.error, sleep.error, counted.error, vitals.error, lifts.error]}
              title="Couldn’t load your records"
              loading={records.refreshing}
              onRetry={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No record in the last 90 days" message="When you set a personal record, it shows here with what came before it." />
          ) : (
            <>
              {rows.map((row) => {
                const best = oneRmTextIn(row.oneRmKg, 'weighted', unitOfLift(row.exerciseName)) ?? '';
                return (
                  <Card key={rowKey(row)} accessible accessibilityLabel={rowLabel(row, best)}>
                    <AppText variant="heading">{row.exerciseName}</AppText>
                    <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                      {best} estimated one-rep max · {formatDateDisplay(row.day, 'short')} · 1 record
                    </AppText>
                    <Stack gap="xs">
                      {rowLines(row).map((line) => (
                        <AppText key={line}>{line}</AppText>
                      ))}
                    </Stack>
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">
                {`Each row is one record, so nothing is averaged. Sleep and food are read for the last 56 days. This shows what came before, not what causes it. Nothing in the app reads it. ${E1RM_GLOSS} ${HRV_GLOSS}`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
