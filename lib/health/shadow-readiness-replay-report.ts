/**
 * The replay CLI's printed report, kept apart from its `main()` so it can be tested. A day that lost
 * a read (#4531) is listed and kept out of the "days moved" figure: a number built on a lost read is
 * not evidence about the model.
 */
import { daysMoved, DAYS_MOVED_THRESHOLD, type ShadowReplayResult } from '@/lib/health/shadow-readiness-service'

export function replayReportLines(result: ShadowReplayResult): string[] {
  const fmt = (v: number | null) => (v == null ? '  —  ' : v.toFixed(1).padStart(5))
  const lines = ['date        shadow  liveC  diff  sleep heart activ body  stage']
  for (const r of result.rows) {
    const diff = r.shadowReadiness != null && r.liveComposite != null ? r.shadowReadiness - r.liveComposite : null
    const lost = r.lostReads.length > 0 ? `  (read failed: ${r.lostReads.join(', ')})` : ''
    lines.push(`${r.date}  ${fmt(r.shadowReadiness)}  ${fmt(r.liveComposite)}  ${fmt(diff)}  ${fmt(r.pillars.sleep)} ${fmt(r.pillars.heart)} ${fmt(r.pillars.activity)} ${fmt(r.pillars.body)}  ${r.maturityStage}${lost}`)
  }
  const kept = result.rows.filter(r => r.lostReads.length === 0)
  const m = daysMoved(kept)
  lines.push(`\n${kept.length} days scored; ${m.compared} with a live composite (before illness suppression); ${m.moved} differ by ≥ ${DAYS_MOVED_THRESHOLD} points; median |diff| ${m.medianAbsDiff?.toFixed(1) ?? '—'}, max ${m.maxAbsDiff?.toFixed(1) ?? '—'}.`)
  lines.push(`Left out, live composite unknown: ${m.excluded.clamped} clamped at 0 under an illness flag; ${m.excluded['unknown-era']} on an illness flag that may predate #3163; ${m.excluded['old-scale']} scored before #3778 with no contributors to convert.`)
  if (result.skippedLostRead.length > 0) {
    lines.push(`${result.dryRun ? 'Would skip' : 'Skipped'} ${result.skippedLostRead.length} days (a read failed): ${result.skippedLostRead.join(', ')}. Left out of the figures above.`)
  }
  lines.push(result.dryRun ? 'Dry run: nothing written. Pass --write to store the rows.' : `Wrote ${result.written} rows (computed_by = replay).`)
  return lines
}
