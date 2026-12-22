// The one read of "the local day the user switched to the Oura API" that says when it failed (#4548).
//
// A lookup that threw was answered `null`, and `null` means "no switch": the ring's own rows stand as
// they did before the switch existed. For an account past its switch day that is the wrong side of
// the boundary (the ring's rows after it are partial leftovers), so one failed read showed leftover
// daytime stress as today's, left a night's device unnamed in a sleep read, and was stored.
//
// This changes nothing about what `null` means or about any date. A caller keeps the same `day` it
// always had on a failed read (null) and reads `ok` to decide: a path that stores withholds or fails,
// a display route names it as `degraded: ['switch day']` (the name `weekly-digest` already used).
// An account with no switch day (never connected) is a read that answers null and resolves: `ok`.
import type { WorkoutRepository } from '@/lib/data/repository'
import { READ } from './read-names'

/** The name a marked answer carries for this read. */
export const SWITCH_DAY_READ = READ.switchDay

export async function readSwitchDay(
  repo: Pick<WorkoutRepository, 'getOuraCloudSwitchDay'>,
  userId: string,
): Promise<{ day: string | null; ok: boolean }> {
  try {
    return { day: await repo.getOuraCloudSwitchDay(userId), ok: true }
  } catch {
    return { day: null, ok: false }
  }
}
