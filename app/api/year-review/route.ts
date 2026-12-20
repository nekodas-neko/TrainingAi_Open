import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/rate-limit";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { DEFAULT_TZ, todayInTz, shiftDateStr, aestMidnight, toAestDay, normalizeDateParamIso } from "@trainingai/shared/date-utils";
import { longestWeeklyStreak, monthlySessionCounts } from "@trainingai/shared/workout/year-review";
import { pickHeadlinePersonalRecord } from "@trainingai/shared/1rm";
import { withNoStore } from '@/lib/api/no-store'

const TOP_EXERCISE_LIMIT = 5;

export interface YearReviewTopExerciseView {
  exerciseName: string;
  setCount: number;
  first1rm: number | null;
  last1rm: number | null;
  /** `'bodyweight'` means the 1RMs are a BW_REF-relative index, not kilograms. */
  exerciseType: string | null;
}

export interface YearReviewResponse {
  sessionCount: number;
  totalSets: number;
  totalVolumeKg: number;
  totalMinutes: number;
  topExercises: YearReviewTopExerciseView[];
  prCount: number;
  biggestPr: { exerciseName: string; estimated1rm: number; exerciseType: string | null } | null;
  longestWeeklyStreak: number;
  monthlySessionCounts: number[];
  /**
   * Echoed only for a `from`/`to` read. A server that does not know the parameters answers the whole
   * year and omits it, which is how the phone tells a month's answer from a year's (#4625).
   */
  window?: { from: string; to: string };
}

// A month window (#4625): both ends or neither, `yyyy-MM-dd` or `yyyy/MM/dd`, at most 366 days.
const dayParam = z.string().regex(/^\d{4}[-/]\d{2}[-/]\d{2}$/);
const querySchema = z.object({ from: dayParam.optional(), to: dayParam.optional() }).strict();
const MAX_WINDOW_DAYS = 366;

const startOfDay = (day: string, tz: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return aestMidnight(y, m, d, tz);
};

// Overloads, not an optional parameter: Next's route type check refuses `request?`, and the year view's own
// callers and tests still call it with no request.
async function getHandler(request?: Request): Promise<Response> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const repo = await getRepository();
  const tz = session.user?.timezone ?? DEFAULT_TZ;
  const today = todayInTz(tz);

  const params = request ? Object.fromEntries(new URL(request.url).searchParams) : {};
  const parsed = querySchema.safeParse({ from: params.from, to: params.to });
  const fromDay = parsed.success && parsed.data.from ? normalizeDateParamIso(parsed.data.from) : null;
  const toDay = parsed.success && parsed.data.to ? normalizeDateParamIso(parsed.data.to) : null;
  const windowed = !!(parsed.success && (parsed.data.from || parsed.data.to));
  if (windowed) {
    if (!fromDay || !toDay || toDay < fromDay) {
      return NextResponse.json({ error: "from and to must both be real days, from not after to" }, { status: 400 });
    }
    const span = (Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000 + 1;
    if (span > MAX_WINDOW_DAYS) return NextResponse.json({ error: "window too long" }, { status: 400 });
    if (!rateLimit(`${userId}:year-review-window`, 30, 60_000)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
  } else if (!parsed.success) {
    return NextResponse.json({ error: "Invalid query" }, { status: 400 });
  } else if (!rateLimit(`${userId}:year-review`, 30, 60_000)) {
    // #4687: the plain year read ran four queries per call with no limit; the phone caches it for 30 minutes.
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const sinceStr = windowed ? fromDay! : shiftDateStr(today, -365);
  const since = startOfDay(sinceStr, tz);
  // The window's end is the user's local midnight after its last day, exclusive; the year view has none.
  const until = windowed ? startOfDay(shiftDateStr(toDay!, 1), tz) : undefined;
  // The year view calls the helpers exactly as before: the end is passed only for a window.
  const end: [Date] | [] = until ? [until] : [];
  const now = new Date();

  const [totals, topExercisesRaw, prs, sessionLoads] = await Promise.all([
    repo.getYearReviewTotals(userId, since, ...end),
    repo.getYearReviewTopExercises(userId, since, TOP_EXERCISE_LIMIT, ...end),
    repo.listRecentPersonalRecords(userId, since, until ? new Date(until.getTime() - 1) : now),
    repo.getSessionLoadsFrom(userId, since, ...end),
  ]);

  const sessionDayStrs = sessionLoads.map(s => toAestDay(s.startedAt, tz));

  const biggestPr = pickHeadlinePersonalRecord(prs);

  return NextResponse.json(
    {
      sessionCount: totals.sessionCount,
      totalSets: totals.totalSets,
      totalVolumeKg: Math.round(totals.totalVolumeKg),
      totalMinutes: totals.totalMinutes,
      topExercises: topExercisesRaw,
      prCount: prs.length,
      biggestPr: biggestPr
        ? { exerciseName: biggestPr.exerciseName, estimated1rm: biggestPr.estimated1rm, exerciseType: biggestPr.exerciseType }
        : null,
      longestWeeklyStreak: longestWeeklyStreak(sessionDayStrs),
      monthlySessionCounts: monthlySessionCounts(sessionDayStrs, today),
      ...(windowed ? { window: { from: fromDay!, to: toDay! } } : {}),
    } satisfies YearReviewResponse,
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

// Next only accepts a `Request` first argument; the zero-argument call is kept for in-repo callers.
export const GET = withNoStore(getHandler) as {
  (request: Request): Promise<Response>
  (): Promise<Response>
}
