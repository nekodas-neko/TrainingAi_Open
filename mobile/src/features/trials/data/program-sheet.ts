import { plural } from '@trainingai/shared/format/plural';
import { getScheduledSessionsPerWeekFor } from '@trainingai/shared/schedule-utils';
import { WEEKDAYS } from './best-time';

/**
 * Program sheet (#4833): one of the person's own programs as a plain-text sheet to copy or share. At the top five
 * counts (sessions, days a week, exercises, main exercises, muscle groups), then each session with its time budget
 * and weekdays and its exercises in order, each with its role and muscles. Only what the program stores is printed:
 * the program holds no sets or reps, so none are printed and none are worked out. Rows marked deleted are left out;
 * the program read already sends live rows only. Nothing here is sent anywhere; the person chooses where it goes.
 */
type ExerciseLike = {
  id?: string | undefined;
  exerciseName: string;
  muscleGroups?: readonly string[] | undefined;
  position?: number | undefined;
  exerciseRole?: 'primary' | 'secondary' | 'accessory' | undefined;
  supersetGroup?: number | null | undefined;
  deletedAt?: string | null | undefined;
};
type SessionLike = {
  id?: string | undefined;
  name: string;
  position?: number | undefined;
  timeBudgetMinutes?: number | null | undefined;
  exercises?: readonly ExerciseLike[] | undefined;
  deletedAt?: string | null | undefined;
};
export type SheetProgram = {
  id?: string | undefined;
  name: string;
  isActive?: boolean | undefined;
  sessions?: readonly SessionLike[] | undefined;
  schedule?:
    | {
        type: 'weekly' | 'rotation';
        restAfterN?: number | null | undefined;
        days?: readonly { dayOfWeek: number; sessionId?: string | null | undefined }[] | null | undefined;
      }
    | null
    | undefined;
};

export const ROLE_WORD = { primary: 'main', secondary: 'secondary', accessory: 'accessory' } as const;

const byPosition = <T extends { position?: number | undefined }>(rows: readonly T[]) => [...rows].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
const live = <T extends { deletedAt?: string | null | undefined }>(rows: readonly T[] | undefined) => (rows ?? []).filter((row) => !row.deletedAt);
const list = (words: readonly string[]) => (words.length <= 2 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

export type SheetCounts = { sessions: number; daysPerWeek: number | null; exercises: number; main: number; muscles: number };

/** The days a week the schedule gives: its ticked weekdays, or the rotation's rest cadence; null when none is set. */
export function daysPerWeek(program: SheetProgram): number | null {
  const schedule = program.schedule;
  if (!schedule) return null;
  if (schedule.type === 'weekly') return schedule.days?.length ?? null;
  return schedule.restAfterN ? getScheduledSessionsPerWeekFor(schedule) : null;
}

export function sheetCounts(program: SheetProgram): SheetCounts {
  const sessions = live(program.sessions);
  const exercises = sessions.flatMap((session) => live(session.exercises));
  const muscles = new Set(exercises.flatMap((exercise) => (exercise.muscleGroups ?? []).map((m) => m.trim().toLowerCase()).filter(Boolean)));
  return {
    sessions: sessions.length,
    daysPerWeek: daysPerWeek(program),
    exercises: exercises.length,
    main: exercises.filter((exercise) => exercise.exerciseRole === 'primary').length,
    muscles: muscles.size,
  };
}

/** The five counts as five short lines, as they show and as TalkBack reads them. */
export function countLines(counts: SheetCounts): string[] {
  return [
    plural(counts.sessions, 'session', 'sessions'),
    counts.daysPerWeek === null ? 'No days a week set' : plural(counts.daysPerWeek, 'day a week', 'days a week'),
    plural(counts.exercises, 'exercise', 'exercises'),
    `${counts.main} main`,
    plural(counts.muscles, 'muscle group', 'muscle groups'),
  ];
}

export type SheetExercise = { text: string };
export type SheetSession = { key: string; title: string; when: string; lines: string[]; label: string };
export type Sheet = {
  name: string;
  counts: SheetCounts;
  countLines: string[];
  schedule: string;
  sessions: SheetSession[];
  text: string;
};

const SUPERSET = (index: number) => String.fromCharCode(65 + (index % 26));

/** The weekdays a session is scheduled on, as words, or why it has none. */
function weekdaysOf(program: SheetProgram, sessionId: string | undefined): string {
  const days = program.schedule?.type === 'weekly' ? (program.schedule.days ?? []) : [];
  const mine = sessionId ? [...new Set(days.filter((day) => day.sessionId === sessionId).map((day) => day.dayOfWeek))].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b) : [];
  return mine.length === 0 ? 'No set weekday' : list(mine.map((day) => WEEKDAYS[day]));
}

