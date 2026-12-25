// #3374 — the count of moved Sleep Scores: read from exported files, printed as counts only. Run as the
// command the Orchestrator runs. Made-up numbers.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const dir = mkdtempSync(path.join(tmpdir(), 'count-3374-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const day = (i: number) => `2026-09-${String(i).padStart(2, '0')}`
const prev = (i: number) => (i === 1 ? '2026-08-31' : day(i - 1))
/** Twenty nights; the source's average is steady at 71.5, ours is 50 and drops to 23.5 on the last two. */
const nights = Array.from({ length: 20 }, (_, i) => i + 1)
const sessions = nights.map(i => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, date: day(i),
  sleep_start: `${prev(i)} 22:30:00+10`, sleep_end: `${day(i)} 06:30:00+10`, duration_hours: 7.4,
  deep_sleep_hours: 1.4, rem_sleep_hours: 1.6, light_sleep_hours: 4.4, awake_hours: 0.6, oura_id: `p${i}`,
  efficiency: 90, onset_latency_sec: 600, average_hrv_ms: 71.5, avg_heart_rate: 55, restless_periods: null,
  source_map: { average_hrv_ms: 'oura_cloud', duration_hours: 'oura_cloud' }, manual_entry: false,
  partial_night_at: null, deleted_at: null,
}))
const periods = nights.map(i => {
  const v = i > 18 ? 23.5 : 50
  return {
    oura_id: `p${i}`, sleep_type: 'long_sleep', hrv: { interval: 300, items: [v, v, v, v, v, v], timestamp: `${prev(i)}T22:30:00+10:00` },
    sleep_phase_30_sec: null, bedtime_start: `${prev(i)} 22:30:00+10`, movement_30_sec: null,
    low_battery_alert: false, sleep_algorithm_version: 'v2',
  }
})

const tsv = (rows: Record<string, unknown>[]) => {
  const names = Object.keys(rows[0])
  const cell = (v: unknown) => v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return [names.join('\t'), ...rows.map(r => names.map(n => cell(r[n])).join('\t'))].join('\n') + '\n'
}
const file = (name: string, text: string) => { const f = path.join(dir, name); writeFileSync(f, text); return f }
const count = (s: string, p: string) => execFileSync('node', [
  'scripts/tuning/sleep-score-overnight-hrv-3374.cjs', '--sessions', s, '--periods', p, '--tz', 'Australia/Brisbane', '--switch-day', 'none',
], { encoding: 'utf8', stdio: 'pipe' })

describe('counting the Sleep Scores that move (#3374)', () => {
  it('counts the moves from JSON and TSV alike, and prints no night', () => {
    const json = count(file('s.json', JSON.stringify(sessions)), file('p.json', JSON.stringify({ rows: periods })))
    expect(json).toContain('nights with a Sleep Score: 20')
    expect(json).toContain('of them holding our overnight HRV: 20')
    expect(json).toMatch(/scores that move: 2 \(0 up, 2 down\)/)
    expect(json).toMatch(/largest move: [1-9]\d* point/)
    for (const secret of ['71.5', '23.5', '2026-09']) expect(json).not.toContain(secret)
    expect(count(file('s.tsv', tsv(sessions)), file('p.tsv', tsv(periods)))).toBe(json)
  }, 60_000)

  it('names the column it cannot read, never the value', () => {
    const bad = sessions.map((r, i) => (i === 3 ? { ...r, average_hrv_ms: 'seventy-one' } : r))
    let message = ''
    try { count(file('bad.json', JSON.stringify(bad)), file('p2.json', JSON.stringify(periods))) } catch (e) { message = String((e as { stderr: string }).stderr) }
    expect(message).toContain('row 4: column average_hrv_ms could not be read')
    expect(message).not.toContain('seventy-one')
  }, 60_000)
})
