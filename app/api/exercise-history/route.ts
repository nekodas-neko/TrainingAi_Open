import { isNoProgramRow } from '@trainingai/shared/workout/no-program'
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { formatInTimeZone } from "date-fns-tz";
import { DEFAULT_TZ } from "@trainingai/shared/date-utils";
import type { ExerciseHistoryLogRow } from "@trainingai/shared/types/log";
import { rpeTrendFromSets } from "@trainingai/shared/ai-periodization/expected-rpe";
import { withNoStore } from '@/lib/api/no-store'

export interface ExerciseHistoryResponse {
  entries: ExerciseHistoryEntry[];
  // Which unit `estimated1rm` means for this exercise. A bodyweight estimate is BW_REF-relative,
  // so the client renders it as a rep max rather than kilograms (see lib/1rm.ts, finding Q-12).
  exerciseType: 'weighted' | 'bodyweight';
}

export interface ExerciseHistoryEntry {
  date: string;
  sessionName: string;
  sets: number;
  weightKg: number[];
  reps: number[];
  // What each set was planned for, where that was stored (#5066).
  plannedReps?: (number | null)[];
  estimated1rm: number | null;
  volume: number | null;
  isDeload: boolean;
  /** #5102: from an empty workout. Shown as done, and no planned weight is taken from it. */
  noProgram?: boolean;
  // avg (actual RPE − expected RPE) across this entry's rated sets; null when
  // fewer than 3 sets logged both an RPE and an intensity% that day.
  rpeDelta: number | null;
}

// #3666: an AI per-exercise deload (soreness, the user's Deload choice, a confirmed deload week)
// sets only `exercise_deloaded`, with `phase_type` null, so it is a deload row too.
function isDeloadRow(row: ExerciseHistoryLogRow): boolean {
  return row.isEarlyDeload || row.phaseType === 'deload' || row.exerciseDeloaded;
}

const HISTORY_LIMIT = 20;

async function getHandler(req: NextRequest) {
  // Auth first, then the parameter — see the note in `app/api/day-log/route.ts` (Q-454).
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const name = req.nextUrl.searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  const tz = session.user.timezone ?? DEFAULT_TZ;
  const repo = await getRepository();
  const [rows, nameTypes] = await Promise.all([
    repo.getExerciseHistoryRows(userId, name, HISTORY_LIMIT),
    repo.listExerciseNameTypes(),
  ]);
  // An exact, case-sensitive match, as with the full catalogue read: `getExerciseType` matches without
  // case, which would change the answer for a name that differs only in case (#3789 review).
  const exerciseType = nameTypes.find(e => e.name === name)?.exerciseType ?? 'weighted';

  const entries: ExerciseHistoryEntry[] = rows.map(row => ({
    date: formatInTimeZone(row.loggedAt, tz, "yyyy/MM/dd HH:mm"),
    sessionName: row.sessionName,
    sets: row.sets.length,
    weightKg: row.sets.map(s => s.weightKg),
    reps: row.sets.map(s => s.reps),
    plannedReps: row.sets.map(s => s.plannedReps ?? null),
    estimated1rm: row.estimated1rm ?? null,
    volume: row.volume ?? null,
    isDeload: isDeloadRow(row),
    noProgram: isNoProgramRow(row),
    rpeDelta: rpeTrendFromSets(row.sets.map(s => ({ rpe: s.rpe ?? null, rpeSource: s.rpeSource ?? null, intensityPct: s.intensityPct ?? null, reps: s.reps })))?.delta ?? null,
  }));

  return NextResponse.json(
    { entries, exerciseType } satisfies ExerciseHistoryResponse,
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withNoStore(getHandler)
