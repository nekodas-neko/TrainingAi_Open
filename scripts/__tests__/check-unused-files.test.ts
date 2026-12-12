// #3768. The scan that keeps unimported source files from coming back. These cases plant an orphan
// and expect a failure, because a check whose resolver drifts passes forever and nobody notices it
// stopped looking.
import { describe, it, expect } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { findOrphans } = require('../check-unused-files.js') as {
  findOrphans: (files: [string, string][], extra?: [string, string][]) => string[]
}

const SCRIPT = join(__dirname, '..', 'check-unused-files.js')

describe('findOrphans', () => {
  it('flags a file nothing imports and leaves an imported one alone', () => {
    const files: [string, string][] = [
      ['lib/used.ts', 'export const a = 1'],
      ['lib/orphan.ts', 'export const b = 2'],
      ['components/card.tsx', "import { a } from '@/lib/used'"],
    ]
    expect(findOrphans(files)).toEqual(['components/card.tsx', 'lib/orphan.ts'])
  })

  it('follows relative, alias, index, re-export, dynamic and shared imports', () => {
    const files: [string, string][] = [
      ['components/entry.tsx', "import a from './a'\nexport { b } from '../lib/b'\nconst c = () => import('@/lib/c')\nimport s from '@trainingai/shared/x/y'\nimport d from './dir'"],
      ['components/a.ts', ''],
      ['lib/b.ts', ''],
      ['lib/c.ts', ''],
      ['packages/shared/src/x/y.ts', ''],
      ['components/dir/index.ts', ''],
      ['app/page.tsx', "import E from '@/components/entry'"],
    ]
    expect(findOrphans(files)).toEqual([])
  })

  it('does not count a test as a user', () => {
    const files: [string, string][] = [
      ['lib/only-tested.ts', 'export const a = 1'],
      ['lib/__tests__/only-tested.test.ts', "import { a } from '../only-tested'"],
    ]
    expect(findOrphans(files)).toEqual(['lib/only-tested.ts'])
  })

  it('treats Next entry files as entry points and a platform variant as reached by its base', () => {
    const files: [string, string][] = [
      ['app/dash/page.tsx', ''],
      ['app/api/x/route.ts', ''],
      ['mobile/src/p/platform.android.ts', ''],
      ['mobile/src/p/use.ts', "import { x } from './platform'"],
      ['app/page.tsx', "import u from '@/mobile/src/p/use'"],
    ]
    expect(findOrphans(files)).toEqual([])
  })

  it('counts a path named in a script or config as a reference', () => {
    const files: [string, string][] = [['lib/worker.ts', '']]
    expect(findOrphans(files, [['scripts/run.js', "spawn('lib/worker.ts')"]])).toEqual([])
    expect(findOrphans(files, [['scripts/run.js', 'nothing here']])).toEqual(['lib/worker.ts'])
  })
})

describe('check-unused-files.js on a real working tree', () => {
  function repo(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'unused-files-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true })
      writeFileSync(join(dir, p), c)
    }
    return dir
  }
  const run = (dir: string) => spawnSync('node', [SCRIPT], { cwd: dir, encoding: 'utf8' })

  it('fails when an orphan is planted, and names it', () => {
    const dir = repo({
      'scripts/unused-files-baseline.json': '{}',
      'lib/used.ts': 'export const a = 1',
      'app/page.tsx': "import { a } from '@/lib/used'",
      'lib/planted-orphan.ts': 'export const z = 1',
    })
    try {
      const r = run(dir)
      expect(r.status).toBe(1)
      expect(r.stderr).toContain('lib/planted-orphan.ts')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('passes when the orphan is in the baseline, and fails once the baseline entry is stale', () => {
    const files = {
      'scripts/unused-files-baseline.json': JSON.stringify({ 'lib/known.ts': 'reason' }),
      'lib/known.ts': 'export const a = 1',
    }
    const dir = repo(files)
    try {
      expect(run(dir).status).toBe(0)
    } finally { rmSync(dir, { recursive: true, force: true }) }

    const stale = repo({ ...files, 'app/page.tsx': "import { a } from '@/lib/known'" })
    try {
      const r = run(stale)
      expect(r.status).toBe(1)
      expect(r.stderr).toContain('shrink-only')
    } finally { rmSync(stale, { recursive: true, force: true }) }
  })
})
