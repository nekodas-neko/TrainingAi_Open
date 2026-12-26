import { NextRequest, NextResponse } from "next/server";
import { refusalResponse, isRefusal, invalidUuidResponse, isLockWaitTimeout, renameBusyResponse } from "@/lib/api/route-errors";
import { reportServerError } from "@/lib/observability";
import { auth } from "@/auth";
import { adminRateLimited } from '@/lib/admin/rate-limit';
import { requireAdmin, adminErrorResponse } from "@/lib/admin";
import { getRepository } from "@/lib/data";
import { getDb, ensureSchema } from "@/lib/data/postgres/client";
import { exerciseGifCache } from "@/lib/data/postgres/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { MuscleAssignment } from "@trainingai/shared/types/program";
import { invalidateExerciseMuscleMap } from "@/lib/data/exercise-muscle-map-cache";
import { hasVisibleCharacter, BLANK_EXERCISE_NAME_MESSAGE } from '@trainingai/shared/validation/visible-name'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { exerciseEquipmentList, exerciseMuscleList, MAX_EXERCISE_TAGS } from '@trainingai/shared/validation/exercise-tags'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { withNoStore } from '@/lib/api/no-store'

// One exercise: a name, muscles, equipment and 2,000 chars of instructions.
const MAX_BODY_BYTES = 32 * 1024;

// #4932: a media address the app later renders is https only. `z.string().url()` also takes `javascript:`,
// `data:`, `file:` and plain `http:`; an empty string still clears the field.
const mediaUrl = z.string().url()
  .refine(u => { try { return new URL(u).protocol === 'https:' } catch { return false } }, { message: 'Must be an https URL' })
  .or(z.literal('')).nullable().optional();

const ExerciseBody = z.object({
  // Cleaned at the write exactly as the user route does: a name is a menu item the program-builder prompt
  // quotes back, so control characters and invisible formatting go before it is stored. The visible-character
  // test runs after the clean, so a name that was only invisible characters is refused.
  name:         z.string().min(1, BLANK_EXERCISE_NAME_MESSAGE).max(120).transform(promptSafeLine)
                  .refine(hasVisibleCharacter, { message: BLANK_EXERCISE_NAME_MESSAGE }),
  equipment:    exerciseEquipmentList.default([]),
  muscles:      exerciseMuscleList.default([]),
  instructions: z.string().max(2000).optional(),
  exerciseType: z.enum(['weighted', 'bodyweight']).default('weighted'),
  gifUrl:       mediaUrl,
  imageUrl:     mediaUrl,
}).strict();

// A 400 the admin can act on: a stored row from before the label rules can fail them on a plain edit,
// so the refusal names the field, the entry and the rule instead of a bare "Invalid body". #4903.
function bodyError(issues: z.ZodIssue[]): string {
  const nameIssue = issues.find(i => i.path[0] === 'name' && i.code === 'custom');
  if (nameIssue) return nameIssue.message;
  for (const i of issues) {
    const field = i.path[0];
    if (field !== 'equipment' && field !== 'muscles') continue;
    const label = field === 'muscles' ? 'Muscle' : 'Equipment';
    if (i.code === 'too_big' && i.path.length === 1) {
      return `${label} list is too long: at most ${MAX_EXERCISE_TAGS} entries.`;
    }
    if (typeof i.path[1] === 'number') {
      return `${label} #${i.path[1] + 1}: ${i.message}`;
    }
  }
  return 'Invalid body';
}

async function getHandler() {
  const session = await auth();
  try {
    await requireAdmin(session?.user?.id ?? "", session?.user?.isAdmin);
  } catch (err) {
    return adminErrorResponse(err);
  }
  const limited = adminRateLimited(session?.user?.id ?? "", 'exercises');
  if (limited) return limited;

  const repo = await getRepository();
  const library = await repo.listExerciseLibrary();

  await ensureSchema();
  const db = getDb();
  const gifRows = await db.select({
    exerciseName: exerciseGifCache.exerciseName,
    gifUrl:       exerciseGifCache.gifUrl,
    imageUrl:     exerciseGifCache.imageUrl,
  }).from(exerciseGifCache) as { exerciseName: string; gifUrl: string | null; imageUrl: string | null }[];
  const gifByName = new Map(gifRows.map(r => [r.exerciseName.toLowerCase(), r]));

  const exercises = library.map(e => ({
    ...e,
    gifUrl:   gifByName.get(e.name.toLowerCase())?.gifUrl ?? null,
    imageUrl: gifByName.get(e.name.toLowerCase())?.imageUrl ?? null,
  }));

  return NextResponse.json({ exercises });
}

