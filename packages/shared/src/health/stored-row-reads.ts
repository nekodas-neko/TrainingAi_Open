// Which reads each stored row of the readiness payload is built on (#4548), the one table both the live
// payload (`lib/health/readiness-payload.ts`) and the day audit (`score-audit/build-day-audit.ts`) read, so
// the two cannot disagree about which lost read stops a write.
//
import { SWITCH_DAY_READ } from './switch-day-read'
import { READ } from './read-names'

/**
 * Which reads each stored row of this payload is built on (#4548). A read that failed in a pass and
 * is named here keeps that row out of `oura_daily_derived` for the pass: the next read rebuilds
 * today's row (a row that does not exist yet is simply not there until a clean read), so nothing built
 * on an empty stand-in is stored.
 *
 * Every other read this payload swallows feeds only a value that is served and never stored here:
 * - 'movement', 'goals', 'treadmill steps': today's live Activity score (so does 'heart rate profile', which
 *   additionally makes yesterday's finalise refuse, and that is named "yesterday's activity" below). It is not
 *   stored by this payload (#2435); a finished day's score is stored by the finalise, which throws on
 *   a lost read of its own (`activity-day-load.ts`) and refuses a stand-in max HR (`maxHrIsUnread`).
 *   Today's `acwr`, which the readiness row does store, is read from sessions and the program only.
 * - 'resting heart rate', 'resting heart rate version': the profile resolver's own marks (an unreadable resting heart
 *   rate, a lost sleep read behind its version key); they shape today's live Activity score only.
 * - 'doses': context in the illness advisory, never an input to a score.
 * - 'activity re-check': only which finished days are scored again behind this read.
 * They are named in `degraded` so the phone keeps its good copy, and do not stop a write.
 */
export const STORED_ROW_READS: Record<'readiness' | 'sleep', readonly string[]> = {
  // The night's recovery index inputs, the device of each night, the previous night's Sleep Score
  // (baselines from older nights), and the previous finished day's Activity score (activity balance).
  readiness: [READ.recoveryContributors, READ.overnightRecovery, SWITCH_DAY_READ, READ.olderSleep, READ.yesterdaysActivity],
  // The Sleep Score's baselines come from the nights before the scored night, and the device each night is
  // credited to. The row is stored only when the scored night is today's (below), and then the 28-day load
  // already holds its whole baseline window, so the separate 'older sleep' read is never made for it.
  sleep: [SWITCH_DAY_READ],
}


/** Whether a lost read of this name keeps a stored readiness or sleep row from being written. */
export function stopsAStoredRow(name: string): boolean {
  return Object.values(STORED_ROW_READS).some(reads => reads.includes(name))
}
