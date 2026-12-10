/**
 * #2377 — command-line entry for the shadow readiness replay. Bundled and run by
 * `scripts/shadow-readiness-replay.mjs`; not imported by the app.
 *
 *   node scripts/shadow-readiness-replay.mjs --user <uuid> --from YYYY-MM-DD --to YYYY-MM-DD [--write] [--tz Area/City]
 *
 * Dry run unless `--write`. It refuses any database that is not on this machine: the production
 * comparison is a read-only SQL query for the owner (in the PR), never a write from here.
 */
import { replayShadowReadiness } from '@/lib/health/shadow-readiness-service'
import { replayReportLines } from '@/lib/health/shadow-readiness-replay-report'
import { isCalendarDate } from '@trainingai/shared/date-utils'
import { logError } from '@/lib/observability/log-error'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function assertLocalDatabase(): void {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required (pass it explicitly).')
  const host = new URL(url).hostname
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing ${host}: the replay only runs against a local database.`)
  }
}


async function main(): Promise<void> {
  assertLocalDatabase()
  const userId = arg('user')
  const from = arg('from')
  const to = arg('to')
  if (!userId || !from || !to || !isCalendarDate(from) || !isCalendarDate(to)) {
    throw new Error('Usage: --user <uuid> --from YYYY-MM-DD --to YYYY-MM-DD [--write] [--tz Area/City]')
  }
  const write = process.argv.includes('--write')
  const result = await replayShadowReadiness(userId, from, to, { tz: arg('tz'), write })

  for (const line of replayReportLines(result)) console.info(line)
}

main()
  .then(() => process.exit(0))
  .catch(err => {
    logError('shadow-readiness-replay failed:', err)
    process.exit(1)
  })
