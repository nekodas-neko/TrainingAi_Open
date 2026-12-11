// #4500 — a new model section cannot ship without a row in the hostile-reply table.
//
// `AI_SECTIONS` (lib/ai/instrument.ts) lists every call that spends the key. Each section must be named
// by a `runHostileTable({ section: '...' })` in some route's test, which runs the shared table of
// hostile Gemini replies (lib/ai/__tests__/helpers/hostile-table.ts) through the real SDK.
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { AI_SECTIONS } from '@/lib/ai/instrument'

// The same comment stripper the source checks in scripts/ use (it keeps strings and templates intact).
const { stripComments } = createRequire(import.meta.url)('../../../scripts/lib/strip-comments.js') as { stripComments: (src: string) => string }

/** Sections that are not a language-model call through `@ai-sdk/google`, with why. */
const NOT_A_MODEL_ROUTE: Record<string, string> = {
  'exercise-image': 'lib/exercise-image-gen.ts calls @google/genai (image generation), not the AI SDK; it is in the table so its call is logged, and has its own retry loop',
}

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '__check_fixture__' || name.startsWith('.')) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) files(full, out)
    else if (name === 'hostile-replies-4500.test.ts') out.push(full)
  }
  return out
}

/**
 * The sections a test file runs the table for. Comments are stripped first: a section named only in
 * a comment (`// section: 'coach' is covered elsewhere`) is not coverage.
 */
export function sectionsRunByTable(source: string): string[] {
  const src = stripComments(source)
  if (!/runHostileTable\(/.test(src)) return []
  return [...src.matchAll(/section:\s*'([\w-]+)'/g)].map(m => m[1])
    // a section the file passes through a helper parameter is read from its call sites
    .concat([...src.matchAll(/(?:scanRoute|mealRoute)\(\s*'[^']*',\s*'([\w-]+)'/g)].map(m => m[1]))
}

const root = path.resolve(__dirname, '../../..')
const covered = new Set(['app', 'lib', 'packages'].flatMap(d => files(path.join(root, d))).flatMap(f => sectionsRunByTable(readFileSync(f, 'utf8'))))

describe('every AI section has a row in the hostile-reply table (#4500)', () => {
  for (const section of Object.keys(AI_SECTIONS)) {
    if (NOT_A_MODEL_ROUTE[section]) {
      it.skip(`${section}: ${NOT_A_MODEL_ROUTE[section]}`, () => {})
      continue
    }
    it(`${section} is run through runHostileTable`, () => {
      expect(covered.has(section), `no hostile-replies-4500.test.ts runs runHostileTable for section '${section}'; copy the nearest route's file and name it`).toBe(true)
    })
  }

  it('does not count a section that is only named in a comment', () => {
    const src = [
      "runHostileTable(route)",
      "// section: 'coach' is covered by another file",
      "/* section: 'prescription' */",
      "const real = { section: 'nutrition-scan' }",
    ].join('\n')
    expect(sectionsRunByTable(src)).toEqual(['nutrition-scan'])
  })

  it('counts nothing from a file that never calls runHostileTable', () => {
    expect(sectionsRunByTable("const x = { section: 'coach' }")).toEqual([])
  })

  it('the exempt list names only real sections', () => {
    for (const s of Object.keys(NOT_A_MODEL_ROUTE)) expect(Object.keys(AI_SECTIONS)).toContain(s)
  })
})
