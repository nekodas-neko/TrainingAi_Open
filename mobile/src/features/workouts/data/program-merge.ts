// #5099: a program save refused because the program changed since it was read, merged onto the
// program as it now is.
import { ProgramWriteSchema } from '@trainingai/shared/validation/program-write';
import { draftConflicts, draftText, mergeDraft } from './draft-rules.ts';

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
    // The server fills in what the phone left out: null, false and an empty list say the same as
    // no key at all. It also hands the days back in no particular order.
    for (const key of Object.keys(days) as (keyof typeof days)[]) {
      const value = days[key];
      if (value === null || value === false || (Array.isArray(value) && !value.length)) {
        delete days[key];
      }
    }
    if (days.days) {
      days.days = days.days
        .map(({ sessionId, ...day }) => ({ ...day, ...(sessionId ? { sessionId } : {}) }))
        .sort((a, b) => a.dayOfWeek - b.dayOfWeek);
    }
  }
  return {
    ...fields,
    // #5365: the server leaves an automatic block length out. Null says the same, and clears one.
    blockWeeks: fields.blockWeeks ?? null,
    schedule: days,
    sessions: (sessions ?? []).map(({ programId: _, exercises, ...session }) => ({
      ...session,
      exercises: (exercises ?? []).map(({ sessionId: __, ...exercise }) => exercise),
    })),
  };
}

function compared(base: unknown, mine: unknown, current: unknown) {
  const [seed, edit, saved] = [editable(base), editable(mine), editable(current)];
  // The editor keeps the cycle length equal to the session count, so it follows the merged list.
  const counted = edit.sessionsPerCycle === edit.sessions.length;
  if (counted) for (const each of [seed, edit, saved]) delete each.sessionsPerCycle;
  return { seed, edit, saved, counted };
}

/** `mine`, edited from `base`, laid over `current`. Where both changed the same thing, `mine` stands. */
export function layProgramEdit(base: unknown, mine: unknown, current: unknown) {
  const { seed, edit, saved, counted } = compared(base, mine, current);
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

/** As `layProgramEdit`, but null when both changed the same thing. */
export function mergeProgramEdit(base: unknown, mine: unknown, current: unknown) {
  const { seed, edit, saved } = compared(base, mine, current);
  return draftConflicts(seed, edit, saved) ? null : layProgramEdit(base, mine, current);
}

/** Whether two programs say the same thing, the server's stamps and ids aside. */
export function sameProgramContent(a: unknown, b: unknown) {
  return draftText(editable(a)) === draftText(editable(b));
}

/** Whether `current` already holds every change `posted` made to `base`: the server took it. */
export function holdsEdit(base: unknown, posted: unknown, current: unknown) {
  const { seed, edit, saved } = compared(base, posted, current);
  return draftText(mergeDraft(seed, edit, saved)) === draftText(saved);
}
