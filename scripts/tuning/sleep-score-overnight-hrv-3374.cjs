#!/usr/bin/env node
/**
 * Issue 3374 — how many past nights' Sleep Score moves when its HRV part reads our overnight figure
 * instead of the source's average. READ-ONLY: it reads two files and prints counts, never a night.
 *
 *   node scripts/tuning/sleep-score-overnight-hrv-3374.cjs \
 *     --sessions sleep_sessions.json --periods sleep_periods.json \
 *     --tz Australia/Brisbane --switch-day YYYY-MM-DD|none
 *
 * Each file is JSON (an array of rows, or {"rows": [...]}) or TSV with a header row (empty or \N is
 * null, JSON columns as one-line JSON). `--switch-day` is the day the user moved to the Oura API.
 *
 *   -- sleep_sessions
 *   SELECT id, date::text AS date, sleep_start, sleep_end, duration_hours, deep_sleep_hours, rem_sleep_hours,
 *          light_sleep_hours, awake_hours, oura_id, efficiency, onset_latency_sec, average_hrv_ms,
 *          avg_heart_rate, restless_periods, source_map, manual_entry, partial_night_at, deleted_at
 *     FROM claude_ro.sleep_sessions WHERE deleted_at IS NULL;
 *   -- sleep_periods
 *   SELECT oura_id, sleep_type, hrv, sleep_phase_30_sec, bedtime_start, movement_30_sec,
 *          low_battery_alert, sleep_algorithm_version
 *     FROM claude_ro.oura_cloud_sleep_periods;
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const SESSION_COLUMNS = ['id', 'date', 'sleep_start', 'sleep_end', 'duration_hours', 'deep_sleep_hours', 'rem_sleep_hours',
  'light_sleep_hours', 'awake_hours', 'oura_id', 'efficiency', 'onset_latency_sec', 'average_hrv_ms', 'avg_heart_rate',
  'restless_periods', 'source_map', 'manual_entry', 'partial_night_at', 'deleted_at']
const PERIOD_COLUMNS = ['oura_id', 'sleep_type', 'hrv', 'sleep_phase_30_sec', 'bedtime_start', 'movement_30_sec',
  'low_battery_alert', 'sleep_algorithm_version']

const NUMBERS = new Set(['duration_hours', 'deep_sleep_hours', 'rem_sleep_hours', 'light_sleep_hours', 'awake_hours',
  'efficiency', 'onset_latency_sec', 'average_hrv_ms', 'avg_heart_rate', 'restless_periods'])
const TIMES = new Set(['sleep_start', 'sleep_end', 'bedtime_start', 'partial_night_at', 'deleted_at'])
const BOOLEANS = new Set(['manual_entry', 'low_battery_alert'])
const JSONS = new Set(['source_map', 'hrv'])

/** Every message names a column or a row number, never a value: the input is a person's nights. */
function typed(column, value, where) {
  if (value === null || value === undefined || value === '' || value === '\\N') return null
  const bad = () => new Error(`${where}: column ${column} could not be read`)
  if (NUMBERS.has(column)) { const n = Number(value); if (!Number.isFinite(n)) throw bad(); return n }
  if (TIMES.has(column)) {
    // Postgres writes `2026-01-01 22:30:00+10`; Date wants the T and a full offset.
    const d = new Date(String(value).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))
    if (Number.isNaN(d.getTime())) throw bad()
    return d
  }
  if (BOOLEANS.has(column)) return value === true || value === 't' || value === 'true'
  if (JSONS.has(column) && typeof value === 'string') { try { return JSON.parse(value) } catch { throw bad() } }
  return value
}

function readRows(file, columns) {
  const name = path.basename(file)
  const text = fs.readFileSync(file, 'utf8')
  let rows
  if (/^\s*[[{]/.test(text)) {
    let parsed
    try { parsed = JSON.parse(text) } catch { throw new Error(`${name}: not valid JSON`) }
    rows = Array.isArray(parsed) ? parsed : parsed.rows
    if (!Array.isArray(rows)) throw new Error(`${name}: no rows`)
  } else {
    const [header, ...lines] = text.split(/\r?\n/).filter(l => l !== '')
    const names = header.split('\t')
    rows = lines.map((line, i) => {
      const cells = line.split('\t')
      if (cells.length !== names.length) throw new Error(`${name} row ${i + 1}: ${cells.length} cells for ${names.length} columns`)
      return Object.fromEntries(names.map((n, j) => [n, cells[j]]))
    })
  }
  if (rows.length === 0) throw new Error(`${name}: no rows`)
  const missing = columns.filter(c => !(c in rows[0]))
  if (missing.length) throw new Error(`${name}: missing column(s) ${missing.join(', ')}`)
  return rows.map((r, i) => Object.fromEntries(columns.map(c => [c, typed(c, r[c], `${name} row ${i + 1}`)])))
}

function bundle() {
  const root = path.resolve(__dirname, '../..')
  const file = path.join(root, 'node_modules/.cache/sleep-score-overnight-hrv-3374/entry.cjs')
  const win = process.platform === 'win32'
  execFileSync(win ? 'npx.cmd' : 'npx', ['esbuild', path.join(__dirname, 'sleep-score-overnight-hrv-3374-entry.ts'),
    '--bundle', '--format=cjs', '--platform=node', '--external:pg-native', '--tsconfig=tsconfig.json', '--log-level=error', `--outfile=${file}`],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], shell: win })
  return require(file)
}

function main() {
  const argv = process.argv.slice(2)
  const arg = name => {
    const i = argv.indexOf(name)
    if (i < 0 || !argv[i + 1]) throw new Error(`${name} is required`)
    return argv[i + 1]
  }
  const switchDay = arg('--switch-day')
  if (switchDay !== 'none' && !/^\d{4}-\d{2}-\d{2}$/.test(switchDay)) throw new Error('--switch-day is YYYY-MM-DD or none')
  const sessions = readRows(arg('--sessions'), SESSION_COLUMNS)
  const periods = readRows(arg('--periods'), PERIOD_COLUMNS)
  const c = bundle().countScoreMoves(sessions, periods, { tz: arg('--tz'), switchDay: switchDay === 'none' ? null : switchDay })
  console.log([
    `nights with a Sleep Score: ${c.scored}`,
    `of them holding our overnight HRV: ${c.withOurs}`,
    `scores that move: ${c.moved} (${c.up} up, ${c.down} down)`,
    `largest move: ${c.largestMove} point(s)`,
    `median move, moved nights: ${c.medianMoveOfMoved}`,
    `median move, all scored nights: ${c.medianMoveOfAll}`,
  ].join('\n'))
}

try {
  main()
} catch (err) {
  console.error(`sleep-score-overnight-hrv-3374: ${err.message}`)
  process.exit(1)
}
