// The phone asks for last night (#5262). Webhooks are the feed and the daily reconciliation the
// safety net, but the net runs on a timer that restarts with each deploy: after a missed event, last
// night could wait until that hour. This runs the same read for one user on request.
import type { WorkoutRepository } from '@/lib/data/repository'
import { rateLimit } from '@/lib/rate-limit'
import { isOuraReadRunning } from './backfill'
import { ouraOAuthConfig } from './config'
import { reportOuraCloudIssue } from './report'
import { RECONCILE_DAYS, reconcileOuraUser, type ReconcileDeps } from './reconcile'
import { getOuraConnection } from './tokens'

export const OURA_REFRESH_INTERVAL_MS = 15 * 60 * 1000

export type OuraRefreshStatus = 'started' | 'running' | 'too_soon' | 'not_connected'

/**
 * Starts a `RECONCILE_DAYS` read for `userId` in the background and says whether it did. At most one
 * per user per `OURA_REFRESH_INTERVAL_MS`, and none while another read for them runs.
 */
export async function requestOuraRefresh(
  repo: WorkoutRepository, userId: string, deps: Pick<ReconcileDeps, 'backfill' | 'now'> = {},
): Promise<OuraRefreshStatus> {
  const config = ouraOAuthConfig()
  if (!config || !(await getOuraConnection(repo, userId)).connected) return 'not_connected'
  // Before the limit, so being told "running" does not use up the next quarter hour.
  if (isOuraReadRunning(userId)) return 'running'
  if (!rateLimit(`oura-refresh:${userId}`, 1, OURA_REFRESH_INTERVAL_MS)) return 'too_soon'
  reconcileOuraUser({ ...deps, repo, config }, userId, () => RECONCILE_DAYS).catch(err => {
    reportOuraCloudIssue('reconcile:error', err instanceof Error ? err.message : 'unknown', { userId })
  })
  return 'started'
}
