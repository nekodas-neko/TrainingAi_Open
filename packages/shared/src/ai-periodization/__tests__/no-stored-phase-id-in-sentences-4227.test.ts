/**
 * #4227: a sentence a person reads says Build, Intensify and Peak, never a stored phase id. Two walks: every
 * string written in the source, and every sentence the phase engine builds by putting a phase into a template.
 * No model is called.
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { applyProgramPhaseCap, NEXT_PROGRAM_PHASE, type ProgramPhaseView } from '../program-phase'
import { buildTransitionRationale } from '../transition-rationale'
import type { AiPrescription, PeriodizationPhase } from '../../types/ai-periodization'

const ID = /\b(accumulation|intensification|realisation)\b/i
const root = join(__dirname, '../../../../..')

/** Text a model reads, not a person: the plan prompt, the builder prompt and the Coach's naming line. */
const MODEL_PROMPTS = new Set([
  'packages/shared/src/ai-periodization/prompt.ts',
  'app/api/generate-program/route.ts',
  'lib/coach/system-prompt.ts',
])

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (['node_modules', '__tests__', '__check_fixture__', 'tests'].includes(entry.name)) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && entry.name !== 'changelog.ts' ? [path] : []
  })
}

/** The string literals, template text and JSX text of a file that are sentences: a stored id alone is not one. */
function sentences(file: string): string[] {
  const out: string[] = []
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node) => {
    const text = ts.isStringLiteralLike(node) || ts.isJsxText(node) ? node.text
      : ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map(s => s.literal.text)].join('…')
      : null
    if (text && ID.test(text) && /\s/.test(text.trim())) out.push(text.trim())
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

describe('no sentence says a stored phase id', () => {
  it('in any string written in the source', () => {
    const found = ['packages/shared/src', 'lib', 'app', 'components', 'mobile/src']
      .flatMap(dir => sources(join(root, dir)))
      .map(file => ({ file: relative(root, file), lines: sentences(file) }))
      .filter(f => f.lines.length > 0 && !MODEL_PROMPTS.has(f.file))
    expect(found).toEqual([])
  })

  const phases: PeriodizationPhase[] = ['accumulation', 'intensification', 'realisation', 'deload']

  it('in the program cap sentence, for every phase', () => {
    for (const phase of phases) {
      const view = { aligned: true, phase, capWeeks: 1, trainingWeeksDone: 5 } as ProgramPhaseView
      const { reasoning } = applyProgramPhaseCap({ phaseAction: 'stay', reasoning: '' } as AiPrescription, view)
      expect(reasoning).toMatch(/Build|Intensify|Peak|Deload/)
      expect(reasoning).not.toMatch(ID)
    }
  })

  it('in the transition rationale, for every move', () => {
    for (const from of phases) {
      const why = buildTransitionRationale(from, NEXT_PROGRAM_PHASE[from], 'strength', {
        trainingWeeksInPhase: 4, rm1Trend: 'up', rpeDelta: 0,
      })
      expect(why ?? '').not.toMatch(ID)
    }
  })
})

// The reworded no-push sentence follows a full stop, so it starts with a capital.
describe('the Peak sentence after "You said it felt easier."', () => {
  it('starts with a capital', () => {
    const source = readFileSync(join(root, 'packages/shared/src/ai-periodization/autoregulation.ts'), 'utf8')
    expect(source).toContain('`${lead} The Peak phase does not add reps, ${tail}`')
  })
})
