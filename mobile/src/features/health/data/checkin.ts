import { z } from 'zod';
import {
  DayCheckinScalesSchema,
  DayCheckinExtrasSchema,
  applyDayCheckin,
} from '@trainingai/shared/validation/day-checkin';
/** Today's row as it will read once the queued saves have gone, oldest first (#5104). */
export function overlayCheckin(
  base: unknown,
  queued: readonly { payload: Record<string, unknown> }[],
): Record<string, unknown> | null {
  return queued.reduce<Record<string, unknown> | null>(
    (row, operation) => applyDayCheckin(row, operation.payload),
    (base ?? null) as Record<string, unknown> | null,
  );
}
export const morningSchema = DayCheckinScalesSchema.merge(DayCheckinExtrasSchema)
  .extend({ phase: z.literal('morning') })
  .strict();
export const checkinSchema = DayCheckinScalesSchema.merge(
  DayCheckinExtrasSchema.omit({ vsQuestion: true }),
)
  .extend({ vsQuestion: z.union([z.literal(1), z.literal(2)]).nullish() })
  .passthrough();
export const checkinSpec = (date: string) => ({
  path: '/api/day-checkin',
  query: { date, phase: 'morning' },
  ttl: 300_000,
  schema: checkinSchema.nullable(),
});
const n = z.number().finite().nullable();
export const verdictSpec = (date: string) => ({
  path: '/api/sleep-verdict',
  query: { date },
  ttl: 300_000,
  schema: z.object({
    verdict: z
      .object({
        date: z.string(),
        verdict: z.enum(['poor', 'normal', 'good']),
        triggered: z.array(z.enum(['duration', 'onset', 'efficiency'])),
        components: z.object({ durationHours: n, onsetMinutes: n, efficiency: n }),
        bands: z
          .object({
            durationLow: n,
            durationHigh: n,
            onsetLow: n,
            onsetHigh: n,
            efficiencyLow: n,
            efficiencyHigh: n,
          })
          .passthrough(),
        baselineNights: z.number(),
        modelVersion: z.number(),
        responseState: z.enum(['none', 'acknowledged', 'corrected']),
      })
      .nullable(),
  }),
});
export const readinessVerdictSpec = (date: string) => ({
  path: '/api/readiness-verdict',
  query: { date },
  ttl: 300_000,
  schema: z.object({
    verdict: z
      .object({
        date: z.string(),
        verdict: z.enum(['poor', 'normal', 'good']),
        score: z.number().finite(),
        band: z.object({ median: z.number(), low: z.number(), high: z.number() }),
        baselineDays: z.number(),
        modelVersion: z.number(),
        responseState: z.enum(['none', 'rated', 'dismissed']),
      })
      .passthrough()
      .nullable(),
  }).passthrough(),
});

