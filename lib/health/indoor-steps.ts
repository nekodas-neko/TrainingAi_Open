// The one read of "the logged activities whose steps join a day's step count" that says when it
// failed (#4547). Treadmill (indoor) steps are added to each day's count by `dayStepCountsByDate` /
// `dayStepCount`; when this read was caught and answered `[]`, the day's steps came out lower by
// exactly those steps and read as settled. Callers keep the empty value, so no number changes on a
// healthy read, and use `ok` to name the loss ('treadmill steps') or to say it to the Coach.
//
// No treadmill session, no wearable, or a new account is a read that answers nothing, not a failure:
// `ok` is false only when the read rejected.
import type { WorkoutRepository } from '@/lib/data'
import { READ } from '@trainingai/shared/health/read-names'

type Repo = Pick<WorkoutRepository, 'listActivityLogs'>
export type ActivityLogsRead = Awaited<ReturnType<WorkoutRepository['listActivityLogs']>>

export const TREADMILL_STEPS_READ = READ.treadmillSteps

export async function readIndoorSteps(
  repo: Repo,
  userId: string,
  from: string,
  to: string,
): Promise<{ logs: ActivityLogsRead; ok: boolean; error?: unknown }> {
  try {
    return { logs: await repo.listActivityLogs(userId, from, to), ok: true }
  } catch (error) {
    // The error is handed back so the caller can report the loss once (#4579); it is never served.
    return { logs: [], ok: false, error }
  }
}
