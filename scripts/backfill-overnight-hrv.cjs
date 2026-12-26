#!/usr/bin/env node
/**
 * Issue 3374 — a repair tool: fills or corrects `sleep_sessions.overnight_hrv_ms` for past nights from the
 * stored 5-minute series. No release needs it: every sync fills a person's past nights before it writes.
 *
 *   node scripts/backfill-overnight-hrv.cjs            # dry run: counts what would change, writes nothing
 *   node scripts/backfill-overnight-hrv.cjs --apply    # writes it
 *
 * Runs against `DATABASE_URL`. Against production it needs the owner's go-ahead and a verified snapshot
 * first. Prints counts only, never a night's value. It does not re-score stored Sleep Scores.
 */
const path = require('path')
const { execFileSync } = require('child_process')

const UNDO = 'To undo: roll back to 1.557.0, then run ' +
  '"UPDATE sleep_sessions SET overnight_hrv_ms = NULL WHERE overnight_hrv_ms IS NOT NULL". ' +
  'On this release the next sync fills it again. Stored Sleep Scores are not touched either way.'

async function main() {
  const args = process.argv.slice(2)
  const unknown = args.filter(a => a !== '--apply')
  if (unknown.length) throw new Error(`unknown argument: ${unknown[0]}`)
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
  const root = path.resolve(__dirname, '..')
  const file = path.join(root, 'node_modules/.cache/backfill-overnight-hrv/entry.cjs')
  const win = process.platform === 'win32'
  execFileSync(win ? 'npx.cmd' : 'npx', ['esbuild', path.join(__dirname, 'backfill-overnight-hrv-entry.ts'),
    '--bundle', '--format=cjs', '--platform=node', '--external:pg-native', '--tsconfig=tsconfig.json', '--log-level=error', `--outfile=${file}`],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], shell: win })
  const { backfillOvernightHrv, closePool } = require(file)
  try {
    const r = await backfillOvernightHrv({ apply: args.includes('--apply') })
    console.log(`${r.applied ? 'APPLIED' : 'DRY RUN, nothing written'}: ${r.users} user(s), ${r.nights} night(s) looked at; ` +
      `${r.filled} to fill, ${r.changed} to change, ${r.cleared} to clear`)
    console.log(UNDO)
  } finally {
    await closePool()
  }
}

main().catch(err => {
  console.error(`backfill-overnight-hrv: ${err.message}`)
  process.exit(1)
})
