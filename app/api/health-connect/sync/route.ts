import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getRepository } from '@/lib/data';
import { rateLimit } from '@/lib/rate-limit';
import { readJsonLimited } from '@trainingai/shared/http/request-guards';
import { acceptedHealthConnectRecord, acceptedHealthConnectTypes, splitHealthConnectBatch } from '@trainingai/shared/validation/health-connect-import';
import { reportServerError } from '@/lib/observability';
import { healthConnectSessionAsWorkout } from '@trainingai/shared/health/health-connect-workouts';
import { ingestDayRejection } from '@trainingai/shared/validation/ingest-clock';
import { storeHealthConnectWorkouts } from '@/lib/health/health-connect-workouts';
import { settleBodyBatteryDaysSoon } from '@/lib/health/body-battery-settle'
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;
  if (!rateLimit(`health-connect-native:${userId}`, 120, 60000))
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  const body = await readJsonLimited(request, 2 * 1024 * 1024);
  if (!body.ok)
    return NextResponse.json(
      { error: 'Invalid request' },
      { status: body.reason === 'too_large' ? 413 : 400 },
    );
  const rebuild =
    !!body.body &&
    typeof body.body === 'object' &&
    Object.keys(body.body).length === 1 &&
    (body.body as { rebuild?: unknown }).rebuild === true;
  // #2828 N3: records are judged one at a time, so a bad one is refused with its reason and the rest
  // still land. Only a body that is not a batch at all is a 400.
  const batch = rebuild ? null : splitHealthConnectBatch(body.body, acceptedHealthConnectRecord);
  if (!rebuild && !batch)
    return NextResponse.json({ error: 'Invalid health records' }, { status: 400 });
  const deferred = batch
    ? batch.batch.records
        .filter(
          (row) =>
            Date.parse(row.end) > Date.now() + 300000 ||
            Date.parse(row.modifiedAt) > Date.now() + 300000,
        )
        .map((row) => row.id)
    : [];
  const valid = batch
    ? { ...batch.batch, records: batch.batch.records.filter((row) => !deferred.includes(row.id)) }
    : null;
  const timezone = session.user.timezone ?? DEFAULT_TZ;
  try {
    const repo = await getRepository();
    // #4928: every answer says which record types this server takes, so a phone can ask before it
    // sends one an older server would refuse. No `acceptedTypes` means the older list.
    const acceptedTypes = acceptedHealthConnectTypes;
    if (rebuild) {
      const rebuilt = await repo.rebuildHealthConnect(userId, timezone);
      settleBodyBatteryDaysSoon(repo, userId, timezone); // #3925
      return NextResponse.json({ ...rebuilt, acceptedTypes });
    }
    const result = await repo.applyHealthConnectBatch(userId, valid!, timezone);
    // #2843, #3044: exercise sessions become activity logs keyed on their record id, through the
    // same path as the current app's (`/api/sync-health`), and a deletion tombstones the log. The
    // records themselves are stored above whatever happens here, so a session refused as an activity
    // is noted, not counted in `rejected` (which the phone settles against the batch).
    //
    // Deletions go first, the same order as `/api/sync-health`'s sweep (#3316): when Health Connect
    // replaces a session with a new record at the same start minute, the old row is tombstoned before
    // the new one is stored, so the new one takes it over instead of being refused as `taken`. A
    // session listed as deleted in the same batch is not stored again.
    const workoutNotes: string[] = [];
    const today = todayInTz(timezone);
    const deleted = new Set(valid!.deleted);
    const workouts = valid!.records
      .filter((row) => row.type === 'ExerciseSession' && !deleted.has(row.id))
      .map((row) => healthConnectSessionAsWorkout(row, timezone))
      .filter((s) => {
        const reason = ingestDayRejection(s.date, today);
        if (reason) workoutNotes.push(`exercise ${s.date} ${s.startTime}: ${reason}`);
        return !reason;
      });
    if (deleted.size)
      await repo.tombstoneHealthConnectActivityLogs(userId, { ids: [...deleted] }, timezone);
    const { revived: exercisesRevived } = await storeHealthConnectWorkouts(repo, userId, workouts, workoutNotes, timezone);
    return NextResponse.json({ ...result, deferred, rejected: batch!.rejected, workoutNotes, exercisesRevived, acceptedTypes });
  } catch (error) {
    reportServerError(error, { userId, url: '/api/health-connect/sync' });
    return NextResponse.json({ error: 'Could not sync health records' }, { status: 500 });
  }
}
