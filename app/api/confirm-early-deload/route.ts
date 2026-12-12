import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { todayInTz, DEFAULT_TZ } from "@trainingai/shared/date-utils";
import { earlyDeloadApplies, EARLY_DELOAD_MANUAL_REFUSAL, EarlyDeloadNotAvailableError } from '@trainingai/shared/phase-engine'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit';
import { tooManyRequests } from '@/lib/api/route-errors';

// One program id.
const MAX_BODY_BYTES = 4 * 1024

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!rateLimit(`${userId}:confirm-early-deload`, 20, 60_000)) return tooManyRequests();

  const read = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const body = (read.body ?? {}) as { programId?: string };

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const today = todayInTz(tz)

  const repo = await getRepository();
  const activeProgram = await repo.getActiveProgram(userId)
  if (!activeProgram) return NextResponse.json({ error: "No active program" }, { status: 400 });

  // Only allow deloading the currently active program
  const programId = body.programId ?? activeProgram.id
  if (programId !== activeProgram.id) {
    return NextResponse.json({ error: "Can only early-deload the active program" }, { status: 403 });
  }

  // A manual program has no deload to apply (#4114): a plain 400, nothing written. The repository
  // refuses it too, so a race with a mode switch cannot slip through.
  if (!earlyDeloadApplies(activeProgram.phaseMode)) {
    return NextResponse.json({ error: EARLY_DELOAD_MANUAL_REFUSAL }, { status: 400 });
  }
  try {
    await repo.confirmEarlyDeload(userId, programId, today, tz);
  } catch (e) {
    if (e instanceof EarlyDeloadNotAvailableError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
  return NextResponse.json({ ok: true, earlyDeloadWeekStart: today, programId });
}
