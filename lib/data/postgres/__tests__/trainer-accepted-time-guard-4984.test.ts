// #4943, #4984 — phones delete a trainee's notes when `trainer_relationships.updated_at` moves on an
// accepted row, so only the request, accept and revoke functions may write an existing row. A source
// scan, needing no database: a new writer, or a new file using the table, has to be looked at.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripComments } from '../../../../scripts/lib/strip-comments.js'

const SLICE = 'lib/data/postgres/slices/trainer.ts'
// The last three are #4877's and write only `programs` rows (each names the kind).
const ALLOWED = ['acceptTrainer', 'requestTrainee', 'revokeTrainerRelationship', 'requestProgramLink', 'acceptProgramLink', 'revokeProgramRows']

// Every file that names the table outside a comment. Reading one of these is not enough to add a
// file here: check that it cannot move `updated_at` on an accepted row.
const KNOWN_FILES = [
  'lib/data/postgres/claude-ro-views.sql',
  'lib/data/postgres/migrations/202612112345_trainer_relationships.sql',
  'lib/data/postgres/migrations/202612290500_trainer_link_kind.sql',
  'lib/data/postgres/schema.ts',
  SLICE,
  'lib/export/export-map.ts',
  'scripts/generate-claude-ro-views.js',
  'scripts/local-db/seed-preview-screens.sql',
]

const NAMES = /\btrainerRelationships\b|\btrainer_relationships\b/
// The table under any import name, raw SQL, and a raw upsert.
const DIRECT_WRITES = [
  /\bupdate\(\s*(?:\w+\.)*trainerRelationships\b/g,
  /\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?"?trainer_relationships\b/gi,
  /\bINSERT\s+INTO\s+(?:public\.)?"?trainer_relationships\b[^;`]*?\bDO\s+UPDATE\b/gi,
]
// Inside the slice the table is at hand under any local name, so every update there counts.
const SLICE_WRITES = [/\.update\(/g, /\bonConflictDoUpdate\b/g]

function code(path: string, text: string) {
  return path.endsWith('.sql') ? text.replace(/--.*$/gm, '') : stripComments(text)
}

/** `path:enclosing top-level name` for each write outside the three allowed functions. */
function strayWrites(path: string, text: string): string[] {
  const src = code(path, text)
  const patterns = path === SLICE ? [...DIRECT_WRITES, ...SLICE_WRITES] : DIRECT_WRITES
  return patterns.flatMap(pattern => [...src.matchAll(pattern)].flatMap(match => {
    const name = [...src.slice(0, match.index).matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|const|let)\s+(\w+)/gm)].at(-1)?.[1]
    return path === SLICE && name && ALLOWED.includes(name) ? [] : [`${path}:${name}`]
  }))
}

const root = join(__dirname, '../../../..')
const sources = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
  const path = `${dir}/${entry.name}`
  if (entry.isDirectory()) return ['node_modules', '__tests__', '__check_fixture__', '.next'].includes(entry.name) ? [] : sources(path)
  return /\.(ts|tsx|js|mjs|sql)$/.test(entry.name) ? [path] : []
})
const files = ['app', 'lib', 'scripts', 'packages/shared/src'].flatMap(sources)
  .map(path => ({ path, text: readFileSync(join(root, path), 'utf8') }))

describe('writers of trainer_relationships', () => {
  it('only the known files name the table', () => {
    expect(files.filter(f => NAMES.test(code(f.path, f.text))).map(f => f.path).sort()).toEqual([...KNOWN_FILES].sort())
  })

  it('writes an existing row only in the request, accept and revoke functions', () => {
    expect(files.flatMap(f => strayWrites(f.path, f.text))).toEqual([])
    // Not passing over an empty read: the allowed writes are really there.
    const slice = files.find(f => f.path === SLICE)!.text
    for (const name of ALLOWED) expect(slice).toContain(`function ${name}(`)
    expect(slice.match(/\.update\(s\.trainerRelationships\)/g)).toHaveLength(6)
  })

  // #4877: a row's kind is set when it is asked for and never written again.
  it('never writes the kind of an existing row', () => {
    const slice = code(SLICE, files.find(f => f.path === SLICE)!.text)
    expect(slice.match(/\.set\(\{[^}]*\bkind\b/g)).toBeNull()
  })

  // #4877: a query that names no kind would read a programs link as a trainer link.
  it('names a kind in every query of the table', () => {
    const slice = code(SLICE, files.find(f => f.path === SLICE)!.text)
    const queries = slice.split(/(?=\.from\(s\.trainerRelationships\)|\.update\(s\.trainerRelationships\)|JOIN trainer_relationships|\.innerJoin\(s\.trainerRelationships)/).slice(1)
    expect(queries.length).toBeGreaterThan(10)
    // `waiting` is `acceptProgramLink`'s own condition, which names the kind.
    expect(slice).toMatch(/const waiting = and\([^;]*?linkOfKind\('programs'\)/)
    for (const query of queries) expect(query.slice(0, 600)).toMatch(/linkOfKind\(|r\.kind = 'trainer'|\.where\(waiting\)/)
  })

  it.each([
    ['another import name', 'lib/x.ts', 'export async function touch(db) { await db.update(schema.trainerRelationships).set({}) }'],
    ['raw SQL', 'lib/x.ts', 'export const touch = sql`UPDATE trainer_relationships SET updated_at = now()`'],
    ['a raw upsert', 'lib/x.ts', 'export const touch = sql`INSERT INTO trainer_relationships (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET updated_at = now()`'],
    ['a local alias', SLICE, 'export async function touch(db) { const t = s.trainerRelationships; await db.update(t).set({}) }'],
    ['an upsert', SLICE, 'export async function touch(db) { await db.insert(s.trainerRelationships).values(v).onConflictDoUpdate({}) }'],
    ['an arrow function after an allowed one', SLICE, 'export async function acceptTrainer(db) {}\nexport const touch = (db) => db.update(s.trainerRelationships)'],
  ])('catches %s', (_label, path, source) => {
    expect(strayWrites(path, source)).toContain(`${path}:touch`)
  })

  it('does not count a write quoted in a comment, or one inside an allowed function', () => {
    expect(strayWrites('lib/x.ts', '// db.update(s.trainerRelationships)')).toEqual([])
    expect(strayWrites(SLICE, 'export async function acceptTrainer(db) { await db.update(s.trainerRelationships) }')).toEqual([])
  })
})
