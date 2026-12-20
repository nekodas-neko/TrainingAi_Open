import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { withNoStore } from '@/lib/api/no-store'

// LB-95: the caller's all-time personal records, every exercise, newest first, each with the date
// it was achieved. Not filtered to the active program: a lifetime best on an exercise no longer
// programmed is what a lifetime-best list is for.
async function getHandler() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const repo = await getRepository();
  const rows = await repo.listPersonalRecordsDated(userId);
  // `exerciseId` is the identity (null for a record whose exercise has no library row); the name is a label.
  const records = rows.map(r => ({
    exerciseId: r.exerciseId,
    exerciseName: r.exerciseName,
    estimated1rm: r.estimated1rm,
    achievedAt: r.achievedAt.toISOString(),
  }));
  return NextResponse.json({ records }, { headers: { "Cache-Control": "private, no-store" } });
}

export const GET = withNoStore(getHandler)
