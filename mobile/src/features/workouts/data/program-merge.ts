// #5099: a program save refused because the program changed since it was read, merged onto the
// program as it now is.
import { ProgramWriteSchema } from '@trainingai/shared/validation/program-write';
import { draftConflicts, mergeDraft } from './draft-rules.ts';

/** What the person reads when both sides changed the same thing. */
export const PROGRAM_CHANGED_ELSEWHERE =
  'This program was changed elsewhere, so it was not saved. Check your edits and save again.';

type Program = Record<string, unknown> & { sessions: { exercises?: unknown[] }[] };

// The fields a person edits: not the stamps, the owner or the ids the server gives out on a save.
function editable(value: unknown): Program {
  const { schedule, sessions, ...fields } = ProgramWriteSchema.parse(value);
  for (const key of ['userId', 'createdAt', 'updatedAt'] as const) delete fields[key];
  const days = schedule ? { ...schedule } : null;
  if (days) {
    delete days.id;
    delete days.programId;
  }
  return {
    ...fields,
    schedule: days,
    sessions: (sessions ?? []).map(({ programId: _, exercises, ...session }) => ({
      ...session,
      exercises: (exercises ?? []).map(({ sessionId: __, ...exercise }) => exercise),
    })),
  };
}

/** `mine`, edited from `base`, laid over `current`; null when both changed the same thing. */
export function mergeProgramEdit(base: unknown, mine: unknown, current: unknown) {
  const [seed, edit, saved] = [editable(base), editable(mine), editable(current)];
  // The editor keeps the cycle length equal to the session count, so it follows the merged list.
  const counted = edit.sessionsPerCycle === edit.sessions.length;
  if (counted) for (const each of [seed, edit, saved]) delete each.sessionsPerCycle;
  if (draftConflicts(seed, edit, saved)) return null;
  const merged = mergeDraft(seed, edit, saved);
  // A row's place is its index, on both sides' rows alike.
  const sessions = merged.sessions.map((session, position) => ({
    ...session,
    position,
    exercises: (session.exercises ?? []).map((exercise, at) => ({
      ...(exercise as object),
      position: at,
    })),
  }));
  return { ...merged, sessions, ...(counted ? { sessionsPerCycle: sessions.length } : {}) };
}
