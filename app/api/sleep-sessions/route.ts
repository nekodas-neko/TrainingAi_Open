import { z } from "zod";
import { nameFaultPerson, withFaultAnswers } from "@/lib/api/fault-answers";
import { noStoreJson, withNoStore } from "@/lib/api/no-store";
import { rateLimit } from "@/lib/rate-limit";
import { auth } from "@/auth";
import { getRepositoryAsync } from "@/lib/data";
import { formatInTimeZone } from "date-fns-tz";
import { DEFAULT_TZ, shiftDateStr } from "@trainingai/shared/date-utils";
import { mergeByDate } from "@/lib/sleep/merge-sessions";
import { isNightProvisional, isRingRollupNight } from "@/lib/sleep/provisional";

/** The nights read: 30 days back by default; a trial that looks further back asks for up to 60 (#4734). */
const DEFAULT_DAYS = 30;
const MAX_DAYS = 60;

/** #4737. Absent means the default; a present value must be a whole number from 30 to 60 (30 is the default spelled out). */
const querySchema = z.object({
  days: z.coerce.number().int().min(DEFAULT_DAYS).max(MAX_DAYS).optional(),
}).strict(); // only `days` is handed to it: other query keys (the app also sends `to`) are not parsed

async function handleGet(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return noStoreJson({ error: "Unauthorized" }, { status: 401 });
  nameFaultPerson(session.user.id);
  if (!rateLimit(`${session.user.id}:sleep-sessions`, 60, 60_000)) {
    return noStoreJson({ error: "Too many requests" }, { status: 429 });
  }

  const rawDays = new URL(req.url).searchParams.get("days");
  const parsed = querySchema.safeParse({ days: rawDays === null ? undefined : rawDays === "" ? NaN : rawDays });
  if (!parsed.success) return noStoreJson({ error: "days must be a whole number from 30 to 60" }, { status: 400 });
  const days = parsed.data.days ?? DEFAULT_DAYS;

  const tz = session.user.timezone ?? DEFAULT_TZ;
  const now = new Date();
  const to   = formatInTimeZone(now, tz, "yyyy-MM-dd");
  const from = shiftDateStr(to, -days);

  const repo = await getRepositoryAsync();
  const [rows, dailyRows, coverageEnd, bodyRows] = await Promise.all([
    repo.listSleepSessions(session.user.id, from, to),
    repo.getOuraDaily(session.user.id, from, to),
    repo.getSleepCoverageEnd(session.user.id),
    repo.listBodyMetrics(session.user.id, from, to),
  ])
  // #4254: the night's HRV the HRV card shows (`body_metrics.hrv_ms`). `averageHrvMs` on the row below
  // stays the source's own average (#3075) and the screens label it as such when this is absent.
  const nightHrvByDate = new Map(bodyRows.filter(b => b.hrvMs != null).map(b => [b.date, b.hrvMs!]));
  const sleepTimeRecommendationByDate = new Map(
    dailyRows.filter(d => d.sleepTimeRecommendation != null).map(d => [d.date, d.sleepTimeRecommendation]),
  );

  const merged = mergeByDate(rows.map(r => ({
    // Issue 2338: the entry card removes a hand-entered night by this id.
    id:              r.id,
    date:            r.date,
    ouraId:          r.ouraId          ?? null,
    durationHours:   r.durationHours   ?? null,
    deepSleepHours:  r.deepSleepHours  ?? null,
    remSleepHours:   r.remSleepHours   ?? null,
    lightSleepHours: r.lightSleepHours ?? null,
    awakHours:       r.awakHours       ?? null,
    efficiency:      r.efficiency      ?? null,
    onsetLatencySec: r.onsetLatencySec ?? null,
    averageHrvMs:    r.averageHrvMs    ?? null,
    avgHeartRate:    r.avgHeartRate    ?? null,
    lowestHeartRate: r.lowestHeartRate ?? null,
    // #3075 stage 3: an Oura Cloud night counts awakenings from its own hypnogram (the ring-era rule);
    // Oura's restlessness value stays on the row and is the fallback. A ring night has no computed count.
    restlessPeriods: r.computedAwakenings ?? r.restlessPeriods ?? null,
    respiratoryRate: r.respiratoryRate ?? null,
    sleepPhase5Min:  r.sleepPhase5Min  ?? null,
    sleepStart:      r.sleepStart.toISOString(),
    sleepEnd:        r.sleepEnd.toISOString(),
    sleepTimeRecommendation: sleepTimeRecommendationByDate.get(r.date) ?? null,
    // #2264. The repository maps the column; this list dropped it, so a bedtime the user entered was
    // invisible wherever the card reads this route instead of the local store (the web build, and
    // any screen whose local rows the network reply overwrites). It is passed through as its own
    // field and nothing here reads it: the measured window above stays measured.
    manualSleepStart: r.manualSleepStart ? r.manualSleepStart.toISOString() : null,
    // #2338. Only true on a night no device recorded — `listSleepSessions` already dropped the rest.
    manualEntry: r.manualEntry ?? false,
    // #2265. The owner's partial-night mark, so a screen can show it and an average can leave the night out.
    partialNightAt: r.partialNightAt ? r.partialNightAt.toISOString() : null,
    // #3057. `mergeByDate` keeps an Oura period beside a `long_sleep` out of the night. Since #3080 it
    // returns the night the Sleep Score scores, so the card and the score describe the same night.
    ouraSleepType: r.ouraSleepType ?? null,
    // #3582. When sleep really began and ended on an Oura Cloud night; the bed window above is unchanged.
    onsetAt:      r.onsetAt ? r.onsetAt.toISOString() : null,
    finalWakeAt:  r.finalWakeAt ? r.finalWakeAt.toISOString() : null,
    // #3600. The generic recording fields `listSleepSessions` derives; null for a source that sent none.
    restlessMin:  r.restlessMin ?? null,
    movementMeasuredMin: r.movementMeasuredMin ?? null,
    recordingIncomplete: r.recordingIncomplete === true ? true : null,
    sourceAlgorithmVersion: r.sourceAlgorithmVersion ?? null,
  })), tz);

  // A night the rollup has not yet derived past is still growing, and saying so is the whole of
  // BF-83: the owner saw the same night read 6 h 15 m and then 7 h 40 m four minutes apart, with
  // nothing marking the first as unfinished. Computed here rather than stored on the row because a
  // stored flag is only as fresh as the last write to that row, and the thing it describes changes
  // without the row changing. It is also why a provisional night must be left out of the
  // recent-nights average it is compared against — that average moved too.
  //
  // Only a night the ring's rollup derived is measured against that watermark (#2895): an Oura Cloud,
  // Health Connect or typed-in night is final as stored. The merged row keeps one fragment's id, so
  // the date is judged by whether any of its rows is the rollup's.
  const coverageEndMs = coverageEnd?.getTime() ?? null;
  const ringDates = new Set(rows.filter(r => isRingRollupNight(r.ouraId)).map(r => r.date));
  const withProvisional = merged.map(r => ({
    ...r,
    // A merged row without an end is not a night whose end can still move — `mergeByDate` only
    // drops the field when no cluster survived, and there is nothing to badge.
    // #3374: in this response `overnightHrvMs` is the date's `body_metrics.hrv_ms` (the HRV card's
    // number), replacing `SleepSession.overnightHrvMs`, which is the night row's own series column.
    overnightHrvMs: nightHrvByDate.get(r.date) ?? null,
    provisional: ringDates.has(r.date) && r.sleepEnd != null && isNightProvisional(new Date(r.sleepEnd).getTime(), coverageEndMs),
  }));

  return noStoreJson(withProvisional);
}

// No leading slash on purpose: the reader scan in sleep-session-readers-pending-writes-2667 takes the
// full route path in a file to mean a screen that reads the route.
export const GET = withNoStore(withFaultAnswers("api/sleep-sessions", handleGet));
