import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { isCalendarDate } from '@trainingai/shared/date-utils';
import { isDateInput } from './admin-content';

/**
 * The data jobs still live after the owner's calls on #2862 (26 Oct): the four fix jobs (#2357,
 * #2760, the #2601 pair), the two re-scores that were left to a dry run first, and the derived-score
 * backfill (#2860 needs it). Not here, on purpose: the Body Battery re-derive (#2409), the stress
 * backfill (#2236), baseline phase tagging (#2460) and the temperature-baseline re-derive, which the
 * owner dropped; and the ring archive and Pack. The two HR snapshot backfills came in with a count
 * preview (#3882): they have no dry run, so their route answers a read-only GET count instead.
 */
export type JobRange = 'none' | 'required' | 'optional';
export type AdminJob = {
  id: string;
  title: string;
  issue: string;
  path: string;
  range: JobRange;
  /** What it does, in plain words. */
  what: string;
  /** What to read in the dry run before writing, and what to expect. */
  expect: string;
  /** Moves scores already shown to the user: tuning territory, so the owner decides. */
  movesPastScores?: boolean;
  /**
   * The route has no dry run: its preview is a read-only `GET` that counts what a run would take on
   * (#3882), and a run is one pass of the route's `POST`.
   */
  countPreview?: boolean;
  /** The route only reads (#3893): its dry run is the whole job, and no write is ever offered. */
  dryRunOnly?: boolean;
};

export const adminJobs: readonly AdminJob[] = [
  {
    id: 'rederive-styleless-one-rm',
    title: 'Re-derive styleless 1RMs',
    issue: '#2357',
    path: '/api/admin/rederive-styleless-one-rm',
    range: 'none',
    what: 'Styleless working sets lose the AMRAP discount. Raises each affected log’s stored 1RM, target 80% and set intensities. Upward only: a log that would go down is listed and left alone. Personal bests are not rewritten.',
    expect: 'wouldWrite should be about 118 logs (about +3% each). A real run writes up to 500 per call; run again while remaining is above 0.',
    movesPastScores: true,
  },
  {
    id: 'reencode-bodyweight-one-rm',
    title: 'Re-encode bodyweight 1RMs',
    issue: '#2760',
    path: '/api/admin/reencode-bodyweight-one-rm',
    range: 'none',
    what: 'Puts stored bodyweight 1RMs onto the smooth AMRAP discount. Upward only; personal bests are not rewritten.',
    expect: 'wouldWrite should be about 25 of the 32 stored bodyweight values. Run it beside the styleless re-derive.',
    movesPastScores: true,
  },
  {
    id: 'backfill-set-hrr1',
    title: 'Backfill set HRR1',
    issue: '#2601',
    path: '/api/admin/backfill-set-hrr1',
    range: 'none',
    what: 'Re-measures every stored set’s HRR1 from dense heart rate and rewrites its rest verdict, null included. Overwrites stored verdicts.',
    expect: 'Read drop60sCleared against the 63 ring sets, and the verdict transitions. Run this one first, then Recompute best HRR1.',
    movesPastScores: true,
  },
  {
    id: 'recompute-hrr1-best',
    title: 'Recompute best HRR1',
    issue: '#2601',
    path: '/api/admin/recompute-hrr1-best',
    range: 'none',
    what: 'Rewrites each workout’s best HRR1 as the highest of its sets’ HRR1, null where there is none.',
    expect: 'toNull should be about 25 ring-only sessions. Run after Backfill set HRR1.',
    movesPastScores: true,
  },
  {
    id: 'backfill-heart-health',
    title: 'Re-score heart-health days',
    issue: '#2093 · #2746',
    path: '/api/admin/backfill-heart-health',
    range: 'required',
    what: 'A pending prescribed day whose activities reached the prescribed minutes at moderate effort or above becomes completed. A completed row is never taken back and a skipped one is never touched.',
    expect: 'wouldComplete is the number of days that move; after a real run, written must equal it. Today is never included.',
    movesPastScores: true,
  },
  {
    id: 'backfill-shadow-readiness',
    title: 'Replay shadow readiness',
    issue: '#2636',
    path: '/api/admin/backfill-shadow-readiness',
    range: 'required',
    what: 'Replays the shadow readiness model over past days and writes only its own table. Nothing a user sees changes. A same-version row for the day is replaced, never another version’s.',
    expect: 'scored, unscored and wouldReplace. Today is never included.',
  },
  {
    id: 'backfill-derived-scores',
    title: 'Backfill sleep and readiness scores',
    issue: '#2860',
    path: '/api/admin/backfill-derived-scores',
    range: 'optional',
    what: 'Persists sleep and readiness scores across history. Leave the dates empty for the latest 31 days.',
    expect: 'Per pillar: written, unchanged, noScore. Each call can run about 370 queries, so keep to one page at a time.',
    movesPastScores: true,
  },
  {
    id: 'backfill-workout-hr-stats',
    title: 'Backfill workout heart-rate snapshots',
    issue: '#3882',
    path: '/api/oura-ble/backfill-hr-stats',
    range: 'none',
    countPreview: true,
    what: 'Saves each finished workout’s average and peak heart rate, HRR1 and HRV, for workouts inside the 180-day window that have no snapshot yet, so they outlive the prune. Adds rows only; no source data changes. Oldest first, up to 200 per run.',
    expect: 'sessionsToProcess is how many workouts a run would take on (atLeast: true means more than that). After a run, processed is what it did; moreToProcess true means run it again.',
  },
  {
    id: 'backfill-set-hr-stats',
    title: 'Backfill set heart-rate snapshots',
    issue: '#3882',
    path: '/api/workout/backfill-set-hr-stats',
    range: 'none',
    countPreview: true,
    what: 'Saves per-set heart-rate figures for workouts inside the 180-day window that have logged sets but no per-set snapshot yet. Adds rows only; no source data changes. Oldest first, up to 100 per run.',
    expect: 'sessionsToProcess is how many workouts a run would take on (atLeast: true means more than that). After a run, processed is what it did; moreToProcess true means run it again.',
  },
  {
    id: 'session-read-replay',
    title: 'Replay the session read',
    issue: '#3893',
    path: '/api/admin/session-read-replay',
    range: 'required',
    dryRunOnly: true,
    what: 'Runs the session read (in shadow, #3889) over your past workouts and counts, per exercise, how many would have had a different next weight, and which way. Read only: it never writes.',
    expect: 'sameNextWeight, heavierNextWeight and lighterNextWeight, and under changed the exercises that would have moved. Run it one 31-day page at a time.',
  },
];

