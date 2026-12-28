#!/usr/bin/env node
/**
 * Issue 5236 — what "a day above the expected maximum needs a second day" moves. READ-ONLY: reads
 * one file and opens no database.
 *
 *   node scripts/tuning/max-hr-two-days-5236.cjs <export.json>
 *
 * The export is the result of `max-hr-two-days-5236.sql` (its one JSON value, or the db-query answer
 * holding it). It prints counts only: no bpm and no date.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

function bundle() {
  const root = path.resolve(__dirname, '../..')
  const file = path.join(root, 'node_modules/.cache/max-hr-two-days/entry.cjs')
  const win = process.platform === 'win32'
  execFileSync(win ? 'npx.cmd' : 'npx', ['esbuild', path.join(__dirname, 'max-hr-two-days-5236-entry.ts'),
    '--bundle', '--format=cjs', '--platform=node', '--tsconfig=tsconfig.json', '--log-level=error', `--outfile=${file}`],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], shell: win })
  return require(file)
}

/** The export itself, wherever a query tool wrapped it. */
function findExport(value) {
  if (typeof value === 'string') { try { return findExport(JSON.parse(value)) } catch { return null } }
  if (!value || typeof value !== 'object') return null
  if ('expectedMax' in value && 'rows' in value) return value
  for (const inner of Object.values(value)) { const found = findExport(inner); if (found) return found }
  return null
}

function main() {
  const [, , file] = process.argv
  if (!file) throw new Error('usage: max-hr-two-days-5236.cjs <export.json>')
  // A parse error would quote the file, which is private, so it is replaced.
  const data = findExport(fs.readFileSync(file, 'utf8'))
  if (!data) throw new Error('no export found in that file')
  const r = bundle().countTwoDayRule(data)
  console.log(`days over the expected maximum: ${r.daysOverExpected}`)
  console.log(`maximum changes: ${r.maximumChanges ? 'yes' : 'no'}`)
  console.log(`days gaining at least 1 moderate minute: ${r.daysGainingAtLeast1}`)
  console.log(`days gaining at least 5 moderate minutes: ${r.daysGainingAtLeast5}`)
}

try { main() } catch (err) { console.error(err.message || err); process.exitCode = 1 }
