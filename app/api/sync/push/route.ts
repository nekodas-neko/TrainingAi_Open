import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers';
import { getRepository } from '@/lib/data';
import { z } from 'zod';
import { MutationSchema } from '@trainingai/shared/sync/mutation-schema';
import { rateLimit, rateLimitRetryAfterSeconds } from '@/lib/rate-limit';
import { reportServerError } from '@/lib/observability';
import { recordNativeBuildSighting } from '@/lib/native-builds/record-sighting';
import { readJsonLimited } from '@trainingai/shared/http/request-guards';
import { withUserWriteBarrier, CUT_OFF } from '@/lib/data/postgres/user-write-barrier';
import { SUPERSEDED_WARNING, UNSTAMPED_WARNING } from '@trainingai/shared/sync/edited-at';
import { settleWalkingPlanSoon } from '@/lib/health/walking-plan-service';
import { settleBodyBatteryDaysSoon } from '@/lib/health/body-battery-settle'
import { logError } from '@/lib/observability/log-error'
import { ACTIVITY_DELETED_WARNING, SLEEP_NIGHT_REMOVED_WARNING, FOOD_LOG_DELETED_WARNING, LOST_READ_TEXT, SAVED_MEAL_DELETED_WARNING, STORED_WITHOUT_READ_WARNING, SUPPLEMENT_DELETED_WARNING } from '@trainingai/shared/errors';
import { reportWithheldOnce, reportStoredWithoutReadOnce } from '@/lib/health/withheld-write-report';
import { todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils';

/**
 * The envelope caps the batch at 100 mutations, and the largest bounded domain — `workout_log`,
 * whose every array caps at 20 and every string at 200 — measures 18,450 bytes at its own limits
 * (including the per-set answers of #4159), so a full batch of the worst case is 1.8 MB. 4 MB is
 * twice that.
 *
 * Stated honestly: 1.8 MB is measured for that one domain. `MutationSchema.payload` is
 * `z.record(z.string(), z.unknown())`, so the envelope does not bound the other eighteen — their
 * per-domain schemas do, inside `pushMutations`, after this parse. The headroom is what covers them.
 * **Do not lower this without re-measuring**: this is the outbox, and a rejected batch is the
 * worst-case data-loss path in the app.
 */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

// Validate the envelope loosely, then each mutation individually. A single
// malformed mutation must NOT 400 the whole batch: the client pushes in chunks
// and stops draining the outbox on any non-2xx response, so one bad mutation
// would strand every valid mutation queued behind it — the "logged food silently
// disappears on reload" wedge. Instead we process the valid mutations and report
// the invalid ones per-item so the client drops them rather than retrying forever.
const EnvelopeSchema = z.object({
  mutations: z.array(z.unknown()).max(100),
});

async function handlePost(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  nameFaultPerson(userId);
  // #3739: which native builds still call the server. Fire-and-forget; never affects this response.
  void recordNativeBuildSighting(req.headers, userId, session.user?.timezone);
  if (!rateLimit(`sync-push:${userId}`, 60, 60_000)) {
    // #4469: tells the phone's queues when a slot frees, so seven stores stop asking every minute.
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(rateLimitRetryAfterSeconds(`sync-push:${userId}`, 60_000)) } },
    );
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }
  const parsed = EnvelopeSchema.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });

  const valid: z.infer<typeof MutationSchema>[] = [];
  // Q-476: a mutation that fails this schema used to be logged and then omitted from the response
  // entirely. An empty `errors` array is how the client is told everything succeeded, so
  // `resolveFailedOutboxIds` returned nothing, `confirmed` took the whole chunk, and
  // `deleteMutations` removed the row that was never written — no badge, no toast, no retry, no way
  // back. The route's own comment called that "quarantined"; quarantine is what the OTHER path does.
  //
  // It is reported as a per-item rejection now, which is the path that keeps the row, badges it and
  // dead-letters it at MAX_MUTATION_ATTEMPTS. **`retryable: false` is deliberate and is not the
  // adapter comment's wording.** Under Q-475's split, `retryable: true` means "the server could not
  // write" and makes the client back off the whole queue and stop draining — which is the wedge this
  // route exists to prevent, and wrong for a rejection that can never succeed. `false` routes it to
  // `recordMutationFailures`: attempts++, backoff, dead-letter, badge.
  const rejected: Array<{ id: string; domain: string; date: string; error: string; retryable: false }> = [];
  for (const raw of parsed.data.mutations) {
    const m = MutationSchema.safeParse(raw);
    if (m.success) {
      valid.push(m.data);
      continue;
    }
    const r = raw as { id?: unknown; domain?: unknown; date?: unknown };
    const id = typeof r?.id === 'string' && r.id.length > 0 ? r.id : null;
    const issue = m.error.issues[0];
    const where = issue?.path.length ? issue.path.join('.') : 'mutation';
    console.error('[sync/push] rejecting malformed mutation', { id, domain: r?.domain, date: r?.date, where });
    // No usable id means the client cannot match an error record back to a row — `id` is optional
    // in the schema for pre-v13 clients, and the domain:date fallback in `resolveFailedOutboxIds`
    // would mark every VALID sibling sharing that key as failed too. Dropping is all that is left.
    if (!id) continue;
    rejected.push({
      id,
      domain: typeof r?.domain === 'string' ? r.domain : 'unknown',
      date: typeof r?.date === 'string' ? r.date : '',
      error: `Rejected by the sync schema at ${where}: ${issue?.message ?? 'invalid'}`,
      retryable: false,
    });
  }

  try {
    const repo = await getRepository();
    // #3369 (e): holds off an admin reset for the length of the push, and refuses a push whose
    // sign-in the reset has already cut off, so a request that passed auth() just before the commit
    // cannot write into the fresh account.
    const result = await withUserWriteBarrier(userId, session?.signedInAt, () => repo.pushMutations(userId, valid));
    if (result === CUT_OFF) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // Q-487: the outer catch below is the ONLY place this route reported to `error_events`, and
    // `pushMutations` never reaches it — it catches per mutation, deliberately, because that is what
    // makes the poison-pill rule work. So a push failure hit the server log and nothing else.
    //
    // The table it never reached is the one CLAUDE.md calls "the only view of faults that never
    // reach a human", and the one the session-start ritual reads. The shape of the gap is an
    // absence, which is why it survived: over the same retained window `/api/sync/pull` held 69
    // fault rows and `/api/sync/push` held zero, having never appeared. Not less traffic — the sync
    // provider runs push BEFORE pull in the same cycle.
    //
    // Only the retryable ones. A validation rejection is the client sending something wrong, not a
    // server fault, and reporting those would bury real failures in routine noise — the same
    // reasoning `app/api/exercises` uses to report only past its duplicate-name branch.
    const retryable = result.errors.filter(e => e.retryable);
    // #4581: a set or a finish refused because the session's periodization read was lost. The phone sends it
    // again every sync while the read stays down, so each person-day is reported once, on top of the per-push row.
    for (const e of retryable) {
      if (e.error.includes(LOST_READ_TEXT)) {
        reportWithheldOnce(userId, todayInTz(session.user?.timezone ?? DEFAULT_TZ), e.domain === 'workout_log' ? 'set log (workout_log)' : 'workout finish (complete_workout)', [e.domain === 'workout_log' ? 'session phase' : 'session periodization'])
      }
    }
    if (retryable.length > 0) {
      // One row per push, not per mutation. A 100-mutation batch against a dead database would
      // otherwise write 100 near-identical rows, and `error_events` is a table this repo has
      // already had to reclaim 49 MB from once.
      const domains = [...new Set(retryable.map(e => e.domain))].sort().join(', ');
      reportServerError(
        new Error(
          `sync/push: ${retryable.length} of ${valid.length} mutation(s) failed with a retryable ` +
          `server error [${domains}] — first: ${retryable[0].error}`,
        ),
        { userId, url: req.nextUrl.pathname },
      );
    }

    // Q-485: a discarded field is not a fault, so it does not go through the retryable path above —
    // but it IS a silent data loss on the canonical runtime, refused with a clear message on web and
    // dropped without one here. One row per push, same bound as the retryable report.
    //
    // Issue 2721 adds two warnings that are not a discarded value, so each gets its own row (still at
    // most one per kind per push) rather than being miscounted as one: `superseded` (a stale copy the
    // server kept its newer one over — worth seeing, since it is a phone's edit that did not land) and
    // `unstamped` (a workout write from a client that predates `editedAt` — the tally that says when
    // the last-writer-wins fallback can become a refusal).
    const allWarnings = result.warnings ?? [];
    const superseded = allWarnings.filter(w => w.warning === SUPERSEDED_WARNING);
    const unstamped = allWarnings.filter(w => w.warning === UNSTAMPED_WARNING);
    // #4581: a set or finish stored without a read that keeps failing: reported once per person-day, not as a discarded value.
    for (const w of allWarnings.filter(x => x.warning === STORED_WITHOUT_READ_WARNING)) {
      reportStoredWithoutReadOnce(userId, todayInTz(session.user?.timezone ?? DEFAULT_TZ), w.domain === 'workout_log' ? 'set log (workout_log)' : 'workout finish (complete_workout)', [w.domain === 'workout_log' ? 'session phase' : 'session periodization'])
    }
    // #4312, #5255, #5256: a write for a saved meal, food, supplement or activity the person deleted is skipped on purpose and settles on the phone;
    // it is neither a lost value nor a fault, so it files no row (the phone may send it more than once).
    const discarded = allWarnings.filter(w => w.warning !== SUPERSEDED_WARNING && w.warning !== UNSTAMPED_WARNING && w.warning !== STORED_WITHOUT_READ_WARNING && w.warning !== SAVED_MEAL_DELETED_WARNING && w.warning !== FOOD_LOG_DELETED_WARNING && w.warning !== SUPPLEMENT_DELETED_WARNING && w.warning !== ACTIVITY_DELETED_WARNING && w.warning !== SLEEP_NIGHT_REMOVED_WARNING);
    if (discarded.length) {
      reportServerError(
        new Error(`sync/push: ${discarded.length} mutation(s) had a value discarded — first: ${discarded[0].warning}`),
        { userId, url: req.nextUrl.pathname },
      );
    }
    if (superseded.length) {
      reportServerError(
        new Error(`sync/push: ${superseded.length} workout write(s) superseded by a newer server copy [${[...new Set(superseded.map(w => w.domain))].sort().join(', ')}]`),
        { userId, url: req.nextUrl.pathname },
      );
    }
    if (unstamped.length) {
      reportServerError(
        new Error(`sync/push: ${unstamped.length} workout write(s) pushed without editedAt [${[...new Set(unstamped.map(w => w.domain))].sort().join(', ')}]`),
        { userId, url: req.nextUrl.pathname },
      );
    }

    // #3779: an activity, a step count or a rest day the device just pushed may finish a walking-plan
    // day. Fire-and-forget and throttled; a user without a walking plan costs one plan read.
    if (valid.length > 0) settleWalkingPlanSoon(repo, userId, session.user?.timezone);
    // #3925: a workout pushed, edited or deleted makes its finished day's Body Battery due again.
    if (valid.length > 0) settleBodyBatteryDaysSoon(repo, userId, session.user?.timezone);

    // Rejections first: they are the ones a reader is looking for when a mutation vanished.
    return NextResponse.json(
      rejected.length ? { ...result, errors: [...rejected, ...result.errors] } : result,
    );
  } catch (err) {
    logError('[sync/push] pushMutations threw', err);
    reportServerError(err, { userId, url: req.nextUrl.pathname });
    return NextResponse.json({ error: 'Sync push failed' }, { status: 500 });
  }
}

// #4982: `private, no-store` on every answer, a thrown fault's included.
export const POST = withFaultAnswers('/api/sync/push', handlePost);
