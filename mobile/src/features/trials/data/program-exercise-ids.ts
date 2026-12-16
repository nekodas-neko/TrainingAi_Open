import { z } from 'zod';

/**
 * The library exercise ids of one of the person's own programs (#4835), read from `GET /api/trials/program-exercise-ids`.
 * The program read on the phone carries no exercise id (adding one would fail every installed phone's strict schema),
 * so the Trials that match exercises by id read it here and attach the ids to the program they already hold, by
 * position. `exerciseId` is null for an exercise with no library row or a custom one: it is never matched.
 * Held in memory only; the ids are not saved on the phone.
 */
export const programExerciseIdsSchema = z.object({
  sessions: z.array(
    z.object({
      position: z.number().int().nonnegative(),
      exercises: z.array(z.object({ position: z.number().int().nonnegative(), exerciseId: z.string().min(1).nullable() })),
    }),
  ),
});
export type ProgramExerciseIds = z.infer<typeof programExerciseIdsSchema>;

export const programExerciseIdsSpec = (programId: string) => ({
  path: '/api/trials/program-exercise-ids',
  query: { programId },
  ttl: 300_000,
  cache: () => false,
  schema: programExerciseIdsSchema,
});

type ExerciseLike = { position?: number | undefined; deletedAt?: string | null | undefined };
type SessionLike = { position?: number | undefined; deletedAt?: string | null | undefined; exercises?: readonly ExerciseLike[] | undefined };
type ProgramLike = { sessions?: readonly SessionLike[] | undefined };

/**
 * The program with each exercise's `exerciseId` filled from the answer, matched on session position and exercise
 * position. Nothing is guessed: a session whose position is missing on the phone or in the answer, or whose count
 * of live exercises differs between the two (the phone and the server disagree on what is in it), gets no ids, and
 * an exercise the answer has no position for keeps no `exerciseId` at all (unknown). An exercise the answer gives a
 * null for (custom, or no library row) gets `exerciseId: null`: known, and never matched. A caller that needs every
 * exercise's id known treats an unknown one as "not available" and says so.
 */
export function withExerciseIds<P extends ProgramLike>(program: P, answer: ProgramExerciseIds | null | undefined): P {
  if (!answer || !program.sessions) return program;
  const bySession = new Map(answer.sessions.map((session) => [session.position, session.exercises]));
  const sessions = program.sessions.map((session) => {
    if (session.deletedAt || session.position === undefined || !session.exercises) return session;
    const known = bySession.get(session.position);
    const live = session.exercises.filter((exercise) => !exercise.deletedAt);
    if (!known || known.length !== live.length) return session;
    const byPosition = new Map(known.map((exercise) => [exercise.position, exercise.exerciseId]));
    return {
      ...session,
      exercises: session.exercises.map((exercise) => {
        if (exercise.deletedAt || exercise.position === undefined || !byPosition.has(exercise.position)) return exercise;
        return { ...exercise, exerciseId: byPosition.get(exercise.position) ?? null };
      }),
    };
  });
  return { ...program, sessions };
}
