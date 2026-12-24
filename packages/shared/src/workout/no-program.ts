/**
 * #5102: an empty workout, started with no program. It has no program session, so nothing that moves a
 * program may read it: not the next session, the program's week or phase, or the weight a plan loads
 * from. It still counts for history, records, volume, load and streaks.
 *
 * A null `workout_sessions.session_id` does not say this: older rows and other clients' rows have none
 * either, and are matched to a program session by name. So the row is marked in `phase_type`.
 */
export const NO_PROGRAM_PHASE = 'no_program'

/** The name such a workout is logged under. */
export const NO_PROGRAM_WORKOUT_NAME = 'Workout'

export function isNoProgramRow(row: { phaseType?: string | null }): boolean {
  return row.phaseType === NO_PROGRAM_PHASE
}
