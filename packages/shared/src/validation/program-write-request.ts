import { WorkoutTemplateWriteSchema } from './program-write'
import { hasVisibleCharacter, BLANK_EXERCISE_NAME_MESSAGE } from './visible-name'

/**
 * #4129: what the SERVER accepts on `POST /api/workout-templates`. A lift needs a name with something
 * a person can see, but that rule sits here and not on `ProgramWriteSchema` (in `program-write.ts`): the native app parses
 * the program LIST response, its cached copy and its queued `program_save` commands with
 * `ProgramWriteSchema`, so a write rule on that shape would stop the whole list loading for one
 * stored blank lift. Reads and queued commands must keep parsing what they parsed before; only a
 * request the server is about to store is refused. Server routes use this; `mobile/` never imports this file (a root test checks).
 */
export const BLANK_PROGRAM_NAME_MESSAGE = 'Give the program a name'
export const BLANK_SESSION_NAME_MESSAGE = 'Give the session a name'

export const WorkoutTemplateWriteRequestSchema = WorkoutTemplateWriteSchema.superRefine((body, ctx) => {
  // #4132: a program or session name with nothing visible in it. Same reasoning as the lift's name:
  // a write rule, so it lives here and not on the shape the native app reads with.
  if (body.program && !hasVisibleCharacter(body.program.name)) {
    ctx.addIssue({ code: 'custom', message: BLANK_PROGRAM_NAME_MESSAGE, path: ['program', 'name'] })
  }
  body.program?.sessions?.forEach((session, si) => {
    if (!hasVisibleCharacter(session.name)) {
      ctx.addIssue({ code: 'custom', message: BLANK_SESSION_NAME_MESSAGE, path: ['program', 'sessions', si, 'name'] })
    }
    // #4133: `program_sessions.position` is NOT NULL. A session without one is the caller's mistake: a 400
    // that names the field, never a database error.
    if (session.position === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Each session needs a position', path: ['program', 'sessions', si, 'position'] })
    }
    session.exercises?.forEach((ex, ei) => {
      // Same column constraint on `session_exercises.position`.
      if (ex.position === undefined) {
        ctx.addIssue({ code: 'custom', message: 'Each lift needs a position', path: ['program', 'sessions', si, 'exercises', ei, 'position'] })
      }
      if (!hasVisibleCharacter(ex.exerciseName)) {
        ctx.addIssue({
          code: 'custom',
          message: BLANK_EXERCISE_NAME_MESSAGE,
          path: ['program', 'sessions', si, 'exercises', ei, 'exerciseName'],
        })
      }
    })
  })
}).transform(body => {
  // #4133: a lift with no `muscleGroups` is a lift with none listed, saved as `[]`; `saveProgram` maps over
  // the array. Done here, on the write path only, so the read shapes the native app parses are unchanged.
  if (!body.program?.sessions) return body
  return {
    ...body,
    program: {
      ...body.program,
      sessions: body.program.sessions.map(session => session.exercises
        ? { ...session, exercises: session.exercises.map(ex => ({ ...ex, muscleGroups: ex.muscleGroups ?? [] })) }
        : session),
    },
  }
})
