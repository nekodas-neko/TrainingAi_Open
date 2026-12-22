import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/** #4546. `/api/running-plan` marks an answer `degraded` when a read it depends on was lost. The web
 *  keeps the answer in the today cache, so each caller of that key must pass `shouldCache` or a marked
 *  answer would be kept as the day's. Source-level, because the components are not mounted in tests;
 *  the option itself is covered in `lib/__tests__/cache-fetch.test.ts`. */
const ROOT = path.resolve(__dirname, '../..')
const CALLERS = [
  'components/cardio/cardio-content.tsx',
  'components/activity/run-active-screen.tsx',
  'components/running/running-plan-content.tsx',
]

function callAt(src: string, needle: string): string | null {
  const at = src.indexOf(needle)
  if (at < 0) return null
  const open = src.lastIndexOf('(', at)
  let d = 1, j = open + 1
  while (j < src.length && d > 0) { const c = src[j]; if (c === '(') d++; else if (c === ')') d--; j++ }
  return src.slice(open, j)
}

describe('the running-plan callers keep a degraded answer out of the cache (#4546)', () => {
  for (const file of CALLERS) {
    it(`${file} passes shouldCache that rejects a degraded answer`, () => {
      const src = readFileSync(path.join(ROOT, file), 'utf8')
      const call = callAt(src, "'/api/running-plan'")
      expect(call, 'the running-plan read is gone: this test would pass vacuously').not.toBeNull()
      expect(src).toMatch(/cachedFetchToday<[^>]*>\(\s*'running-plan'/)
      expect(call!).toMatch(/shouldCache:\s*\(d\)\s*=>\s*!\(d as \{ degraded\?: boolean \}\)\.degraded/)
    })
  }
})
