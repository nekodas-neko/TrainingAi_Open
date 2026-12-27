import { PHOTO_VERSIONS_QUERY } from '@trainingai/shared/nutrition/food-photo';
import { formatCount } from '@trainingai/shared/format/number';
import { z } from 'zod';
import { isMarked } from '../../../core/sync/marked-answer.ts';
import { dayExerciseSchema, daySpec } from '../../workouts/data/models.ts';

const n = z
  .number()
  .finite()
  .nullish()
  .transform((value) => value ?? null);
const text = z
  .string()
  .nullish()
  .transform((value) => value ?? null);
// A Postgres `time` column comes back as "07:12:00"; every reader of a server activity, and every
// payload built from one (the activity editor, #3642), uses the "07:12" the activity schema takes.
const clockTime = text.transform((value) =>
  value !== null && /^\d{2}:\d{2}:\d{2}/.test(value) ? value.slice(0, 5) : value,
);
const numericFields = <T extends string>(keys: readonly T[]) =>
  Object.fromEntries(keys.map((key) => [key, n])) as Record<T, typeof n>;
export const bodySchema = z
  .object({
    date: z.string(),
    ...numericFields([
      'weightKg',
      'bodyFat',
      'bodyFatCorrected',
      'steps',
      'distanceKm',
      'calories',
      'protein',
      'carb',
      'fat',
      'waterMl',
      'restingHeartRate',
      'hrvMs',
      'spo2Pct',
      'waistCm',
      'chestCm',
      'armCm',
      'thighCm',
      'hipCm',
      'neckCm',
      'skeletalMusclePct',
      'fatFreeMassKg',
      'subcutaneousFatPct',
      'visceralFatIndex',
      'bodyWaterPct',
      'muscleMassKg',
      'boneMassKg',
      'proteinPct',
      'bmrKcal',
      'metabolicAge',
    ] as const),
    bodyFatIsCorrected: z.boolean().optional(),
    // #3095: today's device count when indoor (treadmill) steps were folded into `steps`. Not one of
    // the `numericFields`, which turn absent into null: absent has its own meaning here, that
    // `steps` already is the device's count.
    deviceSteps: z.number().finite().nullable().optional(),
    // #5238: whose count `steps` is, and the devices' own while a typed number is stored.
    stepsSource: z.string().nullable().optional(),
    stepsDevice: z.number().finite().nullable().optional(),
  })
  .passthrough();
export type BodyRow = z.infer<typeof bodySchema>;
export const bodySpec = (date: string) => ({
  path: '/api/body-metadata',
  schema: z.object({
    today: bodySchema.nullable(),
    recent: z.array(bodySchema),
    latestWeightKg: n,
    latestWeightDate: text,
    activeEnergyKcalToday: n,
    weightTrend: z
      .array(z.object({ date: z.string(), weightKg: z.number().finite() }))
      .nullish(),
    bodyFatCalibration: z.object({ offsetPct: n, pairCount: n }).passthrough().nullish(),
    weekToDate: z.object({ steps: n, calories: n, waterMl: n }).nullish(),
    // The reads the server could not make for this answer (#4517); present only then.
    degraded: z.array(z.string()).optional(),
  }),
  ttl: 300_000,
  partition: date,
  // Such an answer never replaces a good copy of the same day held for under half an hour.
  degraded(data: unknown) {
    return ((data as { degraded?: string[] }).degraded?.length ?? 0) > 0;
  },
});
export const bodyOverviewSpec = (date: string) => ({
  ...bodySpec(date),
  // #4481: `latest` asks for the newest value per metric, not the year of rows `1` returns.
  query: { overview: 'latest' },
  schema: bodySpec(date).schema.extend({
    measuredLatest: z
      .object({
        windowFrom: z.string(),
        window: z.array(bodySchema),
        older: z.record(z.string(), z.object({ value: z.number().finite(), date: z.string() })),
      })
      .nullish(),
  }),
  // Saved copies of this view for earlier days, and of the year-of-rows view this one replaced.
  sweep: [
    { path: '/api/body-metadata', query: { overview: 'latest' } },
    { path: '/api/body-metadata', query: { overview: '1' } },
  ],
});
// #2179: the weight series over `days` local days, for a screen that needs more than the shared
// 30-day trend (a vial's whole dosing period). The server caps `days` at 730.
export const bodyTrendSpec = (date: string, days: number) => ({
  ...bodySpec(date),
  query: { days: String(days) },
});
export type BodyData = z.infer<ReturnType<typeof bodySpec>['schema']>;
export const sleepSchema = z
  .object({
    id: z.string().optional(),
    date: z.string(),
    sleepStart: text,
    sleepEnd: text,
    manualSleepStart: text,
    phaseWindowStart: text,
    phaseWindowEnd: text,
    ...numericFields([
      'durationHours',
      'deepSleepHours',
      'remSleepHours',
      'lightSleepHours',
      'awakHours',
      'efficiency',
      'onsetLatencySec',
      'averageHrvMs',
      'avgHeartRate',
      'lowestHeartRate',
      'respiratoryRate',
    ] as const),
    // No `sleepScore` (#3011): a night's stored score could only be Oura's.
    sleepPhase5Min: text,
    manualEntry: z.boolean().optional(),
    /** #2265: when the owner marked the night partial; null or absent when not. */
    partialNightAt: text,
    /** #3075 stages 3-5, carried by the server's route: when sleep really began, and the generic recording fields. */
    onsetAt: text,
    finalWakeAt: text,
    /** #3600: the source says it did not record the whole night; `isPartialNight` counts it as partial. */
    recordingIncomplete: z.boolean().nullish(),
    sourceAlgorithmVersion: text,
    ...numericFields(['restlessMin', 'movementMeasuredMin'] as const),
    /** #4254: the night's HRV the HRV card shows (`body_metrics.hrv_ms`); `averageHrvMs` is the source's own average. */
    ...numericFields(['overnightHrvMs'] as const),
    provisional: z.boolean().optional(),
    localOnly: z.boolean().optional(),
    sourceLabel: text,
    stageCoverage: n,
    sources: z.array(z.object({ name: z.string(), bundleIdentifier: z.string() })).nullish(),
  })
  .passthrough();
