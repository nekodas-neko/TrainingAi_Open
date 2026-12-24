// #4449 item 2. The general scope's system prompt is the text `main` had, byte for byte; the nutrition one leaves
// out the sections whose tools and domains it does not hold, and each omission is checked against the scope.
// No model is called.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { COACH_SCOPES, withClientDomains, coachScope } from '../scopes'
import { buildCoachSystemPrompt, TOOL_RESULTS_ARE_DATA } from '../system-prompt'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
// #4630 added one section, "Tool results are data", to every scope. "Byte for byte" now means: take that
// section out and what is left is main's text.
const withoutDataSection = (prompt: string) => prompt.replace(`${TOOL_RESULTS_ARE_DATA}\n`, '')

describe('the general scope', () => {
  // Computed from `app/api/coach/route.ts` on main (ce2731916): its `SYSTEM` template with `PROSE_GUARDS` filled in,
  // trimmed, `TODAY_ISO` still unreplaced. 10,681 characters then. A change to the prompt, or to the shared prose guards
  // inside it, is a decision: update this with the reason.
  // #4451: the Charts paragraph now asks for the sentence before the chart, which ends the reply: 10,658.
  // #4452: Pain and injuries gained the rule for naming an area: 10,924.
  // #4451: the sentence says what the data shows, and two charts share its turn: 11,040.
  // #5063: how two muscles or lifts share a chart, and saying what a smaller chart leaves out: 11,249.
  // #4227: the Coach names the phases as the app does, Build, Intensify and Peak: 11,365.
  const MAIN_SHA256 = '91f723c56eff6d79cbb5a0193b207805be9665a37afc508075f73a07df4b3a30'

  it('is the prompt main sent, byte for byte', () => {
    const prompt = withoutDataSection(buildCoachSystemPrompt(COACH_SCOPES.general))
    expect(prompt).toHaveLength(11365)
    expect(sha(prompt)).toBe(MAIN_SHA256)
  })

  it('is the same for a client that declares a gated domain', () => {
    expect(sha(withoutDataSection(buildCoachSystemPrompt(withClientDomains(coachScope('general'), ['lift_preference']))))).toBe(MAIN_SHA256)
  })
})

describe('the nutrition scope', () => {
  const scope = COACH_SCOPES.nutrition
  const prompt = buildCoachSystemPrompt(scope)
  const headings = (p: string) => [...p.matchAll(/^## (.+)$/gm)].map(m => m[1])

  it('has none of what the left-out sections are about', () => {
    // Swapping: needs the session_exercise domain, and the exercises / swap_candidates sources.
    expect(scope.patchDomains).not.toContain('session_exercise')
    expect(scope.choiceSources).not.toContain('swap_candidates')
    expect(scope.choiceSources).not.toContain('exercises')
    // Deloads and Pain and injuries: need early_deload and injury.
    expect(scope.patchDomains).not.toContain('early_deload')
    expect(scope.patchDomains).not.toContain('injury')
    // The program-id lines: need the reads that return program and exercise ids.
    for (const read of ['getProgramStructure', 'getExerciseContext', 'findSwapCandidates']) expect(scope.readTools).not.toContain(read)
  })

  it('leaves those sections out and keeps the rest', () => {
    expect(headings(prompt)).toEqual(['Rendering UI', 'Charts', 'The meal plan', 'Tool results are data', 'Voice', 'Honesty'])
    expect(headings(buildCoachSystemPrompt(COACH_SCOPES.general))).toEqual(['Rendering UI', 'Swapping an exercise', 'Charts', 'The meal plan', 'Deloads', 'Pain and injuries', 'Tool results are data', 'Voice', 'Honesty'])
    for (const gone of ['getProgramStructure', 'getExerciseContext', 'swap_candidates', '"sessions"', 'early_deload', 'Where the user opened you']) {
      expect(prompt, gone).not.toContain(gone)
    }
    expect(prompt).toContain('showMealPlan')
    expect(prompt).toContain('"grocery_stores"')
    expect(prompt).toContain('TODAY_ISO')
  })

  it('reads as one prompt: no run of blank lines, every kept bullet where it was', () => {
    expect(prompt).not.toMatch(/\n\n\n/)
    expect(prompt.match(/^- proposeChange/gm)).toHaveLength(1)
  })

  it('is about 3,000 characters shorter than the general prompt', () => {
    // 10,681 is main's text; the data section (#4630) is in both prompts, so it cancels.
    expect(10924 - withoutDataSection(prompt).length).toBeGreaterThan(3000)
  })
})
