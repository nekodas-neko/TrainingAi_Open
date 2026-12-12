import { z } from 'zod';
import { ActivityLogBody } from '@trainingai/shared/validation/activity-log';
import type { IconName } from '../../../shared/ui/Icon';
import { isMarked } from '../../../core/sync/marked-answer.ts';

export const activityTypeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.string(),
  isDistanceBased: z.boolean(),
});
export type ActivityType = z.infer<typeof activityTypeSchema>;
export const activityTypesSpec = {
  path: '/api/activity-types',
  ttl: 3_600_000,
  schema: z.object({ activityTypes: z.array(activityTypeSchema) }),
};
export const activityPayload = ActivityLogBody.safeExtend({ id: z.uuid() });
export type ActivityPayload = z.infer<typeof activityPayload>;
const number = z.number().finite();
const quota = z.object({
  hasHrSource: z.boolean().nullish(),
  zones: z.array(
    z.object({
      zoneId: number,
      targetMin: number,
      doneMin: number,
      remainingMin: number,
      pctComplete: number,
      status: z.enum(['open', 'complete', 'not-required']),
    }),
  ),
  trainingTargetMin: number,
  trainingDoneMin: number,
  trainingRemainingMin: number,
});
const walkKindAggregate = z
  .object({
    count: z.number(),
    avgHr: z.number().nullish(),
    avgPaceSecPerKm: z.number().nullish(),
    avgCadenceSpm: z.number().nullish(),
    avgDistanceKm: z.number().nullish(),
  })
  .passthrough();
/** The walker's past fast and slow blocks: the walk screen's history card, and the pacer's speed targets. */
export const walkSegmentStatsSpec = {
  path: '/api/guided-walk/segment-stats',
  ttl: 900000,
  // A lost read is named (#4547): such an answer never replaces a good copy held for under half an hour.
  degraded: isMarked,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    fast: walkKindAggregate,
    slow: walkKindAggregate,
  }),
};
const finiteOrNull = z.number().finite().nullish();
/** The Running screen's personal bests. A lost read is named (#4547): "no runs" must not replace real ones. */
export const runningBestsSpec = {
  path: '/api/running-bests',
  ttl: 900000,
  degraded: isMarked,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    totalRuns: z.number(),
    best1kSec: finiteOrNull,
    best5kSec: finiteOrNull,
    bestAvgPaceSecPerKm: finiteOrNull,
    longestDistanceKm: finiteOrNull,
  }),
};
/**
 * The Running screen's per-run-type averages. A record of objects, so it cannot carry a `degraded` key
 * (the parse would throw): a lost read is a retryable 503 instead (#4551), and there is nothing marked to hold.
 */