export type SleepRow = z.infer<typeof sleepSchema>;
export const sleepSpec = (date: string) => ({
  path: '/api/sleep-sessions',
  query: { to: date },
  schema: z.array(sleepSchema),
  ttl: 300_000,
});
const contributors = z.record(z.string(), n).nullish();
export const batterySpec = (date: string) => ({
  path: '/api/body-battery',
  partition: date,
  ttl: 300_000,
  // #4548: an answer built while a read failed names it; a figure view, so the good copy is kept through
  // the person's own writes too (no `writeEndsHold`).
  degraded: isMarked,
  schema: z
    .object({
      current: z.number().finite(),
      label: z.string(),
      trend: z.enum(['charging', 'draining', 'steady']),
      anchor: z.number().finite(),
      anchorSource: z.enum(['readiness', 'sleep', 'default']),
      anchorProvisional: z.boolean(),
      charged: z.number().finite(),
      drained: z.number().finite(),
      hasData: z.boolean(),
      degraded: z.array(z.string()).optional(),
      series: z.array(z.object({ t: z.number().finite(), v: z.number().finite() })),
      confidence: z
        .object({ sufficient: z.boolean(), sampleCount: n, samplesPerHour: n })
        .passthrough()
        .optional(),
      stress: z
        .object({ current: n, highMinutes: n, extraDrained: n })
        .passthrough()
        .nullish(),
    })
    .passthrough(),
});
const stressSpan = z.object({ startMs: z.number().finite(), endMs: z.number().finite() });
export const stressSpec = (date: string) => ({
  path: '/api/body-battery/stress-day',
  query: { date },
  ttl: 300_000,
  schema: z.object({
    date: z.string(),
    throughMs: n,
    series: z.array(z.object({ t: z.number().finite(), level: z.number().min(-1).max(1) })),
    // #3939: what the levels are made from, and the moving / asleep spans for the strip. An older
    // server sends none of these.
    method: z.enum(['still_hr', 'ring_dhrv']).nullish(),
    moving: z.array(stressSpan).optional(),
    asleep: z.array(stressSpan).optional(),
  }),
});
export const readinessSpec = (date: string) => ({
  path: '/api/readiness-score',
  partition: date,
  ttl: 300_000,
  // #4548: as the battery view. "No row yet" is a null score, not a marked answer.
  degraded: isMarked,
  schema: z
    .object({
      degraded: z.array(z.string()).optional(),
      ...numericFields([
        'readinessDisplayScore',
        'sleepScore',
        'activityScore',
        'baselineHrv',
        'recentHrv',
        'restingHr',
        'restingHrLastNight',
        'restingHrBaseline',
        'hrCurrent',
        'hrMin',
        'hrAvg',
        'hrMax',
        'vo2Max',
        'vascularAge',
        'temperatureDeviation',
        'stressHigh',
        'recoveryHigh',
        'ownResilienceLevel',
        // #3644: the Rest Day card's bedtime, minutes from the day's local midnight.
        'recommendedBedtimeStart',
      ] as const),
      readinessContributors: contributors,
      sleepContributors: contributors,
      activityContributors: contributors,
      readinessCompositeContributors: z
        .record(
          z.string(),
          z.object({
            score: z.number().finite(),
            provisional: z.boolean(),
            gap: z.string().nullish(),
            scale: z.string().nullish(),
          }),
        )
        .nullish(),
      // #3667: the wake date of the night `sleepScore` scored.
      sleepScoreDate: text,
      // #4252: the wake date of the night the readiness inputs came from.
      nightDate: text,
      sleepScoreCoverage: z
        .object({
          ratio: z.number(),
          missing: z.array(z.string()),
          level: z.enum(['full', 'partial', 'low']),
        })
        .nullish(),
      limited: z.boolean().optional(),
      connectedSources: z.object({ ouraCloud: z.boolean().optional() }).passthrough().nullish(),
      isLowWearToday: z.boolean().optional(),
      inputsMissing: z.array(z.string()).optional(),
      illnessAdvisory: text,
      illnessFlag: text,
      // The health anomaly alerts read these two (#2843).
      label: text,
      hasSufficientData: z.boolean().optional(),
      illnessSuppression: n,
      earlyDeloadRecommended: z.boolean().optional(),
      earlyDeload: z
        .object({
          score: z.number(),
          acwr: z.number(),
          scoreThreshold: z.number(),
          acwrThreshold: z.number(),
        })
        .nullish(),
      ownResilienceBand: text,
      ownResilienceAsOf: text,
      ownResilienceConfidence: n,
      ownResilienceUnavailable: z
        .object({
          daysSeen: z.number(),
          daysMeetingCoverageGate: n,
          coverageGateMinutes: n,
          minValidDays: n,
          modelWindowDays: n,
        })
        .nullish(),
      cloudVitalsDate: text,
      vo2MaxDate: text,
      vascularAgeDate: text,
      availability: z
        .array(
          z
            .object({ metric: z.string(), state: z.string(), gap: z.unknown().nullish() })
            .passthrough(),
        )
        .optional(),
      activitySignals: z
        .object({
          ...numericFields([
            'steps',
            'activeCalories',
            'zoneMinutes',
            'moveHours',
            'sessions7d',
            'volume7dKg',
          ] as const),
        })
        .nullish(),
      activityGoals: z
        .object({
          ...numericFields([
            'stepGoal',
            'activeEnergyGoal',
            'zoneMinutesGoal',
            'moveHoursGoal',
            'strengthFreqGoal',
            'sessionVolumeGoalKg',
          ] as const),
        })
        .passthrough()
        .nullish(),
    })
    .passthrough(),
});
export const trendsSpec = (date: string) => ({
  path: '/api/health/trends',
  partition: date,
  ttl: 900_000,
  // The server names the reads it lost, treadmill steps among them (#4547): such an answer never
  // replaces a good copy of the same day held for under half an hour.
  degraded: isMarked,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    trends: z.array(
      z.object({
        date: z.string(),
        ...numericFields([
          'readinessScore',
          'readinessScoreCurrentScale',
          'sleepScore',
          'activityScore',
          'hrvMs',
          'rhrBpm',
          'hrr1Bpm',
          'wornHours',
          'sessionDurationMin',
          'workoutDensity',
          'proteinPerKg',
          'steps',
          'waterMl',
          'temperatureDeviation',
        ] as const),
      }),
    ),
  }),
});
export const hrSpec = (date: string) => ({
  path: '/api/oura/hr-day',
  query: { date },
  ttl: 300_000,
  schema: z
    .object({
      readings: z
        .array(z.object({ timestamp: z.string(), bpm: z.number().finite(), source: text }))
        .default([]),
      sleep: z
        .object({ startMin: z.number().finite(), endMin: z.number().finite() })
        .nullish(),
    })
    .passthrough(),
});
export type BlockTrendData = {
  status: 'ok' | 'not_enough_history';
  band: 'detraining' | 'steady' | 'building' | null;
  ratio: number | null;
  spanDays: number;
  points: { date: string; ratio: number }[];
};
const blockTrendSchema = z.object({
  status: z.enum(['ok', 'not_enough_history']),
  band: z.enum(['detraining', 'steady', 'building']).nullish(),
  ratio: n,
  spanDays: z.number().finite().catch(0),
  points: z
    .array(z.unknown())
    .catch([])
    .transform((raw) =>
      raw.flatMap((p) => {
        const r = z.object({ date: z.string(), ratio: z.number().finite() }).safeParse(p);
        return r.success ? [r.data] : [];
      }),
    ),
});
/** undefined: the payload has no block trend (old cache). null: present but unrecognised, so not shown. */
export function parseBlockTrend(raw: unknown): BlockTrendData | null | undefined {
  if (raw === undefined) return undefined;
  const r = blockTrendSchema.safeParse(raw);
  if (!r.success) return null;
  const { status, band, ratio, spanDays, points } = r.data;
  if (status === 'ok' && (band == null || ratio == null)) return null;
  return { status, band: band ?? null, ratio, spanDays, points };
}
export const loadSpec = {
  path: '/api/training-load',
  ttl: 300_000,
  schema: z.object({
    acwr: n,
    acuteLoad: n,
    chronicLoad: n,
    monotony: n,
    strain: n,
    interpretation: z.string(),
    baselineDaysRemaining: n,
    // Optional: payloads cached before the field shipped lack it. Since zod 4.4 a bare z.unknown()
    // key is required, so without .optional() such a payload fails the whole card (#3815).
    blockTrend: z.unknown().optional().transform(parseBlockTrend),
  }),
};
export const muscleSetsSpec = {
  path: '/api/weekly-muscle-sets',
  ttl: 300_000,
  schema: z.object({
    muscles: z.array(z.object({ muscle: z.string(), sets: z.number().finite(), target: n })),
    weekStart: z.string(),
    phase: z.object({ scale: n, dominant: text }).passthrough().optional(),
  }),
};
// The current app's weekly muscle card reads this when a muscle row is opened (#3964): six weeks
// of tonnage in kg per muscle, oldest first. Slow-moving, so it is kept for six hours as there.
export const muscleTonnageTrendSpec = {
  path: '/api/muscle-tonnage-trend',
  ttl: 21_600_000,
  schema: z.object({
    weekStarts: z.array(z.string()),
    muscles: z.record(z.string(), z.array(z.number().finite())),
  }),
};
export const recoverySpec = {
  path: '/api/muscle-recovery',
  ttl: 300_000,
  schema: z.object({
    muscles: z.array(z.object({ muscle: z.string(), pct: z.number().finite(), hoursAgo: n })),
  }),
};
export const energySpec = (date: string) => ({
  path: '/api/nutrition/energy-balance',
  query: { date },
  ttl: 300_000,
  // The server names the reads it could not make (#4497); such an answer never replaces a good one.
  degraded(data: unknown) {
    return ((data as { degraded?: string[] }).degraded?.length ?? 0) > 0;
  },
  schema: z
    .object({
      date: z.string(),
      degraded: z.array(z.string()).optional(),
      missingProfileFields: z.array(z.string()).default([]),
      maintenance: z
        .object({
          kcal: z.number().finite(),
          source: z.enum(['calibrated', 'formula']),
          confidence: z.string().nullable(),
          daysLogged: z.number(),
          daysInWindow: z.number(),
          weightRateKgPerWeek: n,
          gapMessage: text,
          doseCaveat: text,
        })
        .passthrough()
        .nullish(),
      target: z
        .object({ recommendedKcal: n, currentKcal: n, driftsFromRecommendation: z.boolean() })
        .nullish(),
      macroTargets: z
        .object({
          base: z.object({ proteinG: z.number(), carbsG: z.number(), fatG: z.number() }),
          scaled: z.object({ proteinG: z.number(), carbsG: z.number(), fatG: z.number() }),
          earnedKcal: z.number(),
        })
        .nullish(),
      activeBreakdown: z
        .object({
          workoutKcal: z.number().finite(),
          activityKcal: z.number().finite(),
          stepsKcal: z.number().finite(),
          workoutKcalBySession: z
            .array(
              z.object({
                id: z.string(),
                kcal: z.number().finite(),
                source: z.enum(['hr', 'met']),
              }),
            )
            .default([]),
        })
        .nullish(),
      balance: z
        .object({
          ...numericFields([
            'intakeKcal',
            'expenditureKcal',
            'remainingKcal',
            'activeKcal',
            'restingBaseKcal',
            'restingRateKcal',
            'netKcal',
            'budgetKcal',
          ] as const),
          zoneLabel: text,
          restingRateSource: text,
          restingRateMeasuredOn: text,
        })
        .passthrough()
        .nullable(),
    })
    .passthrough(),
});
export const correlationSpec = (view: string) => ({
  path: '/api/health-trends',
  query: { view },
  ttl: 900_000,
  // The 90-day energy balance names the reads it lost (#4532); such an answer never replaces a good
  // copy held for under half an hour, is read again soon, and is not trusted as fresh.
  degraded(data: unknown) {
    return ((data as { degraded?: string[] }).degraded?.length ?? 0) > 0;
  },
  schema: z
    .object({
      insight: z.string(),
      hasSufficientData: z.boolean(),
      // Set when the server chose not to stand behind a finding. Any non-empty value means the
      // phone shows the sentence and draws no chart; the reasons stay on the server.
      withheld: z.string().nullish(),
      // The reads the server could not make for this answer; present only then (#4532).
      degraded: z.array(z.string()).optional(),
      buckets: z.array(z.object({ label: z.string(), avg: n, count: z.number().finite() })),
      // Session effort is a bar per session (effort x minutes), not buckets.
      series: z
        .array(
          z
            .object({
              date: z.string(),
              sessionRpe: z.number().finite(),
              sessionLoad: z.number().finite(),
            })
            .passthrough(),
        )
        .optional(),
      // Rest discipline only: each logged set's prescribed and taken rest, for the plan-vs-actual
      // summary under the bars.
      restSets: z
        .array(
          z.object({
            plannedRestSec: z.number().finite().nullable(),
            restTimeSec: z.number().finite().nullable(),
          }),
        )
        .optional(),
    })
    .passthrough(),
});
export const goalsSpec = {
  path: '/api/user/goals',
  ttl: 300_000,
  schema: z
    .object({
      ...numericFields([
        'targetWeightKg',
        'targetBfPct',
        'waterGoalMl',
        'stepsGoal',
        'sleepGoalHours',
      ] as const),
    })
    .passthrough(),
};
export const progressSpec = {
  path: '/api/progress-summary',
  ttl: 300_000,
  schema: z.object({
    sleep: z.object({ lastNightHours: n, thisWeekHours: n }),
    workouts: z.object({
      todayComplete: z.boolean(),
      completedThisWeek: z.number(),
      scheduledThisWeek: z.number(),
    }),
    bodyBaseline: z.object({ weightKg: n, bodyFatPct: n }),
    weightRateKgPerWeek: n,
  }),
};
export const zoneSpec = (from: string, to: string) => ({
  path: '/api/zone-minutes',
  query: { from, to },
  ttl: 900_000,
  schema: z.object({
    profile: z
      .object({
        maxHr: z.number(),
        restingHr: z.number(),
        maxHrSource: text.optional(),
        restingHrSource: text.optional(),
      })
      .passthrough(),
    hasHrSource: z.boolean().nullish(),
    days: z.array(
      z.object({ day: z.string(), seconds: z.array(z.number().nonnegative()).length(5) }),
    ),
  }),
});
export const sleepCorrelationSpec = {
  path: '/api/sleep-performance-correlation',
  ttl: 900_000,
  schema: z.object({
    insight: z.string(),
    hasSufficientData: z.boolean(),
    withheld: z.string().nullish(),
    buckets: z.array(
      z.object({ label: z.string(), avgPctChange: z.number(), count: z.number() }),
    ),
  }),
};
// The current app's HR Recovery Profile card reads this same route; the bands and the month trend
// are computed on the server by the shared computeHrRecoveryProfile.
export const hrRecoveryProfileSpec = {
  path: '/api/health/hr-recovery-profile',
  ttl: 300_000,
  schema: z.object({
    bands: z.array(
      z.object({
        label: z.string(),
        n: z.number().finite(),
        medianRateBpmMin: n,
        recoveredPct: n,
        lowSignal: z.boolean(),
        bySource: z.record(z.string(), z.number().finite().optional()).default({}),
      }),
    ),
    informativeShare: n,
    trend: z
      .array(
        z.object({
          label: z.string(),
          points: z.array(z.object({ period: z.string(), medianRateBpmMin: n, n: z.number() })),
        }),
      )
      .default([]),
  }),
};
export const hrProfileSpec = {
  path: '/api/hr-profile',
  ttl: 86_400_000,
  schema: z
    .object({
      maxHr: n,
      restingHr: n,
      // The anchor for reachable targets (the walk band, test targets): the corroborated observed
      // max when there is one. Not the zone ceiling `maxHr` (#3649).
      targetAnchorMax: n,
      estimatedMax: n,
      workingMax: n,
      workingMaxSource: z.string(),
      observed: z
        .object({
          max: n,
          min: n,
          avg: n,
          isReliable: z.boolean(),
          highestPlausible: n,
          outOfBandRejected: n,
        })
        .passthrough(),
    })
    .passthrough(),
};
export const profileSpec = {
  path: '/api/user/profile',
  ttl: 3_600_000,
  schema: z
    .object({
      user: z
        .object({
          heightCm: n,
          sex: text,
          dateOfBirth: text,
          name: text,
          displayName: text,
          avatar: text,
          equippedTitle: text,
          activityLevel: text,
          fitnessGoal: text,
          lastGoalReviewAt: text,
        })
        .passthrough(),
    })
    .passthrough(),
};
export const weightsSpec = {
  path: '/api/weights-summary',
  ttl: 300_000,
  schema: z.object({
    phaseName: text,
    cycleLabel: text,
    exercises: z.array(
      z.object({
        exercise: z.string(),
        sessionName: z.string(),
        exerciseType: z.enum(['weighted', 'bodyweight']),
        ...numericFields([
          'weight',
          'estimated1rm',
          'previousEstimated1rm',
          'target80',
          'personalRecord1rm',
          'lastReps',
          'maxReps',
        ] as const),
        date: text,
      }),
    ),
  }),
};
export const activityHistorySpec = {
  path: '/api/activity-logs',
  query: { days: '30' },
  ttl: 300_000,
  schema: z.object({
    activityLogs: z.array(
      z
        .object({
          id: z.string(),
          date: z.string(),
          activityType: z.string(),
          durationMin: n,
          distanceKm: n,
          title: text,
          startTime: clockTime,
          notes: text,
          source: text,
          endTime: clockTime,
          cadenceSource: text,
          cadenceSpm: n,
          elevationLossM: n,
          paceSeries: z
            .array(z.object({ tSec: z.number().finite(), paceSec: z.number().finite() }))
            .nullish(),
          cadenceSeries: z
            .array(z.object({ tSec: z.number().finite(), spm: z.number().finite() }))
            .nullish(),
          splits: z
            .array(z.object({ km: z.number().finite(), paceSec: z.number().finite() }))
            .nullish(),
          elevationProfile: z
            .array(z.object({ distKm: z.number().finite(), eleM: z.number().finite() }))
            .nullish(),
          // The recorded route, as the current app's encoded polyline (#2845).
          routePolyline: z.string().nullish(),
          ...numericFields([
            'caloriesBurned',
            'avgPaceSecPerKm',
            'avgHr',
            'maxHr',
            'steps',
            'elevationGainM',
          ] as const),
        })
        .passthrough(),
    ),
  }),
};
export const movementSpec = (from: string, to: string) => ({
  path: '/api/muscle-sets',
  query: { from, to },
  ttl: 900_000,
  schema: z.object({
    muscles: z.array(z.object({ muscle: z.string(), sets: z.number().finite() })),
  }),
});
export const overviewSpec = {
  path: '/api/ai-periodization/program-overview',
  ttl: 300_000,
  schema: z
    .object({
      sessions: z.array(
        z
          .object({
            sessionId: z.string(),
            sessionName: z.string(),
            icon: z.string().nullish(),
            lastTrainedDaysAgo: n,
            state: z
              .object({
                phase: z.string().optional(),
                currentPhase: z.string().optional(),
                sessionsInPhase: n,
                baselineComplete: z.boolean().nullish(),
                cycle: n,
              })
              .passthrough()
              .nullish(),
          })
          .passthrough(),
      ),
    })
    .passthrough(),
};
export const healthDaySpec = daySpec;
export const healthDaySchema = z
  .object({
    date: z.string(),
    exercises: z.array(dayExerciseSchema),
    bodyMeta: bodySchema.omit({ date: true }).nullish(),
    sleep: sleepSchema
      .omit({ date: true })
      .transform((row) => ({
        ...row,
        awakHours: typeof row.awakeHours === 'number' ? row.awakeHours : row.awakHours,
      }))
      .nullish(),
    scores: z.object({ readiness: n, sleep: n, activity: n }).nullish(),
    hr: z
      .array(z.object({ minute: z.number().finite(), bpm: z.number().finite() }))
      .default([]),
    bodyTemp: z.object({ meanC: n, devC: n, source: z.string().nullish() }).nullish(),
    activityLogs: activityHistorySpec.schema.shape.activityLogs.default([]),
  })
  .passthrough();
