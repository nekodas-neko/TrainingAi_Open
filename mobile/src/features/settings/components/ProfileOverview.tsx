import { plural } from '@trainingai/shared/format/plural';
import { deviceHealthName } from '../../../integrations/device-health/platform';
import { useEffect } from 'react';
import { displayBodyFat } from '@trainingai/shared/health/body-fat-display';
import {
  shiftDateStr,
  formatDateDisplay,
  toAestDay,
  msToHHMMInTz,
} from '@trainingai/shared/date-utils';
import {
  sleepAverages,
  circularMeanMinutes,
  clockFromMinutes,
  type MetricRow,
  type ReadingGroup,
} from '@trainingai/shared/profile/measured-overview';
import { performanceGroups } from '@trainingai/shared/profile/performance-overview';
import { AppButton, AppText, Card, ListRow, Stack, BodyStatus } from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { overviewRowsByDate } from '../data/overview-rows';
import { bodyOverviewSpec, metricValue } from '../../health/data/models';
import { METRIC_GROUPS, readingGroups } from '@trainingai/shared/profile/measured-overview';
import { profileFigure } from '../data/profile';
import { useHealthData } from '../../health/data/HealthDataProvider';
import { useAppleImport } from '../../health/HealthProvider';
import { rmrSpec, dexaSpec } from '../../health/data/clinical';
import { baselinesSpec } from '../../activities/data/models';
import { useActivities } from '../../activities/data/ActivityProvider';
import { StrengthScreen } from '../../progress/StrengthScreen';
import { formatBreathingRate, formatHoursMinutes } from '@trainingai/shared/format/units'
import { isPartialNight } from '@trainingai/shared/health/partial-night'
export function ReadingCards({ groups }: { groups: ReadingGroup[] }) {
  return (
    <>
      {groups.map((group) => (
        <Card key={group.title}>
          <AppText variant="eyebrow" tone="muted">
            {group.title}
          </AppText>
          {group.readings.map((row) => (
            <Stack key={row.label} gap="xs">
              <Stack direction="row" justify="space-between">
                <AppText style={{ flex: 1 }}>{row.label}</AppText>
                <Stack gap="xs" align="flex-end">
                  <AppText variant="label">{row.value}</AppText>
                  <AppText variant="micro" tone="muted">
                    {formatDateDisplay(row.asOf, 'short')}
                  </AppText>
                </Stack>
              </Stack>
              {row.note && (
                <AppText variant="caption" tone="muted">
                  {row.note}
                </AppText>
              )}
            </Stack>
          ))}
        </Card>
      ))}
    </>
  );
}
export function ProfileOverview({
  openClinical,
  openBaselines,
}: {
  openClinical?: () => void;
  openBaselines?: () => void;
}) {
  const health = useHealthData(),
    apple = useAppleImport(),
    activities = useActivities();
  const history = useWorkoutResource(bodyOverviewSpec(health.today));
  useEffect(() => {
    void health.store?.refresh();
  }, [health.store, health.today]);
  const rmr = useWorkoutResource(rmrSpec),
    dexa = useWorkoutResource(dexaSpec),
    tests = useWorkoutResource(baselinesSpec);
  const rows = overviewRowsByDate(
    history.data?.measuredLatest,
    health.body?.recent ?? [],
    history.data?.recent ?? [],
  );
  const groups = readingGroups(
    [...rows.values()]
      .filter((x) => x.date >= shiftDateStr(health.today, -366))
      .map((x) => ({
        ...x,
        bodyFatPct: displayBodyFat(x),
      })) as unknown as MetricRow[],
    METRIC_GROUPS,
    profileFigure,
  );
  const hrv = apple.completed?.hrv;
  if (hrv)
    groups.push({
      title: deviceHealthName,
      readings: [
        {
          label: `HRV · ${hrv.method}`,
          value: metricValue(hrv.value, 'ms', 1),
          asOf: toAestDay(new Date(hrv.at), health.timezone),
        },
      ],
    });
  const nights = health.sleep.filter((x) => !x.provisional);
  const sleep = sleepAverages(nights);
  const bedtime = circularMeanMinutes(
    nights.filter((x) => !isPartialNight(x)).map((x) => x.onsetAt ?? x.sleepStart),
    (iso) => {
      const [h, m] = msToHHMMInTz(iso, health.timezone).split(':').map(Number);
      return h * 60 + m;
    },
  );
  const entries = new Map((tests.data?.fitnessTests ?? []).map((x) => [x.id, x]));
  for (const row of activities.tests)
    if (row.pending || !entries.has(row.payload.id)) entries.set(row.payload.id, row.payload);
  const performance = performanceGroups({
    fitnessTests: [...entries.values()],
    dexaScans: dexa.data?.scans,
    measuredRmr: rmr.data?.tests,
  });
  return (
    <>
      <AppText variant="subheading">What the app has recorded</AppText>
      <AppText variant="caption" tone="muted">
        The latest reading of each metric and when it was taken.
      </AppText>
      <BodyStatus
        label="Recorded readings"
        busy={history.refreshing}
        error={history.error}
        onRetry={history.refresh}
      />
      <ReadingCards groups={groups} />
      {history.data && history.data.measuredLatest == null && (
        <AppText variant="caption" tone="muted">
          Showing recent saved readings. Older history couldn’t be loaded.
        </AppText>
      )}
      <BodyStatus
        label="Sleep readings"
        busy={health.refreshing}
        error={health.sleepError}
        onRetry={health.refresh}
      />
      {sleep && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Sleep · average of {plural(sleep.nights, 'night', 'nights')}
          </AppText>
          {[
            [
              'Time asleep',
              sleep.durationHours == null ? null : formatHoursMinutes(sleep.durationHours * 60),
            ],
            ['Bedtime', bedtime == null ? null : clockFromMinutes(bedtime)],
            [
              'Efficiency',
              sleep.efficiency == null ? null : metricValue(sleep.efficiency, '%'),
            ],
            [
              'Lowest heart rate overnight',
              sleep.lowestHeartRate == null ? null : metricValue(sleep.lowestHeartRate, 'bpm'),
            ],
            [
              'Breathing rate',
              sleep.respiratoryRate == null ? null : formatBreathingRate(sleep.respiratoryRate),
            ],
          ]
            .filter(([, value]) => value != null)
            .map(([label, value]) => (
              <ListRow key={label!} title={label!} subtitle={value!} />
            ))}
        </Card>
      )}
      <AppText variant="subheading">Tests and scans</AppText>
      <BodyStatus
        label="Tests and scans"
        busy={rmr.refreshing || dexa.refreshing || tests.refreshing}
        error={rmr.error ?? dexa.error ?? tests.error}
        onRetry={() => {
          rmr.refresh();
          dexa.refresh();
          tests.refresh();
        }}
      />
      <ReadingCards groups={performance} />
      {openClinical && (
        <AppButton title="DEXA & RMR results" variant="ghost" onPress={openClinical} />
      )}
      {openBaselines && (
        <AppButton title="Fitness baselines" variant="ghost" onPress={openBaselines} />
      )}
      <AppText variant="subheading">Lifting</AppText>
      <StrengthScreen section="records" />
    </>
  );
}
