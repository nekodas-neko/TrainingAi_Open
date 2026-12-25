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

/**
 * #5150: the names trained on each day, and the ones among them that only empty workouts gave that day.
 * A program session may be called "Workout" too, so those must not mark it done.
 */
export function collectDayNames(rows: readonly { dateKey: string; sessionName: string; phaseType?: string | null }[]) {
  const days: Record<string, string[]> = {}
  const program: Record<string, Set<string>> = {}
  for (const row of rows) {
    const names = days[row.dateKey] ?? (days[row.dateKey] = [])
    if (!names.includes(row.sessionName)) names.push(row.sessionName)
    if (!isNoProgramRow(row)) (program[row.dateKey] ?? (program[row.dateKey] = new Set())).add(row.sessionName)
  }
  const emptyOnly: Record<string, string[]> = {}
  for (const [date, names] of Object.entries(days)) {
    const only = names.filter(name => !program[date]?.has(name))
    if (only.length > 0) emptyOnly[date] = only
  }
  return { days, emptyOnly }
}

/** A list of days with the names that may mark a program session done: without the empty-workout-only ones. */
export function programMatchNames(
  days: Record<string, string[]>, emptyOnly: Record<string, string[]> | undefined,
): Record<string, string[]> {
  if (!emptyOnly) return days
  return Object.fromEntries(Object.entries(days).map(([date, names]) =>
    [date, names.filter(name => !emptyOnly[date]?.includes(name))]))
}
