// #5019: the assistant only reads. The database enforces it (`runReadOnly`); this holds the source to
// it too, so no file here can reach a way round: its own transaction, a session setting, the main
// pool or a repository write.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  if (e.name === '__tests__' || e.name === '__check_fixture__') return []
  const full = path.join(dir, e.name)
  return e.isDirectory() ? sources(full) : [full]
})

const BANNED: [string, RegExp][] = [
  ['its own transaction', /\.transaction\s*\(|\bBEGIN\b|\bCOMMIT\b|\bSTART TRANSACTION\b/],
  ['a session setting', /\bSET\s+(SESSION|LOCAL|ROLE|TRANSACTION)\b|set_config|default_transaction/i],
  ['SQL of its own', /from ['"](pg|drizzle-orm)[/'"]|\.execute\s*\(|\.query\s*\(/],
  ['the pool or an adapter', /getPool|getDb\b|getRepository|PostgresWorkoutRepository|postgres\/adapter/],
]

/** The one import from the database client: the wrapper every tool runs inside. */
const CLIENT_IMPORT = "import { runReadOnly } from '@/lib/data/postgres/client'"

/** Reads named otherwise: each is SELECTs alone. */
const OTHER_READS = new Set(['nutrientDaysAndSlots'])

/** A repository method not named `get…` or `list…` is a write, or has to be added here as a read. */
const REPO_CALL = /\brepo\s*(?:\?\.|\.)\s*(\w+)/g

export function violations(source: string): string[] {
  const code = source.replace(CLIENT_IMPORT, '')
  const found = BANNED.filter(([, re]) => re.test(code)).map(([what]) => what)
  if (code.includes('data/postgres/client')) found.push('the database client')
  for (const [, method] of code.matchAll(REPO_CALL)) {
    if (!/^(get|list)[A-Z0-9]/.test(method) && !OTHER_READS.has(method)) found.push(`repo.${method}`)
  }
  return found
}

describe('the assistant connection is read-only in its source', () => {
  it('finds each thing it forbids', () => {
    for (const bad of [
      'await db.transaction(async tx => tx)', "await client.query('SET SESSION x = 1')", "import { getPool } from '@/lib/data/postgres/client'",
      'await ctx.repo.upsertBodyMetrics(id, [])', "import { sql } from 'drizzle-orm'",
    ]) expect(violations(bad), bad).not.toEqual([])
  })

  it('has none of them in any file under lib/assistant', () => {
    const files = sources(ROOT)
    expect(files.length).toBeGreaterThan(10)
    for (const file of files) expect(violations(readFileSync(file, 'utf8')), path.relative(ROOT, file)).toEqual([])
  })
})
