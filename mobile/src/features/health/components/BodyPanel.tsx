import { memo, useCallback, useState } from 'react';
import { latestDisplayedBodyFat } from '@trainingai/shared/health/body-fat-display';
import { bmiClassification } from '@trainingai/shared/health/bmi';
import { computeWeightRateKgPerWeek } from '@trainingai/shared/health/long-term-goal-progress';
import { toAestDay } from '@trainingai/shared/date-utils';
import { AppText, Disclosure, FeatureRow } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { bodyCardColors } from '../../../shared/theme/tokens';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useHealthBody, useHealthClock } from '../data/HealthDataProvider';
import { goalsSpec, latestMetric, profileSpec, progressSpec } from '../data/models';
import { HealthMetricCard } from './HealthMetricCard';
import { MuscleStatusCard } from './MuscleStatusCard';
import { MetricLogSheet, type LogMetric } from './MetricLogSheet';
import { MetricHistorySheet, type MetricKind } from './MetricHistorySheet';
import { HrDayCard } from './HrDayCard';
import type { HealthDetail } from '../screens/HealthDetailScreen';
import { PlanProgressEntry } from './PlanProgressEntry';
import { HrRecoveryProfileCard } from './HrRecoveryProfileCard';
import { TimeInZoneCard, SleepPerformanceCard } from './RecordedHealthCards';
import { useAppleImport } from '../HealthProvider';
import { BodySleepCard } from './BodySleepCard';
import { BodyFatCard, BodyWeightCard, WeightTrendCard } from './BodyWeightCards';
import { LeanMassCard, ScaleCompositionCard } from './BodyCompositionCards';
import { HeartTiles, HrvBaselineCard, TrainingLoadCard } from './BodyHeartCards';
import { EnergyBalanceCard, ProteinCard, RingCards, StepsCard, WaterCard } from './BodyActivityCards';
import { useNoHeartSource } from '../../home/data/useNoEnergySource';
import { NoHeartSourceCard } from './NoHeartSourceCard';
import { logSeedReading } from '@trainingai/shared/health/activity-steps';
import { knownDeviceSteps } from '@trainingai/shared/health/day-steps';

const NO_ROWS: never[] = [];
// Health Connect is named with the ring and strap: a watch's readings reach this chart through it.
const NO_HEART_RATE_TODAY =
  "No heart rate recorded yet today. Readings come from your ring, strap or Health Connect. You can't take one from this screen.";
