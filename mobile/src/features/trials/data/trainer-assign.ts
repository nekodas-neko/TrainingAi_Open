import { AssignProgramBodySchema, type AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { plural } from '@trainingai/shared/format/plural';
import type { SavedProgram } from '../../workouts/data/models.ts';

const GOALS = ['strength', 'hypertrophy', 'power', 'endurance'] as const;
type Goal = (typeof GOALS)[number];
const isGoal = (value: string | undefined): value is Goal => GOALS.includes(value as Goal);

/**
 * A program of the trainer's own, as the body `POST /api/trainer/trainees/:id/programs` takes. Built
 * field by field, never spread: no program, session, exercise or schedule id is carried over (the
 * server mints them all), a schedule day names its session by position, and the only reference left
 * is `styleId`, the trainer's own progression set, which the server checks and copies. Nothing of the
 * trainer's phases, reminders, start date or "apply prescriptions" setting goes.
 */
export function assignBodyFor(program: SavedProgram): AssignProgramBody {
  const positionOf = new Map<string, number>();
  program.sessions.forEach((session, index) => {
    if (session.id) positionOf.set(session.id, index);
  });
  const { schedule } = program;
  return {
    program: {
      name: program.name,
      ...(isGoal(program.trainingGoal) ? { trainingGoal: program.trainingGoal } : {}),
      totalWeeks: program.totalWeeks ?? null,
      sessionsPerCycle: program.sessionsPerCycle ?? null,
      sessions: program.sessions.map((session, index) => ({
        name: session.name,
        position: session.position ?? index,
        icon: session.icon ?? null,
        timeBudgetMinutes: session.timeBudgetMinutes ?? null,
        exercises: (session.exercises ?? []).map((exercise, at) => ({
          exerciseName: exercise.exerciseName,
          styleId: exercise.styleId ?? null,
          ...(exercise.muscleGroups ? { muscleGroups: [...exercise.muscleGroups] } : {}),
          position: exercise.position ?? at,
          ...(exercise.exerciseRole ? { exerciseRole: exercise.exerciseRole } : {}),
          supersetGroup: exercise.supersetGroup ?? null,
        })),
      })),
      schedule: schedule
        ? {
            type: schedule.type,
            restAfterN: schedule.restAfterN ?? null,
            ...(schedule.days
              ? {
                  days: schedule.days.map((day) => ({
                    dayOfWeek: day.dayOfWeek,
                    sessionIndex: day.sessionId ? (positionOf.get(day.sessionId) ?? null) : null,
                  })),
                }
              : {}),
          }
        : null,
    },
  };
}

export type Assignable =
  | { ok: true; body: AssignProgramBody }
  | { ok: false; reason: string };

/** Whether a program can be sent as built, with the plain reason when it cannot. */
export function assignable(program: SavedProgram): Assignable {
  if (program.sessions.length === 0) return { ok: false, reason: 'It has no sessions yet.' };
  const body = assignBodyFor(program);
  const checked = AssignProgramBodySchema.safeParse(body);
  if (checked.success) return { ok: true, body: checked.data };
  const paths = checked.error.issues.map((issue) => issue.path.join('.'));
  if (paths.some((path) => path.endsWith('styleId'))) {
    return { ok: false, reason: 'It uses a progression set that has not been saved yet.' };
  }
  return { ok: false, reason: 'It is too big or too unusual to send as built.' };
}

/** What the review screen lists: exactly what is in the body, in words. */
export function reviewLines(body: AssignProgramBody, traineeName: string): string[] {
  const { program } = body;
  const exercises = program.sessions.reduce((sum, session) => sum + session.exercises.length, 0);
  const styles = new Set(program.sessions.flatMap((session) => session.exercises.map((e) => e.styleId).filter(Boolean)));
  const lines = [
    `${plural(program.sessions.length, 'session', 'sessions')} and ${plural(exercises, 'exercise', 'exercises')}`,
  ];
  if (styles.size > 0) lines.push(`${plural(styles.size, 'progression set', 'progression sets')}, copied into ${traineeName}’s account`);
  if (program.schedule) lines.push(program.schedule.type === 'weekly' ? 'A weekly schedule' : 'A rotation schedule');
  return lines;
}

/** One line per session: its name and what is in it. */
export function sessionLines(body: AssignProgramBody): { name: string; exercises: string }[] {
  return body.program.sessions.map((session) => ({
    name: session.name,
    exercises: session.exercises.map((exercise) => exercise.exerciseName).join(', ') || 'No exercises',
  }));
}

/** What is not sent, said once on the review screen so nobody assumes it is. */
export const NOT_SENT =
  'Not sent: phases, reminders, start dates, or anything from your own training. The program arrives switched off, so their current program keeps running until they choose to start it.';

/**
 * The programs the signed-in account built, newest work first: a row that names another account is
 * never offered, and nor is a program a trainer sent (it is in this account, but it is the trainer's work).
 */
export function ownPrograms(
  programs: readonly SavedProgram[] | undefined,
  userId: string | null,
  receivedProgramIds: readonly string[] = [],
): SavedProgram[] {
  if (!programs || !userId) return [];
  const received = new Set(receivedProgramIds);
  return programs.filter((program) => (!program.userId || program.userId === userId) && !received.has(program.id));
}