export const runTypeStatsSpec = {
  path: '/api/running-plan/run-type-stats',
  ttl: 900000,
  schema: z.record(
    z.string(),
    z.object({
      count: z.number(),
      avgPaceSecPerKm: finiteOrNull,
      avgDistanceKm: finiteOrNull,
      avgHr: finiteOrNull,
    }),
  ),
};
export const cardioWeekSpec = (today: string) => ({
  path: '/api/cardio-week',
  partition: today,
  ttl: 300_000,
  degraded: isMarked,
  schema: z.object({
    // The reads the server could not make for this answer; present only then (#4547).
    degraded: z.array(z.string()).optional(),
    heart: z.object({
      restingHr: number,
      avgHr: number.nullish(),
      maxHr: number.nullish(),
      restingHrDeltaBpm: number.nullish(),
      avgHrDeltaBpm: number.nullish(),
      maxHrDeltaBpm: number.nullish(),
      isReliable: z.boolean(),
      restingHrSource: z.string().optional(),
      maxHrSource: z.string().optional(),
    }),
    quota,
    dayQuota: quota,
    steps: z.object({ today: number, todayGoal: number, week: number, weekGoal: number }),
    hasRunningPlan: z.boolean(),
    trainedToday: z.boolean(),
  }),
});
export const cardioTrendsSpec = {
  path: '/api/cardio-trends',
  ttl: 900_000,
  degraded: isMarked,
  schema: z.object({
    degraded: z.array(z.string()).optional(),
    hasHrSource: z.boolean().nullish(),
    weeklyZoneStacks: z.array(
      z.object({ weekStart: z.string(), seconds: z.array(number).length(5) }),
    ),
    efficiencyCurve: z.array(
      z.object({ date: z.string(), avgHr: number, avgPaceSecPerKm: number }),
    ),
    cadenceTrend: z.array(z.object({ date: z.string(), cadenceSpm: number })),
  }),
};
export const baselinesSpec = {
  path: '/api/fitness-tests',
  ttl: 900_000,
  schema: z.object({
    fitnessTests: z.array(
      z.object({
        id: z.string(),
        date: z.string(),
        testType: z.string(),
        durationSec: number.nullish(),
        distanceM: number.nullish(),
        restingHr: number.nullish(),
        maxHr: number.nullish(),
        method: z.string().nullish(),
        notes: z.string().nullish(),
        vo2maxEst: number.nullish(),
        hrr1Bpm: number.nullish(),
      }),
    ),
  }),
};
export const runningPlanSpec = (today: string) => ({
  path: '/api/running-plan',
  partition: today,
  ttl: 300_000,
  // #4546: an answer built while a read failed carries `degraded`, so it never replaces a good copy of
  // today's run and is read again soon (the server stores nothing for the day from it).
  degraded(data: unknown) {
    return (data as { degraded?: boolean }).degraded === true;
  },
  schema: z.object({
    degraded: z.boolean().optional(),
    plan: z
      .object({
        id: z.string(),
        frameworkKey: z.string(),
        goalKind: z.string().optional(),
        // A running plan stores its fitness here; a walking plan (#3779) stores only its own state
        // under `walkingPlan`, which the screens read from the payload's `walking` block instead.
        // So a walking snapshot parses to null rather than failing the whole payload, and a running
        // one is still checked field by field.
        fitnessSnapshot: z
          .union([
            z.object({
              maxHr: number,
              restingHr: number,
              vo2max: number.nullable(),
              thresholdHr: number.nullable(),
              weeklyBaseMinutes: number,
              source: z.enum(['baseline', 'age-estimate']),
            }),
            z
              .object({ walkingPlan: z.object({ version: z.number() }).passthrough() })
              .passthrough()
              .transform(() => null),
            // A walking plan whose first state write hasn't landed yet stores `{}`: nothing to read.
            z.object({}).strict().transform(() => null),
          ])
          .nullish(),
      })
      .passthrough()
      .nullable(),
    // #4592: the snapshot today's prescription was worked out from (the person's current resting and max
    // heart rate), which the swipe cards use so they agree with it. Absent from an older server.
    fitness: z
      .object({
        maxHr: number,
        restingHr: number,
        vo2max: number.nullable(),
        thresholdHr: number.nullable(),
        weeklyBaseMinutes: number,
        source: z.enum(['baseline', 'age-estimate']),
      })
      .nullish()
      .catch(null),
    prescription: z
      .object({
        type: z.enum(['recovery', 'easy', 'long', 'tempo', 'interval']),
        durationMin: number.nullish(),
        distanceKm: number.nullish(),
        rationale: z.string(),
        targets: z.object({ zoneIds: z.array(number), hrLowBpm: number, hrHighBpm: number }),
      })
      .passthrough()
      .nullish(),
    gateAction: z.enum(['proceed', 'soften', 'rest']).optional(),
    gateReasons: z.array(z.string()).optional(),
    run: z
      .object({
        durationMin: number.nullish(),
        status: z.enum(['pending', 'completed', 'skipped']),
        targetZoneIds: z.array(number).optional(),
      })
      .passthrough()
      .nullish(),
    zoneTargets: z
      .object({
        totalMinutes: number,
        guidelineNote: z.string(),
        perZone: z.array(z.object({ zoneId: number, minutes: number })),
      })
      .optional(),
    goal: z.object({ label: z.string(), blurb: z.string() }).nullish(),
    // #3779: the walking plan's week, as the server settled it (`WalkingPlanView`). Only what the
    // screens draw is checked; a running plan has none.
    walking: z
      .object({
        targets: z
          .object({
            stepsPerDay: number,
            activeMinutesPerWeek: number,
            activeMinutesPerDay: number,
          })
          .passthrough(),
        week: z
          .object({
            from: z.string(),
            to: z.string(),
            stepsToday: number.nullable(),
            activeMinutes: number,
            activeMinutesBasis: z.enum(['heart_rate', 'cadence', 'speed', 'estimated']).nullable(),
            // Optional: an older server sends none, and the chip is then hidden.
            status: z
              .object({ key: z.string(), label: z.string() })
              .nullish(),
            days: z.array(
              z
                .object({
                  date: z.string(),
                  steps: number.nullable(),
                  stepsMet: z.boolean(),
                  activeMinutes: number,
                  minutesMet: z.boolean(),
                  done: z.boolean(),
                  excluded: z.enum(['rest', 'sick']).nullable(),
                  isToday: z.boolean(),
                })
                .passthrough(),
            ),
          })
          .passthrough(),
      })
      .passthrough()
      .nullish(),
    isPushSession: z.boolean().optional(),
    heartHealth: z
      .object({
        // The bpm where a minute starts to count (#4158); absent on an older payload.
        floorBpm: number.nullish(),
        days: z.array(
          z
            .object({
              date: z.string(),
              runId: z.string(),
              status: z.enum(['pending', 'completed', 'skipped']),
              creditedId: z.string().nullable(),
              activities: z.array(
                z.object({
                  id: z.string(),
                  title: z.string(),
                  activityType: z.string(),
                  durationMin: number.nullable(),
                  effortMin: number.nullable(),
                }),
              ),
              countedMin: number,
              met: z.boolean(),
              targetMin: number.nullish(),
              // Absent on a payload cached before the server sent it.
              outcome: z
                .enum(['counted', 'not-counted', 'nothing-logged', 'today'])
                .optional(),
            })
            .passthrough(),
        ),
      })
      .optional(),
  }),
});
export function activityIcon(icon: string): IconName {
  if (/Walk|Run|Sneaker|Stairs/.test(icon)) {
    return 'legs';
  }
  if (/Bike|Bicycle/.test(icon)) {
    return 'bike';
  }
  if (/Swim|Pool/.test(icon)) {
    return 'waves';
  }
  if (/Hike|Mountain|Ski|Snow/.test(icon)) {
    return 'mountain';
  }
  if (/Barbell/.test(icon)) {
    return 'workout';
  }
  if (/Heart/.test(icon)) {
    return 'cardio';
  }
  if (/Lightning/.test(icon)) {
    return 'power';
  }
  return 'activity';
}

// The calories an on-device activity shows while it is still pending or unreconciled: the figure the
// user typed, else the server's estimate for the same activity. An edit that changed the duration or
// distance drops the stale estimate (the server re-estimates when it lands). Never a bare null that
// hides a figure the server already holds (#2905).
export function overlayCalories(
  payload: { caloriesBurned?: number; durationMin?: number; distanceKm?: number },
  server?: {
    caloriesBurned: number | null;
    durationMin: number | null;
    distanceKm: number | null;
  },
): number | null {
  if (payload.caloriesBurned != null) {
    return payload.caloriesBurned;
  }
  if (
    server &&
    server.durationMin === (payload.durationMin ?? null) &&
    server.distanceKm === (payload.distanceKm ?? null)
  ) {
    return server.caloriesBurned;
  }
  return null;
}