export async function POST(req: NextRequest) {
  const session = await auth();
  try {
    await requireAdmin(session?.user?.id ?? "", session?.user?.isAdmin);
  } catch (err) {
    return adminErrorResponse(err);
  }
  const limited = adminRateLimited(session?.user?.id ?? "", 'exercises');
  if (limited) return limited;

  const read = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }
  const body = ExerciseBody.safeParse(read.body);
  if (!body.success) {
    // #4129: a name with nothing visible in it is worth saying in words; #4903: so is a bad label.
    return NextResponse.json({ error: bodyError(body.error.issues) }, { status: 400 });
  }

  const repo = await getRepository();
  const entry = await repo.upsertExercise({
    name:         body.data.name,
    equipment:    body.data.equipment,
    muscles:      body.data.muscles as MuscleAssignment[],
    instructions: body.data.instructions || undefined,
    exerciseType: body.data.exerciseType,
  });
  invalidateExerciseMuscleMap();

  // Write custom GIF URL to cache if provided
  if (body.data.gifUrl) {
    await ensureSchema();
    const db = getDb();
    await db.insert(exerciseGifCache)
      .values({ exerciseName: entry.name, gifUrl: body.data.gifUrl, imageUrl: body.data.imageUrl || null })
      .onConflictDoUpdate({
        target: exerciseGifCache.exerciseName,
        set: { gifUrl: body.data.gifUrl, imageUrl: body.data.imageUrl || null },
      });
  }

  return NextResponse.json({ exercise: entry }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const session = await auth();
  try {
    await requireAdmin(session?.user?.id ?? "", session?.user?.isAdmin);
  } catch (err) {
    return adminErrorResponse(err);
  }
  const limited = adminRateLimited(session?.user?.id ?? "", 'exercises');
  if (limited) return limited;

  const read = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const { id, ...rest } = (read.body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  // RV-47: the same route answered 404 for a well-formed missing id and 500 "Update failed" for a
  // malformed one — one payload, one field, differing only in format. `exercise_library.id` is a
  // uuid, so the malformed value reached the driver and filed its SELECT into `error_events`.
  const badId = invalidUuidResponse(id);
  if (badId) return badId;

  const body = ExerciseBody.safeParse(rest);
  if (!body.success) {
    return NextResponse.json({ error: bodyError(body.error.issues) }, { status: 400 });
  }

  const repo = await getRepository();
  let entry;
  try {
    entry = await repo.adminUpdateExercise({
      id,
      name:         body.data.name,
      equipment:    body.data.equipment,
      muscles:      body.data.muscles as MuscleAssignment[],
      instructions: body.data.instructions || undefined,
      exerciseType: body.data.exerciseType,
    });
  } catch (e) {
    if (isLockWaitTimeout(e)) {
      // Still reported: 57014 is any statement over the pool's limit, so a slow query must not hide
      // behind the "busy" answer.
      reportServerError(e, { userId: session?.user?.id, url: '/api/admin/exercises' });
      return renameBusyResponse();
    }
    // Every error answered 409 with its own text as the body, so a missing row read as a name
    // clash and a driver failure published its statement (Q-320). The status now comes from the
    // thrown error: 404 missing, 409 clash, 500 anything unmarked.
    if (!isRefusal(e)) reportServerError(e, { userId: session?.user?.id, url: '/api/admin/exercises' });
    return refusalResponse(e, "Update failed");
  }
  invalidateExerciseMuscleMap();

  await ensureSchema();
  const db = getDb();
  if (body.data.gifUrl) {
    await db.insert(exerciseGifCache)
      .values({ exerciseName: entry.name, gifUrl: body.data.gifUrl, imageUrl: body.data.imageUrl || null })
      .onConflictDoUpdate({
        target: exerciseGifCache.exerciseName,
        set: { gifUrl: body.data.gifUrl, imageUrl: body.data.imageUrl || null },
      });
  } else {
    // Clear any cached GIF so the auto-matcher retries
    await db.delete(exerciseGifCache).where(eq(exerciseGifCache.exerciseName, entry.name));
  }

  return NextResponse.json({ exercise: entry });
}

export async function DELETE(req: NextRequest) {
  const session = await auth();
  try {
    await requireAdmin(session?.user?.id ?? "", session?.user?.isAdmin);
  } catch (err) {
    return adminErrorResponse(err);
  }
  const limited = adminRateLimited(session?.user?.id ?? "", 'exercises');
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const name = searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  const repo = await getRepository();
  // RV-45's class on the admin surface: this deletes by name, so a stale or misspelled one removed
  // nothing and still answered `{ ok: true }`.
  const deleted = await repo.deleteExercise(name);
  if (!deleted) return NextResponse.json({ error: "Exercise not found" }, { status: 404 });
  invalidateExerciseMuscleMap();

  await ensureSchema();
  const db = getDb();
  await db.delete(exerciseGifCache).where(eq(exerciseGifCache.exerciseName, name));

  return NextResponse.json({ ok: true });
}

export const GET = withNoStore(getHandler)
