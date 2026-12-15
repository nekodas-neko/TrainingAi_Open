import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { rateLimit } from "@/lib/rate-limit";
import { logError } from "@/lib/observability/log-error";
import { DEFAULT_TZ, todayInTz, shiftDateStr } from "@trainingai/shared/date-utils";
import { toCurrentReadinessScale } from "@trainingai/shared/health/readiness-scale";
import { readinessModelVersionOf } from "@trainingai/shared/health/readiness-decision-thresholds";
import { INSIGHT_WINDOW_DAYS } from "@trainingai/shared/health/behaviour-insights";
import { coverageWindow, type InputCoverageCounts } from "@trainingai/shared/health/input-coverage";

const Query = z.object({
  days: z.coerce.number().int().min(1).max(INSIGHT_WINDOW_DAYS).default(INSIGHT_WINDOW_DAYS),
});  // unknown keys are ignored: a cache-busting or tracing parameter must not 400

export interface BehaviourDay {
  date: string; // yyyy-MM-dd, the user's local day
  /** The evening check-in's answers, 1 to 5 as logged; null when not answered that day. */
  lateHeavyMeal: number | null;
  hydration: number | null;
  barelyMoved: number | null;
  /** How many supplements have a live log that day; 0 when none (not a missing day). */
  supplementsTaken: number;
  /** The persisted daily scores, readiness on the current scale; null when the day has none. */
  readinessScore: number | null;
  sleepScore: number | null;
}
export interface BehaviourDaysResponse {
  /** One row per local day, oldest first, the last being today. */
  days: BehaviourDay[];
  /** #4766: counts of local days with each input over the 30 days ending yesterday, for Data coverage. Never a
   *  value. Null when those counts could not be read: the days above still answer, as they did before. */
  coverage: InputCoverageCounts | null;
}

// Every answer, errors included, is the user's own and is never stored by a shared cache.
const NO_STORE = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: NO_STORE });

/**
 * #4616 — the last N local days of what the Behaviour insights and Self-experiment trials compare that
 * no other read gives over a long range: evening check-in answers, supplements taken, and the
 * readiness and sleep scores. Read-only, owner from the session. The window is local days counted back
 * from the user's today, so no instant and no `now − N×86400000` decides a boundary.
 */
export async function GET(request: Request) {
  try {
    return await read(request);
  } catch (err) {
    logError("[behaviour-days] failed:", err);
    return fail("Could not read your days", 500);
  }
}

async function read(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return fail("Unauthorized", 401);
  if (!rateLimit(`${userId}:behaviour-days`, 20, 60_000)) {
    return fail("Too many requests", 429);
  }
  const parsed = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return fail("Invalid days", 400);

  const tz = session.user?.timezone ?? DEFAULT_TZ;
  const today = todayInTz(tz);
  const from = shiftDateStr(today, -(parsed.data.days - 1));

  const repo = await getRepository();
  // #4648: one range read of live doses, whatever state each supplement is in now, so a deleted
  // supplement's past doses still count and no supplement is silently dropped. Bounded by the range.
  // #4766: the three counts Data coverage shows, over its own 30 days ending yesterday (`coverageWindow`).
  const span = coverageWindow(today);
  // A failed coverage read never costs the Behaviour Trials their days: it answers null and is logged.
  const coverageRead = Promise.all([
    repo.listDayCheckins(userId, span.from, span.to, "morning"),
    repo.countRatedSetAndFeltDays(userId, span.from, span.to, tz),
  ]).then(
    ([morning, sets]): InputCoverageCounts => ({
      ...span,
      morningCheckinDays: new Set(morning.map((c) => c.logDate)).size,
      ratedSetDays: sets.ratedSetDays,
      feltDays: sets.feltDays,
    }),
    (error: unknown) => {
      logError("[behaviour-days] coverage counts", error);
      return null;
    },
  );
  const [checkins, derived, dosesTaken, coverage] = await Promise.all([
    repo.listDayCheckins(userId, from, today, "evening"),
    repo.getOuraDailyDerived(userId, from, today),
    repo.listSupplementDaysTakenInRange(userId, from, today),
    coverageRead,
  ]);

  const checkinByDate = new Map(checkins.map((c) => [c.logDate, c]));
  const derivedByDate = new Map(derived.map((r) => [r.day, r]));
  // A supplement counts once a day however many doses were logged; a deleted log is no dose.
  const takenByDate = new Map<string, Set<string>>();
  for (const { supplementId, logDate } of dosesTaken) {
    const set = takenByDate.get(logDate) ?? new Set<string>();
    set.add(supplementId);
    takenByDate.set(logDate, set);
  }

  const days: BehaviourDay[] = [];
  for (let i = parsed.data.days - 1; i >= 0; i--) {
    const date = shiftDateStr(today, -i);
    const checkin = checkinByDate.get(date);
    const score = derivedByDate.get(date);
    days.push({
      date,
      lateHeavyMeal: checkin?.lateHeavyMeal ?? null,
      hydration: checkin?.hydration ?? null,
      barelyMoved: checkin?.barelyMoved ?? null,
      supplementsTaken: takenByDate.get(date)?.size ?? 0,
      // The same conversion the health trends read applies, so a window spanning a scale change does not move.
      readinessScore: score
        ? toCurrentReadinessScale(score.readinessScore, readinessModelVersionOf(score.modelVersions), score.readinessContributors)
        : null,
      sleepScore: score?.sleepScore ?? null,
    });
  }
  return NextResponse.json({ days, coverage } satisfies BehaviourDaysResponse, { headers: NO_STORE });
}
