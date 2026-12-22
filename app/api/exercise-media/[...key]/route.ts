import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { rateLimit } from "@/lib/rate-limit";
import { reportServerError } from "@/lib/observability";
import { withNoStore } from "@/lib/api/no-store";
import { GET as serveMedia } from "@/app/exercise-media/[...key]/route";
import { ExerciseMediaKey } from "@/lib/media/exercise-media-key";

async function getHandler(
  request: Request,
  context: { params: Promise<{ key: string[] }> },
) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = ExerciseMediaKey.safeParse((await context.params).key);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid media path" }, { status: 400 });
  }
  if (!rateLimit(`exercise-media:${userId}`, 180, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  try {
    const response = await serveMedia(request, {
      params: Promise.resolve({ key: parsed.data }),
    });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    reportServerError(error, { userId, url: "/api/exercise-media" });
    return NextResponse.json(
      { error: "Could not load exercise media" },
      { status: 502 },
    );
  }
}

export const GET = withNoStore(getHandler);
