import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getDb, ensureSchema } from "@/lib/data/postgres/client";
import { exerciseGifCache, exerciseMedia } from "@/lib/data/postgres/schema";
import { ilike, and, eq, sql } from "drizzle-orm";
import { StatusCodes } from "http-status-codes";
import { DATASET_BASE, loadDataset, findBestMatch, findDirectUrl } from "@trainingai/shared/exercise-gif-matcher";
import { withNoStore } from '@/lib/api/no-store'

// Built from `searchParams` below, not a raw client body — `.strict()` guards nothing today but
// costs nothing and catches the day this route reads a spread of the query instead (Q-464).
const ExerciseNameSchema = z.object({
  name: z.string()
    .min(1, "Exercise name required")
    .max(100, "Exercise name too long"),
}).strict();

async function getHandler(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: StatusCodes.UNAUTHORIZED });
  }
  // Per user. A screen asks once per exercise it shows and the client caches each answer, so this
  // sits well above a full program list.
  if (!rateLimit(`exercise-gif:${session.user.id}`, 120, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: StatusCodes.TOO_MANY_REQUESTS });
  }

  const { searchParams } = new URL(req.url);
  const name = (searchParams.get("name") ?? "").trim();

  const result = ExerciseNameSchema.safeParse({ name });
  if (!result.success) {
    return NextResponse.json({ gifUrl: null, imageUrl: null });
  }

  const validName = result.data.name;

  await ensureSchema();
  const db = getDb();

  // Check our generated exercise_media table first (preferred source)
  const generated = await db
    .select({ gifUrl: exerciseMedia.gifUrl, startUrl: exerciseMedia.startUrl })
    .from(exerciseMedia)
    .where(and(ilike(exerciseMedia.exerciseName, validName), eq(exerciseMedia.gender, 'male')))
    .limit(1);

  if (generated[0]?.gifUrl) {
    // Derive proxy URLs from the exercise name — stored URLs may be old absolute S3 URLs.
    const slug = validName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const gifUrl = `/exercise-media/gifs/male/${slug}.gif`;
    const imageUrl = generated[0].startUrl ? `/exercise-media/frames/male/${slug}-start.png` : null;
    return NextResponse.json({ gifUrl, imageUrl, source: 'generated' });
  }

  // Fall back to legacy dataset cache — skip entries where both URLs are null
  // (null can be cached when the dataset is temporarily unreachable on first lookup)
  const cached = await db
    .select()
    .from(exerciseGifCache)
    .where(ilike(exerciseGifCache.exerciseName, validName))
    .limit(1);

  if (cached.length > 0 && (cached[0].gifUrl || cached[0].imageUrl)) {
    return NextResponse.json({ gifUrl: cached[0].gifUrl, imageUrl: cached[0].imageUrl });
  }

  const direct = findDirectUrl(validName);
  let gifUrl: string | null = null;
  let imageUrl: string | null = null;
  if (direct) {
    gifUrl = direct.gifUrl;
    imageUrl = direct.imageUrl;
  } else {
    await loadDataset();
    const match = findBestMatch(validName);
    gifUrl = match ? `${DATASET_BASE}/${match.gif_url}` : null;
    imageUrl = match ? `${DATASET_BASE}/${match.image}` : null;
  }

  // A miss is not cached: the table is shared by every user, and a row that holds nothing saves no
  // work (the read above already skips one), so only a found URL is stored.
  if (!gifUrl && !imageUrl) return NextResponse.json({ gifUrl, imageUrl });

  await db
    .insert(exerciseGifCache)
    .values({ exerciseName: validName, gifUrl, imageUrl })
    .onConflictDoUpdate({
      target: exerciseGifCache.exerciseName,
      set: {
        gifUrl: sql`COALESCE(${gifUrl}, exercise_gif_cache.gif_url)`,
        imageUrl: sql`COALESCE(${imageUrl}, exercise_gif_cache.image_url)`,
      },
    });

  return NextResponse.json({ gifUrl, imageUrl });
}

export const GET = withNoStore(getHandler)
