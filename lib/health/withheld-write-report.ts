// One report per person and day for a stored row a pass did not write because a read it is built on
// failed (#4548), so a read that keeps failing all day leaves one `error_events` row, not one per open
// of the app. In memory and bounded; a restart can report a day once more. The shape of the withheld
// week report in `walking-plan-service.ts` (#4546).
import { reportServerError } from '@/lib/observability'

const reported = new Set<string>()
const CAP = 2000

export function reportWithheldOnce(userId: string, day: string, what: string, reads: readonly string[]): void {
  const key = `${what}:${userId}:${day}`
  if (reported.has(key)) return
  if (reported.size >= CAP) reported.clear()
  reported.add(key)
  reportServerError(
    new Error(`${what} not stored for ${day}: a read it is built on failed (${[...reads].sort().join(', ')})`),
    { userId, url: `${what}:lost-read` },
  )
}

/**
 * #4581: the other half. A write that WAS stored, without a read it is built on, because that read fails the
 * same way every time (a refusal would be set aside after five tries and the person's work never stored).
 * One report per person and day, so a read that stays broken leaves a row a day, not one per set.
 */
export function reportStoredWithoutReadOnce(userId: string, day: string, what: string, reads: readonly string[]): void {
  const key = `stored-without-read:${what}:${userId}:${day}`
  if (reported.has(key)) return
  if (reported.size >= CAP) reported.clear()
  reported.add(key)
  reportServerError(
    new Error(`${what} stored for ${day} without a read it is built on, which keeps failing (${[...reads].sort().join(', ')})`),
    { userId, url: `${what}:stored-without-read` },
  )
}

/** Test hook: forget which withheld writes were reported. */
export function resetWithheldWriteReports(): void {
  reported.clear()
}