export const MAX_RANGE_DAYS = 31;
/** The word that unlocks a write. */
export const WRITE_PHRASE = 'WRITE';

const DAY = 86_400_000;
const dayNumber = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const dateOk = (s: string) => isDateInput(s) && isCalendarDate(s);

export type JobParams = { from: string; to: string };
/** Why the dates cannot be sent, or null. The server checks again; this only saves a round trip. */
export function rangeProblem(job: Pick<AdminJob, 'range'>, p: JobParams): string | null {
  if (job.range === 'none') return null;
  if (job.range === 'optional' && !p.from && !p.to) return null;
  if (!dateOk(p.from) || !dateOk(p.to)) return 'Enter both dates as YYYY-MM-DD.';
  if (p.to < p.from) return '“To” must not be before “from”.';
  if (dayNumber(p.to) - dayNumber(p.from) + 1 > MAX_RANGE_DAYS)
    return `At most ${MAX_RANGE_DAYS} days per run.`;
  return null;
}
/** The query string. Only an explicit `dryRun=false` commits; every other path is a dry run. */
export function jobQuery(job: Pick<AdminJob, 'range'>, p: JobParams, write: boolean): Record<string, string> {
  const q: Record<string, string> = { dryRun: write ? 'false' : 'true' };
  if (job.range !== 'none' && (p.from || p.to)) {
    q.from = p.from;
    q.to = p.to;
  }
  return q;
}
export const sameParams = (a: JobParams, b: JobParams) => a.from === b.from && a.to === b.to;

export type JobReport = { dryRun?: boolean; summary?: unknown } & Record<string, unknown>;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
/** The summary as label / value rows, one level of nesting flattened (`sleep.written`). */
export function summaryRows(report: JobReport | null): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, v: unknown) => {
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v === null)
      rows.push({ label, value: String(v) });
  };
  const summary = report?.summary;
  if (!isRecord(summary)) return rows;
  for (const [k, v] of Object.entries(summary)) {
    if (isRecord(v)) for (const [k2, v2] of Object.entries(v)) add(`${k}.${k2}`, v2);
    else add(k, v);
  }
  return rows;
}
/**
 * A count-preview job's answer as the card reads every job's: its write answers
 * `{ processed, withData, remaining: boolean }` with no summary, so it is given one. A preview is
 * already in that shape. Anything else is passed on as it came.
 */
export function jobReport(job: Pick<AdminJob, 'countPreview'>, raw: unknown, write: boolean): JobReport {
  const report = (isRecord(raw) ? raw : {}) as JobReport;
  if (!job.countPreview || !write) return report;
  return {
    dryRun: false,
    summary: {
      processed: report.processed ?? null,
      withData: report.withData ?? null,
      moreToProcess: report.remaining === true,
    },
  };
}
/** `summary.remaining`, when the job pages its writes. */
export function remainingOf(report: JobReport | null): number {
  const s = report?.summary;
  return isRecord(s) && typeof s.remaining === 'number' ? s.remaining : 0;
}

/**
 * A write is offered only for a dry run the server confirmed as one, run with the same dates that
 * would be written, after the admin has said a verified snapshot exists and typed the word.
 */
export function canWrite(state: {
  dry: JobReport | null;
  dryParams: JobParams | null;
  params: JobParams;
  snapshot: boolean;
  typed: string;
}): boolean {
  return (
    state.dry?.dryRun === true &&
    state.dryParams !== null &&
    sameParams(state.dryParams, state.params) &&
    state.snapshot &&
    state.typed.trim() === WRITE_PHRASE
  );
}

/** The request client keeps only the status, so the plain-words reason is chosen from it here. */
export function jobFailure(failure: unknown): string {
  if (isClockFailure(failure)) return CLOCK_MESSAGE;
  const status = (failure as { status?: unknown } | null)?.status;
  if (status === 429) return 'Too many requests. Wait a minute and try again.';
  if (status === 409) return 'The server refused this run. Nothing was written.';
  if (status === 400) return 'The server rejected those dates. Nothing was written.';
  if (status === 403) return 'You are not an admin.';
  return 'The run failed. Nothing is known to have been written, so run the dry run again to see where it stands.';
}
