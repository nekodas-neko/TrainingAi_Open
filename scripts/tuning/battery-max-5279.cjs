#!/usr/bin/env node
/**
 * Issue 5279 — what taking Body Battery's daily peaks from raw heart rate moves. READ-ONLY: reads
 * one file and opens no database.
 *
 *   node scripts/tuning/battery-max-5279.cjs <export.json>
 *
 * The export is the result of `battery-max-5279.sql` (its one JSON value, or the db-query answer
 * holding it). It prints counts only: no bpm and no date.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

function bundle() {
  const root = path.resolve(__dirname, '../..')
  const file = path.join(root, 'node_modules/.cache/battery-max/entry.cjs')
  const win = process.platform === 'win32'
  execFileSync(win ? 'npx.cmd' : 'npx', ['esbuild', path.join(__dirname, 'battery-max-5279-entry.ts'),
    '--bundle', '--format=cjs', '--platform=node', '--tsconfig=tsconfig.json', '--log-level=error', `--outfile=${file}`],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], shell: win })
  return require(file)
}

/** The export itself, wherever a query tool wrapped it. */
function findExport(value) {
  if (typeof value === 'string') { try { return findExport(JSON.parse(value)) } catch { return null } }
  if (!value || typeof value !== 'object') return null
  if ('expectedMax' in value && 'stored' in value) return value
  for (const inner of Object.values(value)) { const found = findExport(inner); if (found) return found }
  return null
}

function main() {
  const [, , file] = process.argv
  if (!file) throw new Error('usage: battery-max-5279.cjs <export.json>')
  // A parse error would quote the file, which is private, so it is replaced.
  const data = findExport(fs.readFileSync(file, 'utf8'))
  if (!data) throw new Error('no export found in that file')
  const r = bundle().countBatteryMax(data)
  const bands = (b) => Object.entries(b).map(([band, n]) => `${band}: ${n}`).join(', ')
  console.log(`days compared: ${r.daysCompared}`)
  console.log(`days whose maximum changes: ${r.changed} (up ${r.maximumUp}, down ${r.maximumDown})`)
  console.log(`heart-rate drain lower by ${bands(r.drainLower)}`)
  console.log(`heart-rate drain higher by ${bands(r.drainHigher)}`)
}

try { main() } catch (err) { console.error(err.message || err); process.exitCode = 1 }
