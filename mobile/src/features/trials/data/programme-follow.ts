import { daysBetweenDateStrs } from '@trainingai/shared/date-utils';
import type { ReceivedAssignment } from './trainer-models.ts';
import { assignedDay, receivedFrom, receivedProgram } from './trainer-view.ts';

/**
 * Trainer programme follow-through, trainee side only (#4795). For each programme a trainer sent you: when it
 * arrived and whether it is on. The sessions finished against it cannot be counted on the phone today: no read the
 * phone makes carries the programme a finished session came from, so this shows arrival and active and says so.
 * Nothing here is added for a trainer to see, and nothing about your sessions is read.
 */
export type FollowRow = {
  key: string;
  /** "From Sam, 4-week strength". */
  title: string;
  /** "Sent 3 days ago, active." */
  line: string;
  /** What TalkBack reads for the row. */
  spoken: string;
  active: boolean;
};

export const sentWhen = (sentDay: string, today: string): string => {
  const days = daysBetweenDateStrs(sentDay, today);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
};

/** The rows, newest sent first. A programme is on when the server says so or the phone's own copy does. */
export function followRows(
  assignments: readonly ReceivedAssignment[],
  programs: readonly { id?: string | undefined; userId?: string | undefined; isActive?: boolean | undefined }[] | undefined,
  userId: string | null,
  timezone: string | undefined,
  today: string,
  resolve?: (id: string) => string,
): FollowRow[] {
  return [...assignments]
    .sort((a, b) => Date.parse(b.assignedAt) - Date.parse(a.assignedAt))
    .map((assignment) => {
      const copy = receivedProgram(programs, assignment, userId, resolve);
      const active = assignment.isActive || copy?.isActive === true;
      const sent = sentWhen(assignedDay(assignment.assignedAt, timezone), today);
      const title = `From ${receivedFrom(assignment)}, ${assignment.name}`;
      const line = `Sent ${sent}, ${active ? 'active' : 'not active'}.`;
      return { key: assignment.assignmentId, title, line, spoken: `${title}. ${line}`, active };
    });
}

/** Said under the list, so nobody reads a missing count as zero sessions done. */
export const FOLLOW_NOTE =
  'Sessions finished against each program are not counted yet: this phone does not know which program a finished workout came from. Only you see this.';
