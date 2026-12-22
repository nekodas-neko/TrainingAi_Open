import { z } from 'zod';
import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';

/**
 * The reads several Trials share (#4792). Each endpoint is asked for once, over the widest window any Trial
 * needs, and each Trial cuts its own window from the rows with `liftsWithin` / `countedWithin`. One spec means one
 * request and one saved copy however many of those Trials are opened. The routes answer these windows within
 * their own limits: lifting sessions up to 400 days, counted days 7 to 56.
 */

/** The widest lifting window a Trial uses (Readiness and lifts, When do I train best). */
export const LIFTING_READ_DAYS = 180;

/** `/api/trials/lifting-sessions` over the widest window. Held in memory, never saved on the phone. */
export const liftingReadSpec = {
  path: '/api/trials/lifting-sessions',
  query: { days: String(LIFTING_READ_DAYS) },
  ttl: 300_000,
  cache: () => false,
  schema: z.object({
    sessions: z.array(
      z.object({
        startedAt: z.string(),
        /** When the session was finished (#4804); an older server sends none. */
        endedAt: z.string().nullish(),
        /** The program session this workout was, by id (#4816); an older server sends none, and null once that session is gone. */
        sessionId: z.string().nullish(),
        /** Whole seconds the workout was paused (#4816); an older server sends none. */
        pausedSec: z.number().finite().nullish(),
        date: z.string(),
        readiness: z.number().finite().nullable(),
        strengthPct: z.number().finite().nullable(),
        avgSetHr: z.number().finite().nullable(),
      }),
    ),
  }),
};
export type LiftingSession = z.infer<typeof liftingReadSpec.schema>['sessions'][number];

/** The sessions on the last `days` days ending today: the rows the route returns when asked for `days`. */
export function liftsWithin<T extends { date: string }>(sessions: readonly T[], today: string, days: number): T[] {
  const from = shiftDateStr(today, -days);
  return sessions.filter((s) => {
    const date = normalizeDateParamIso(s.date);
    return !!date && date >= from;
  });
}

/** The widest counted-days window (the route's limit). */
export const COUNTED_READ_DAYS = 56;

/** `/api/nutrition/counted-days` over the widest window, one saved copy per local day. */
export const countedSchema = z.array(
  z
    .object({
      date: z.string(),
      isToday: z.boolean(),
      calories: z.number().finite().nullable(),
      proteinG: z.number().finite().nullable(),
      foodLoggingComplete: z.boolean(),
    })
    .passthrough(),
);
export const countedReadSpec = (today: string) => ({
  path: '/api/nutrition/counted-days',
  query: { days: String(COUNTED_READ_DAYS) },
  partition: today,
  ttl: 300_000,
  schema: countedSchema,
});
export type CountedRow = z.infer<ReturnType<typeof countedReadSpec>['schema']>[number];

/** The last `days` days ending yesterday, plus today's row: what the route returns when asked for `days`. */
export function countedWithin<T extends { date: string }>(rows: readonly T[], today: string, days: number): T[] {
  const from = shiftDateStr(today, -days);
  return rows.filter((r) => {
    const date = normalizeDateParamIso(r.date);
    return !!date && date >= from;
  });
}

/**
 * The saved views of the counted-days read: today's copies of the 56-day read and any 14-day copy an earlier
 * version left on the phone. Every Trial that reads it lists this same view, so it goes with the last of them.
 */
export const countedDaysView = () => ({
  path: '/api/nutrition/counted-days',
  queryMatches: (query: Record<string, string>) => query.days === String(COUNTED_READ_DAYS) || query.days === '14',
  matchName: 'counted-days-current-or-14',
});