function GroupTitle({ children }: { children: string }) {
  const { theme } = useTheme();
  return (
    <AppText variant="groupTitle" tone="muted" accessibilityRole="header" style={{ marginTop: theme.spacing.sm }}>
      {children}
    </AppText>
  );
}
function BodyPanelImpl({
  openDetail,
  openPlanProgress,
  openDevices,
}: {
  openDetail: (detail: HealthDetail) => void;
  openPlanProgress: () => void;
  openDevices: () => void;
}) {
  // Only the cached body, the waiting entries and the clock: a sync or refresh publish that changes
  // none of them does not render the panel (#4790).
  const body = useHealthBody();
  const { today: day, timezone } = useHealthClock();
  const imported = useAppleImport();
  const noSource = useNoHeartSource();
  const goals = useWorkoutResource(goalsSpec);
  const profile = useWorkoutResource(profileSpec);
  const progress = useWorkoutResource(progressSpec);
  const [log, setLog] = useState<LogMetric | null>(null);
  const [metric, setMetric] = useState<MetricKind | null>(null);
  // Stable, so the memoised cards below keep their render when the panel re-renders for another reason.
  const logWeight = useCallback(() => setLog('weightKg'), []);
  const openWeight = useCallback(() => setMetric('weightKg'), []);
  const logBodyFat = useCallback(() => setLog('bodyFat'), []);
  const openBodyFat = useCallback(() => setMetric('bodyFat'), []);
  const openWater = useCallback(() => setMetric('waterMl'), []);
  const logWater = useCallback(() => setLog('waterMl'), []);
  const openSteps = useCallback(() => setMetric('steps'), []);
  const logSteps = useCallback(() => setLog('steps'), []);
  const openHeartDetail = useCallback(() => openDetail('heart-rate'), [openDetail]);
  const rows = body?.recent ?? NO_ROWS;
  const today = body?.today;
  const weight = body?.latestWeightKg ?? latestMetric(rows, 'weightKg')?.weightKg ?? null;
  const weightDate = body?.latestWeightDate ?? latestMetric(rows, 'weightKg')?.date;
  const { value: fat, corrected: fatCorrected } = latestDisplayedBodyFat(rows);
  const { bmi, bmiLabel } = bmiClassification({
    weightKg: weight,
    heightCm: profile.data?.user.heightCm,
    bodyFatPct: fat,
    sex: profile.data?.user.sex,
  });
  const slope = computeWeightRateKgPerWeek(body?.weightTrend ?? rows);
  // #3095: the shared seed — body fat's raw reading, and steps' device count, never the
  // treadmill-inclusive figure a save would write back as a manual reading.
  const rawInitial = log && log !== 'waterMl' ? (logSeedReading(log, today) as number | null) : null;
  const targetWeightKg = goals.data?.targetWeightKg ?? null;
  const targetBfPct = goals.data?.targetBfPct ?? null;
  return (
    <>
      <GroupTitle>Training</GroupTitle>
      <MuscleStatusCard />
      <PlanProgressEntry onOpen={openPlanProgress} />
      <GroupTitle>Body</GroupTitle>
      <BodyWeightCard
        rows={rows}
        weightSeries={body?.weightTrend}
        today={day}
        weight={weight}
        weightDate={weightDate ?? undefined}
        targetWeightKg={targetWeightKg}
        startWeightKg={progress.data?.bodyBaseline.weightKg ?? null}
        weightRateKgPerWeek={progress.data?.weightRateKgPerWeek ?? null}
        onLog={logWeight}
        onOpen={openWeight}
      />
      <WeightTrendCard
        rows={rows}
        weightSeries={body?.weightTrend}
        today={day}
        slope={slope}
        weight={weight}
        fat={fat}
        baselineWeightKg={progress.data?.bodyBaseline.weightKg ?? null}
        baselineBodyFatPct={progress.data?.bodyBaseline.bodyFatPct ?? null}
        targetWeightKg={targetWeightKg}
        targetBfPct={targetBfPct}
      />
      <BodyFatCard
        rows={rows}
        targetBfPct={targetBfPct}
        startBfPct={progress.data?.bodyBaseline.bodyFatPct ?? null}
        calibration={body?.bodyFatCalibration}
        onOpen={openBodyFat}
        onLog={logBodyFat}
      />
      <LeanMassCard rows={rows} />
      <ScaleCompositionCard rows={rows} today={day} />
      <HealthMetricCard compact title="BMI" value={bmi} decimals={1} accent={bodyCardColors.bmi}>
        {bmiLabel && (
          <AppText variant="caption" tone="muted">
            {bmiLabel}
            {fat != null
              ? ` · via body fat %${fatCorrected ? ' (DEXA-calibrated)' : ''}`
              : ''}
          </AppText>
        )}
        <Disclosure title="About BMI">
          <AppText variant="caption" tone="muted">
            {fat != null
              ? `Category is based on your body fat %, which is more accurate for muscular builds. Standard BMI categories assume average body composition and classify muscle as excess weight.${fatCorrected ? ' That reading is your scale’s, corrected to your DEXA scan before the category is chosen.' : ''}`
              : 'Weight ÷ height². Standard categories assume average body composition. Log body fat % to get a category adjusted for muscle mass.'}
          </AppText>
        </Disclosure>
      </HealthMetricCard>
      <GroupTitle>Sleep</GroupTitle>
      <BodySleepCard openDetail={openDetail} />
      <SleepPerformanceCard />
      <GroupTitle>Heart & recovery</GroupTitle>
      {imported.completed?.hrv && (
        <HealthMetricCard
          title={`HRV · ${imported.completed.hrv.method}`}
          value={imported.completed.hrv.value}
          unit="ms"
          tone="recovery"
          caption={`${toAestDay(new Date(imported.completed.hrv.at), timezone)} · ${imported.completed.hrv.source}`}
        />
      )}
      {noSource ? (
        <NoHeartSourceCard onDevices={openDevices} />
      ) : (
        <>
          <HeartTiles rows={rows} onOpen={setMetric} onDetails={openHeartDetail} />
          <HrDayCard emptyText={NO_HEART_RATE_TODAY} />
        </>
      )}
      <HrvBaselineCard />
      <TrainingLoadCard hideEmpty={noSource} />
      {!noSource && <TimeInZoneCard />}
      <HrRecoveryProfileCard />
      <GroupTitle>Activity</GroupTitle>
      <EnergyBalanceCard />
      <HealthMetricCard
        compact
        title="Active burn"
        value={
          body?.activeEnergyKcalToday == null
            ? null
            : Math.round(body.activeEnergyKcalToday)
        }
        unit="kcal"
        accent={bodyCardColors.burned}
        caption="From cardio today"
      />
      <StepsCard
        steps={today?.steps ?? null}
        answered={body !== null}
        onOpen={openSteps}
        onLog={logSteps}
      />
      <HealthMetricCard
        compact
        title="Distance"
        value={today?.distanceKm ?? null}
        answered={body !== null}
        unit="km"
        decimals={1}
        tone="activity"
        onOpen={openSteps}
        openLabel="View steps history"
        caption="Today"
      />
      <GroupTitle>Intake</GroupTitle>
      <WaterCard
        waterMl={today?.waterMl ?? null}
        answered={body !== null}
        goalMl={goals.data?.waterGoalMl ?? null}
        onOpen={openWater}
        onLog={logWater}
      />
      <ProteinCard />
      <GroupTitle>Devices</GroupTitle>
      <RingCards openDetail={openDetail} />
      <FeatureRow
        title="Connected devices"
        subtitle="Oura account, heart-rate strap"
        onPress={openDevices}
      />
      {log && (
        <MetricLogSheet
          key={log}
          field={log}
          initial={rawInitial ?? null}
          deviceSteps={knownDeviceSteps(today)}
          onClose={() => setLog(null)}
        />
      )}
      {metric && <MetricHistorySheet key={metric} field={metric} onClose={() => setMetric(null)} />}
    </>
  );
}

export const BodyPanel = memo(BodyPanelImpl);
