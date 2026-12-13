import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { rateLimit } from "@/lib/rate-limit";
import { DEFAULT_TZ, todayInTz, shiftDateStr } from "@trainingai/shared/date-utils";
import { toCurrentReadinessScale } from "@trainingai/shared/health/readiness-scale";
import { readinessModelVersionOf } from "@trainingai/shared/health/readiness-decision-thresholds";
import { INSIGHT_WINDOW_DAYS } from "@trainingai/shared/health/behaviour-insights";

/** The most supplements one read goes through; a person keeps a handful. */
const MAX_SUPPLEMENTS = 40;

const Query = z.object({
  days: z.coerce.number().int().min(1).max(INSIGHT_WINDOW_DAYS).default(INSIGHT_WINDOW_DAYS),
}).strict();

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
}

/**
 * #4616 — the last N local days of what the Behaviour insights and Self-experiment trials compare that
 * no other read gives over a long range: evening check-in answers, supplements taken, and the
 * readiness and sleep scores. Read-only, owner from the session. The window is local days counted back
 * from the user's today, so no instant and no `now − N×86400000` decides a boundary.
 */
export async function GET(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!rateLimit(`${userId}:behaviour-days`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const parsed = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Invalid days" }, { status: 400 });

  const tz = session.user?.timezone ?? DEFAULT_TZ;
  const today = todayInTz(tz);
  const from = shiftDateStr(today, -(parsed.data.days - 1));

  const repo = await getRepository();
  const supplements = (await repo.listSupplements(userId, today)).slice(0, MAX_SUPPLEMENTS);
  const [checkins, derived, supplementLogs] = await Promise.all([
    repo.listDayCheckins(userId, from, today, "evening"),
    repo.getOuraDailyDerived(userId, from, today),
    Promise.all(supplements.map((supplement) => repo.listSupplementLogsInRange(userId, supplement.id, from, today))),
  ]);

  const checkinByDate = new Map(checkins.map((c) => [c.logDate, c]));
  const derivedByDate = new Map(derived.map((r) => [r.day, r]));
  // A supplement counts once a day however many doses were logged; a deleted log is no dose.
  const takenByDate = new Map<string, number>();
  for (const logs of supplementLogs) {
    const days = new Set(logs.filter((log) => log.deletedAt == null).map((log) => log.logDate));
    for (const day of days) takenByDate.set(day, (takenByDate.get(day) ?? 0) + 1);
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
      supplementsTaken: takenByDate.get(date) ?? 0,
      // The same conversion the health trends read applies, so a window spanning a scale change does not move.
      readinessScore: score
        ? toCurrentReadinessScale(score.readinessScore, readinessModelVersionOf(score.modelVersions), score.readinessContributors)
        : null,
      sleepScore: score?.sleepScore ?? null,
    });
  }
  return NextResponse.json({ days } satisfies BehaviourDaysResponse, { headers: { "Cache-Control": "private, no-store" } });
}
