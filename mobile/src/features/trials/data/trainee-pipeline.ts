import { sentWhen } from './programme-follow.ts';
import type { SentProgram } from './programs-sent.ts';
import { assignedDay, personName } from './trainer-view.ts';
import type { TrainerRelationshipRow } from './trainer-models.ts';

/**
 * Trainee pipeline (#4840): for a trainer, one row per person with the furthest stage the relationship has reached and
 * how long ago (asked, accepted, program sent, on); for a trainee, the requests still waiting on them. It reads only the
 * trainer's relationships list and, per accepted trainee, the programs this trainer sent (the reads Programs I have sent
 * makes). It chases nobody and sends nothing, and an ended relationship reads "ended" with no reason.
 */
export type PipelineStage = 'asked' | 'accepted' | 'sent' | 'on' | 'ended';

export type PipelineRow = {
  /** The relationship's own id, never an account's. */
  key: string;
  name: string;
  stage: PipelineStage;
  /** What follows the name: "asked 9 days ago, accepted, last changed 8 days ago, program sent 5 days ago, on." */
  line: string;
  /** The row as TalkBack reads it, one stop: "Priya Test: asked …". */
  spoken: string;
};

const dayOf = (at: string, timezone: string | undefined): string | null => (Number.isNaN(Date.parse(at)) ? null : assignedDay(at, timezone));

/** "asked 9 days ago", or just "asked" when the date cannot be read, so a bad date is never turned into a number. */
const stageWhen = (word: string, at: string, timezone: string | undefined, today: string) => {
  const day = dayOf(at, timezone);
  return day ? `${word} ${sentWhen(day, today)}` : `${word}, date unknown`;
};

/**
 * One person's row. `programs` is what this trainer has sent them, or null while that has not been read (or could not
 * be): the row then stops at the stage the relationship list itself proves.
 */
export function pipelineRow(
  row: TrainerRelationshipRow,
  programs: readonly SentProgram[] | null,
  timezone: string | undefined,
  today: string,
): PipelineRow {
  const name = personName(row.otherUser);
  const done = (stage: PipelineStage, line: string): PipelineRow => ({ key: row.id, name, stage, line, spoken: `${name}: ${line}` });
  if (row.status === 'revoked') return done('ended', 'ended.');
  const asked = stageWhen('asked', row.createdAt, timezone, today);
  if (row.status === 'pending') return done('asked', `${asked}, waiting.`);
  // The row has no accepted-at time, only `updatedAt`, which moves on any later change: so it is said as "last changed",
  // never as "accepted N days ago".
  const changedDay = dayOf(row.updatedAt, timezone);
  const accepted = changedDay ? `accepted, last changed ${sentWhen(changedDay, today)}` : 'accepted';
  if (!programs || programs.length === 0) return done('accepted', `${asked}, ${accepted}.`);
  const latest = [...programs].sort((a, b) => (Date.parse(b.assignedAt) || 0) - (Date.parse(a.assignedAt) || 0))[0]!;
  const sent = stageWhen('program sent', latest.assignedAt, timezone, today);
  const on = programs.some((program) => program.isActive);
  return done(on ? 'on' : 'sent', `${asked}, ${accepted}, ${sent}, ${on ? 'on' : 'off'}.`);
}

/**
 * The trainer's own rows, one per person: a person who was asked, ended and asked again appears once, by the latest
 * request. Rows that do not name this account as the trainer are never shown as yours. Newest request first.
 */
export function trainerRows(rows: readonly TrainerRelationshipRow[] | undefined, userId: string | null): TrainerRelationshipRow[] {
  if (!rows || !userId) return [];
  const latest = new Map<string, TrainerRelationshipRow>();
  for (const row of rows) {
    if (row.trainerId !== userId) continue;
    const who = row.traineeId ?? row.id;
    const seen = latest.get(who);
    if (!seen || (Date.parse(row.createdAt) || 0) > (Date.parse(seen.createdAt) || 0)) latest.set(who, row);
  }
  return [...latest.values()].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

export type WaitingRequest = { key: string; line: string };

/** Requests from someone who asks to train you and has not been answered, newest first: "Sam asked to train you 3 days ago." */
export function waitingRequests(
  rows: readonly TrainerRelationshipRow[] | undefined,
  userId: string | null,
  timezone: string | undefined,
  today: string,
): WaitingRequest[] {
  if (!rows || !userId) return [];
  return rows
    .filter((row) => row.status === 'pending' && row.traineeId === userId && row.trainerId !== userId)
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .map((row) => {
      const day = dayOf(row.createdAt, timezone);
      return { key: row.id, line: `${personName(row.otherUser)} asked to train you${day ? ` ${sentWhen(day, today)}` : ''}.` };
    });
}

/** Said when there are no people you train and no request waiting on you. */
export const NO_PIPELINE_LINE = 'You are not training anyone and no request is waiting on you.';

/** Said under the page: where the rows come from, and that nothing is asked, chased or sent. */
export const PIPELINE_NOTE =
  'From your trainer list and the programs you sent. Nothing about how anyone trains is read. Nothing here asks, reminds or messages anyone. “On” means one of the programs you sent is switched on in their account; “off” means none is.';

/** Said under a row whose programs could not be read, so the row is not taken for the whole story. */
export const programsUnreadableLine = (name: string) => `Couldn’t load the programs sent to ${name}. Check your connection and try again.`;
