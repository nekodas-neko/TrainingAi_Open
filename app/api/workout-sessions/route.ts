import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { deleteWorkoutSessionAndReconcile, WorkoutSessionDeleteSchema } from "@/lib/workout/delete-session-reconcile";
import { reportServerError } from '@/lib/observability'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { logError } from '@/lib/observability/log-error'
import { rateLimit } from '@/lib/rate-limit';
import { tooManyRequests } from '@/lib/api/route-errors';

// One workout-session id.
const MAX_BODY_BYTES = 4 * 1024;

// DELETE — remove a whole workout session and its exercise/set logs (cascade).
export async function DELETE(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!rateLimit(`${userId}:workout-sessions-delete`, 30, 60_000)) return tooManyRequests();

  const read = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }
  const parsed = WorkoutSessionDeleteSchema.safeParse(read.body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const { workoutSessionId } = parsed.data;

  try {
    const { deleted } = await deleteWorkoutSessionAndReconcile(userId, workoutSessionId);
    if (!deleted) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e) {
    reportServerError(e, { userId, url: '/api/workout-sessions' })
    logError('[workout-sessions DELETE]', e);
    return NextResponse.json({ error: "Delete failed" }, { status: 500 });
  }
}