const weekMetric = z
  .object({ week: n, priorWeek: n, byDay: z.array(z.object({ date: z.string(), value: n })) })
  .passthrough();
export const digestSpec = (week: string) => ({
  path: '/api/weekly-digest',
  partition: week,
  ttl: 3_600_000,
  degraded: isMarked,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    digest: z.string(),
    weekStart: z.string(),
    metrics: z
      .object({
        weekStart: z.string(),
        weekEnd: z.string(),
        training: z.object({
          sessions: z.number(),
          volumeKg: z.number(),
          volumeChangePct: n,
          priorVolumeKg: n,
          priorSessions: n,
          byDay: z.array(
            z.object({ date: z.string(), volumeKg: z.number(), sessions: z.number() }),
          ),
        }),
        muscleSets: z.array(z.object({ muscle: z.string(), sets: z.number() })),
        prs: z.array(
          z.object({ exerciseName: z.string(), description: z.string(), estimated1rm: z.number().optional() }),
        ),
        hrv: weekMetric,
        readiness: weekMetric,
        sleepScore: weekMetric,
        sleepHours: weekMetric,
        stressHighMinutes: weekMetric,
      })
      .passthrough()
      .optional(),
  }),
});
const monthPoint = z.object({
  ...numericFields(['restingHeartRate', 'steps', 'sessionVolumeKg', 'weightKg'] as const),
});
export const monthWindowSpec = (week: string) => ({
  path: '/api/weekly-review/month-window',
  query: { weekStart: week },
  ttl: 300_000,
  degraded: isMarked,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    weekStart: z.string(),
    weeks: z.array(monthPoint.extend({ weekStart: z.string() })),
    priorAverages: monthPoint,
  }),
});
export const foodTimelineSpec = (date: string) => ({
  path: '/api/nutrition/food-logs',
  // #4429. Only times and calories are read here, so the pictures are not sent.
  query: { date, ...PHOTO_VERSIONS_QUERY },
  ttl: 300_000,
  schema: z.array(z.object({ loggedAt: z.string(), calories: z.number().finite() })),
});
export const doseVitalsSpec = {
  path: '/api/health/dose-vitals',
  query: { days: '60' },
  ttl: 300_000,
  // #4580: the answer names a lost read (the ring-source switch lookup, #4548), and a marked one never
  // replaces a good copy held for under half an hour. The card lists the person's own dose log, which a
  // logged dose reaches only through a fresh read, so their write ends the hold (as `daySpec`).
  degraded: isMarked,
  writeEndsHold: true,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    effectLookbackDays: z.number().int(),
    doses: z.array(
      z.object({
        supplementName: z.string(),
        date: z.string(),
        amount: z.number().finite(),
        unit: text,
      }),
    ),
    nights: z.array(
      z.object({
        date: z.string(),
        restingHr: n,
        hrvMs: n,
        restingHrBaseline: n,
        hrvBaseline: n,
      }),
    ),
  }),
};
// The screens' body-fat rule lives in packages/shared; this is the same function under the local name.
export { displayBodyFat as displayFat } from '@trainingai/shared/health/body-fat-display';
export function latestMetric(rows: BodyRow[], field: keyof BodyRow) {
  return (
    [...rows]
      .sort((a, b) => b.date.localeCompare(a.date))
      .find((row) => typeof row[field] === 'number') ?? null
  );
}
export function metricValue(value: unknown, unit = '', decimals = 0) {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${formatCount(value, { decimals })}${unit ? ` ${unit}` : ''}`
    : '—';
}
