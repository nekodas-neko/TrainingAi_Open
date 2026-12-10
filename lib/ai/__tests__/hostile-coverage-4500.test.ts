// #4500 — a new model section cannot ship without a row in the hostile-reply table.
//
// `AI_SECTIONS` (lib/ai/instrument.ts) lists every call that spends the key. Each section must be named
// by a `runHostileTable({ section: '...' })` in some route's test, which runs the shared table of
// hostile Gemini replies (lib/ai/__tests__/helpers/hostile-table.ts) through the real SDK.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { AI_SECTIONS } from '@/lib/ai/instrument'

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

const root = path.resolve(__dirname, '../../..')
const covered = new Set(
  ['app', 'lib', 'packages'].flatMap(d => files(path.join(root, d)))
    .flatMap(f => {
      const src = readFileSync(f, 'utf8')
      if (!/runHostileTable\(/.test(src)) return []
      return [...src.matchAll(/section:\s*'([\w-]+)'/g)].map(m => m[1])
        // a section the file passes through a helper parameter is read from its call sites
        .concat([...src.matchAll(/(?:scanRoute|mealRoute)\(\s*'[^']*',\s*'([\w-]+)'/g)].map(m => m[1]))
    }),
)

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

  it('the exempt list names only real sections', () => {
    for (const s of Object.keys(NOT_A_MODEL_ROUTE)) expect(Object.keys(AI_SECTIONS)).toContain(s)
  })
})