function scheduleLine(program: SheetProgram): string {
  const schedule = program.schedule;
  if (!schedule) return 'Schedule: none set.';
  if (schedule.type === 'rotation') {
    return schedule.restAfterN ? `Schedule: a rest day after every ${plural(schedule.restAfterN, 'session', 'sessions')}, not set to weekdays.` : 'Schedule: a rotation, not set to weekdays.';
  }
  const days = [...new Set((schedule.days ?? []).map((day) => day.dayOfWeek))].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  return days.length === 0 ? 'Schedule: weekly, no days ticked.' : `Schedule: ${list(days.map((day) => WEEKDAYS[day]))}.`;
}

export const SHEET_NO_SETS = 'Sets and reps are not stored in the program, so none are listed.';

export function programSheet(program: SheetProgram): Sheet {
  const counts = sheetCounts(program);
  const lines = countLines(counts);
  const schedule = scheduleLine(program);
  const sessions = byPosition(live(program.sessions)).map((session, sessionIndex): SheetSession => {
    const exercises = byPosition(live(session.exercises));
    const groups: number[] = [];
    const budget = typeof session.timeBudgetMinutes === 'number' && session.timeBudgetMinutes > 0 ? `about ${session.timeBudgetMinutes} min` : null;
    const when = [budget, weekdaysOf(program, session.id)].filter(Boolean).join(', ');
    const rows = exercises.map((exercise, index) => {
      const muscles = [...new Set((exercise.muscleGroups ?? []).map((m) => m.trim()).filter(Boolean))];
      let superset = '';
      if (typeof exercise.supersetGroup === 'number') {
        if (!groups.includes(exercise.supersetGroup)) groups.push(exercise.supersetGroup);
        superset = `superset ${SUPERSET(groups.indexOf(exercise.supersetGroup))}`;
      }
      const role = exercise.exerciseRole ? ROLE_WORD[exercise.exerciseRole] : null;
      const parts = [role, superset || null, muscles.length > 0 ? list(muscles) : null].filter((part): part is string => !!part);
      return `${index + 1}. ${exercise.exerciseName}${parts.length > 0 ? `, ${parts.join(', ')}` : ''}`;
    });
    const title = `${session.name}`;
    return {
      key: session.id ?? `${sessionIndex}:${session.name}`,
      title,
      when,
      lines: rows.length > 0 ? rows : ['No exercises yet'],
      label: `${title}. ${when}. ${rows.length > 0 ? rows.join('. ') : 'No exercises yet'}.`,
    };
  });
  const text = [
    program.name,
    `${lines.join(', ')}.`,
    schedule,
    ...sessions.flatMap((session) => ['', `${session.title} (${session.when})`, ...session.lines]),
    '',
    SHEET_NO_SETS,
  ].join('\n');
  return { name: program.name, counts, countLines: lines, schedule, sessions, text };
}

export const SHEET_NOTE = 'Your own programs, and any a trainer sent you. The sheet lists what the program stores: sessions, exercises in order, each one’s role and muscles, the weekdays and the time budget. Nothing is sent until you choose where to share it.';
