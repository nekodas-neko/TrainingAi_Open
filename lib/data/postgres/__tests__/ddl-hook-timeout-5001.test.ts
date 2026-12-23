/**
 * #5001: a hook that runs test DDL through `ddlUnderLock` waits for other files' locks on the same
 * database, for longer than the default 10 s hook timeout. Every `beforeAll` and `afterAll` of a file that
 * uses it carries `DDL_HOOK_TIMEOUT_MS`.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const files = readdirSync(__dirname)
  .filter(f => f.endsWith('.test.ts') && f !== path.basename(__filename))
  .map(f => [f, readFileSync(path.join(__dirname, f), 'utf8')] as const)
  .filter(([, text]) => /import \{[^}]*\bddlUnderLock\b[^}]*\} from '\.\/test-ddl-lock'/.test(text))

describe('hooks of files that run test DDL (#5001)', () => {
  it('finds the files', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)('%s gives each setup and cleanup hook the DDL timeout', (_name, text) => {
    const lines = text.split('\n')
    const bare = lines.flatMap((line, i) => {
      const open = /^(\s*)(?:beforeAll|afterAll)\(async/.exec(line)
      // A one-line hook only sets a variable.
      if (!open || line.trimEnd().endsWith('})')) return []
      const close = lines.slice(i + 1).find(l => l.startsWith(`${open[1]}}`))
      return close === `${open[1]}}, DDL_HOOK_TIMEOUT_MS)` ? [] : [`line ${i + 1}: ${line.trim()}`]
    })
    expect(bare).toEqual([])
  })
})
