// #4531 — the replay CLI's report names the days a failed read skipped and keeps them out of "days moved".
import { describe, it, expect } from 'vitest'
import { replayReportLines } from '../shadow-readiness-replay-report'
import type { ShadowReplayResult, ShadowRow } from '../shadow-readiness-service'

const row = (date: string, shadow: number, liveComposite: number, lostReads: string[] = []) => ({
  date, shadowReadiness: shadow, liveComposite, liveGap: null, lostReads, maturityStage: 'established',
  pillars: { sleep: 50, heart: 50, activity: 50, body: 50 },
}) as unknown as ShadowRow

const result = (rows: ShadowRow[], skipped: string[], dryRun: boolean, written = 0): ShadowReplayResult =>
  ({ rows, written, skippedLostRead: skipped, dryRun })

describe('replayReportLines', () => {
  const rows = [row('2026-01-01', 60, 60), row('2026-01-02', 90, 50, ['food']), row('2026-01-03', 61, 60)]

  it('lists the skipped days and leaves them out of the days-moved figure', () => {
    const text = replayReportLines(result(rows, ['2026-01-02'], false, 2)).join('\n')
    expect(text).toContain('Skipped 1 days (a read failed): 2026-01-02')
    expect(text).toContain('2 days scored; 2 with a live composite')
    expect(text).toContain('0 differ by')
    expect(text).toContain('Wrote 2 rows')
    expect(text).toContain('(read failed: food)')
  })

  it('a dry run says which days a write would skip', () => {
    const text = replayReportLines(result(rows, ['2026-01-02'], true)).join('\n')
    expect(text).toContain('Would skip 1 days (a read failed): 2026-01-02')
    expect(text).toContain('Dry run: nothing written')
  })

  it('prints no skipped line when none were skipped', () => {
    const text = replayReportLines(result([row('2026-01-01', 60, 60)], [], true)).join('\n')
    expect(text).not.toContain('skip')
  })
})
