import { NextResponse } from "next/server";
import { withNoStore } from "@/lib/api/no-store";
import { z } from "zod";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { rateLimit } from "@/lib/rate-limit";
import { singleValuedQuery } from "@/lib/api/query-params";
import { logError } from "@/lib/observability/log-error";
import { reportServerError } from "@/lib/observability";
import { DEFAULT_TZ, todayInTz, shiftDateStr } from "@trainingai/shared/date-utils";
import { toCurrentReadinessScale } from "@trainingai/shared/health/readiness-scale";
import { readinessModelVersionOf } from "@trainingai/shared/health/readiness-decision-thresholds";
import { INSIGHT_WINDOW_DAYS } from "@trainingai/shared/health/behaviour-insights";
import type { IllnessContext } from "@trainingai/shared/types/day-checkin";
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
  /** The morning check-in's answers (1 = best … 5 = worst, as stored); null when there is no morning row that day.
   *  `touched` is true only when the person tapped the scale: an unedited prefill is not an answer. */
  perceivedRecovery: number | null;
  perceivedRecoveryTouched: boolean;
  sleepQualityFeel: number | null;
  sleepQualityFeelTouched: boolean;
  /** The morning context tag: 'sick' | 'alcohol' | 'poor_sleep'; null when none was ticked or there is no morning row. */
  illnessContext: IllnessContext | null;
  /** True when a morning check-in row exists that day, so a day with no row is never read as "no tag". */
  hasMorningCheckin: boolean;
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
 * readiness and sleep scores, plus the morning check-in answers (#4879) and the Data coverage counts (#4766).
 * Read-only, owner from the session. The window is local days counted back
 * from the user's today, so no instant and no `now − N×86400000` decides a boundary.
 */
async function handleGet(request: Request) {
  const person: { userId?: string } = {};
  try {
    return await read(request, person);
  } catch (err) {
    logError("[behaviour-days] failed:", err);
    reportServerError(err, { userId: person.userId, url: "/api/behaviour-days" });
    return fail("Could not read your days", 500);
  }
}

export const GET = withNoStore(handleGet);

async function read(request: Request, person: { userId?: string }) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return fail("Unauthorized", 401);
  person.userId = userId;
  if (!rateLimit(`${userId}:behaviour-days`, 20, 60_000)) {
    return fail("Too many requests", 429);
  }
  // A repeated key is refused, as the Trials routes do (#4891): `?days=7&days=30` is not read as 30.
  const params = singleValuedQuery(request);
  const parsed = params && Query.safeParse(params);
  if (!parsed?.success) return fail("Invalid days", 400);

  const tz = session.user?.timezone ?? DEFAULT_TZ;
  const today = todayInTz(tz);
  const from = shiftDateStr(today, -(parsed.data.days - 1));

  const repo = await getRepository();
  // #4648: one range read of live doses, whatever state each supplement is in now, so a deleted
  // supplement's past doses still count and no supplement is silently dropped. Bounded by the range.
  // #4766: the three counts Data coverage shows, over its own 30 days ending yesterday (`coverageWindow`).
  const span = coverageWindow(today);
  // The morning check-ins are read once, over the wider of the route's range and the coverage span, and each use
  // below takes its own days from that one list. The days need them, so a failed read is the route's 500 as before.
  const morningFrom = span.from < from ? span.from : from;
  // A failed coverage count never costs the Behaviour Trials their days: it answers null and is logged.
  const setCounts = repo.countRatedSetAndFeltDays(userId, span.from, span.to, tz).then(
    (sets) => sets,
    (error: unknown) => {
      logError("[behaviour-days] coverage counts", error);
      return null;
    },
  );
  const [checkins, mornings, derived, dosesTaken, sets] = await Promise.all([
    repo.listDayCheckins(userId, from, today, "evening"),
    repo.listDayCheckins(userId, morningFrom, today, "morning"),
    repo.getOuraDailyDerived(userId, from, today),
    repo.listSupplementDaysTakenInRange(userId, from, today),
    setCounts,
  ]);
  const coverage: InputCoverageCounts | null = sets && {
    ...span,
    morningCheckinDays: new Set(mornings.filter((c) => c.logDate >= span.from && c.logDate <= span.to).map((c) => c.logDate)).size,
    ratedSetDays: sets.ratedSetDays,
    feltDays: sets.feltDays,
  };

  const checkinByDate = new Map(checkins.map((c) => [c.logDate, c]));
  const morningByDate = new Map(mornings.map((c) => [c.logDate, c]));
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
    const morning = morningByDate.get(date);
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
      perceivedRecovery: morning?.perceivedRecovery ?? null,
      perceivedRecoveryTouched: morning?.perceivedRecoveryTouched === true,
      sleepQualityFeel: morning?.sleepQualityFeel ?? null,
      sleepQualityFeelTouched: morning?.sleepQualityFeelTouched === true,
      illnessContext: morning?.illnessContext ?? null,
      hasMorningCheckin: !!morning,
    });
  }
  return NextResponse.json({ days, coverage } satisfies BehaviourDaysResponse, { headers: NO_STORE });
}
