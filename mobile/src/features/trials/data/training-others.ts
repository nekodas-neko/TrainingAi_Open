import { sentWhen } from './programme-follow.ts';
import type { SentProgram } from './programs-sent.ts';
import { assignedDay, personName } from './trainer-view.ts';
import type { TrainerRelationshipRow } from './trainer-models.ts';

/**
 * One person in the list of everyone you train (#4612): their name, where their program stands in one line, and one
 * word for it. An absence is said only once the read behind it has answered: until then the line says it is being
 * read, and no status is given.
 */
export type TraineeRead = 'read' | 'reading' | 'failed' | 'unaskable';
export type TraineeStatus = 'Program on' | 'Program off' | 'Not started' | 'Ended';
export type TraineeListRow = { name: string; line: string; status: TraineeStatus | null; spoken: string };

/** Until they accept, the server tells the asker nothing about the person beyond what was typed. */
export const askedRow = (row: TrainerRelationshipRow): TrainerRelationshipRow =>
  row.status === 'pending' ? { ...row, otherUser: { ...row.otherUser, displayName: row.otherUser.displayName ?? 'Someone you asked' } } : row;

const when = (at: string, timezone: string | undefined, today: string) =>
  Number.isNaN(Date.parse(at)) ? 'on a date that could not be read' : sentWhen(assignedDay(at, timezone), today);

export function traineeListRow(
  row: TrainerRelationshipRow,
  programs: readonly SentProgram[] | null,
  read: TraineeRead,
  timezone: string | undefined,
  today: string,
): TraineeListRow {
  const name = personName(askedRow(row).otherUser);
  const done = (line: string, status: TraineeStatus | null): TraineeListRow => ({ name, line, status, spoken: `${name}. ${line}.${status ? ` ${status}.` : ''}` });
  if (row.status === 'revoked') return done('No longer training with you', 'Ended');
  if (row.status === 'pending') return done(`Asked ${when(row.createdAt, timezone, today)}, waiting`, 'Not started');
  if (read === 'unaskable') return done('What you sent them could not be asked for', null);
  if (read === 'failed') return done('What you sent them could not be read', null);
  if (read === 'reading' || !programs) return done('Reading what you sent them', null);
  if (programs.length === 0) return done('Nothing sent yet', 'Not started');
  const latest = [...programs].sort((a, b) => (Date.parse(b.assignedAt) || 0) - (Date.parse(a.assignedAt) || 0))[0]!;
  return done(`${latest.name}, sent ${when(latest.assignedAt, timezone, today)}`, programs.some((program) => program.isActive) ? 'Program on' : 'Program off');
}
