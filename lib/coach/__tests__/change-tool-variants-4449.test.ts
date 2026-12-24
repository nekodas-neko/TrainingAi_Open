// #4449 item 1. The two change tools (`proposeChange`, `askForNumber`) carry only the change variants their
// scope's patch domains can use, and nothing a scope could legitimately propose is lost. Mocks only: a schema
// parse, no model. Ids and numbers are made up.
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { CoachPatchSchema, DOMAIN_FIELDS, GATED_PATCH_DOMAINS, NUMERIC_PATCH_FIELDS, fieldsMatchDomain, patchChangeSchemaFor, patchChangeSchemaForDomains, type CoachPatchDomain } from '@/lib/coach/patch'
import { COACH_SCOPES, coachScope, withClientDomains, type CoachScope } from '@/lib/coach/scopes'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const UUID_A = '10000000-0000-4000-8000-0000000000a1'
const UUID_B = '10000000-0000-4000-8000-0000000000b2'
const TZ = 'Australia/Brisbane'

/** One valid change per variant: made-up values, inside every bound. */
const SAMPLE: Record<string, { from: unknown; to: unknown }> = {
  exerciseName: { from: 'Test Press', to: 'Test Row' },
  styleId: { from: UUID_A, to: UUID_B },
  newExerciseMuscles: { from: null, to: 'Test muscle, Other muscle' },
  newExerciseEquipment: { from: null, to: 'Test bar' },
  position: { from: 0, to: 2 },
  removed: { from: false, to: true },
  calories: { from: 2000, to: 2100 },
  proteinG: { from: 150, to: 160 },
  carbsG: { from: 200, to: 210 },
  fatG: { from: 70, to: 75 },
  stepsGoal: { from: 8000, to: 9000 },
  calorieGoal: { from: 2200, to: 2300 },
  waterGoalMl: { from: 2000, to: 2500 },
  phaseSetId: { from: UUID_A, to: UUID_B },
  sessionsPerCycle: { from: 6, to: 7 },
  phaseMode: { from: 'manual', to: 'automatic' },
  muscleName: { from: null, to: 'lats' },
  severity: { from: null, to: 'mild' },
  notes: { from: null, to: 'a made-up note' },
  resolved: { from: false, to: true },
  deloadNow: { from: false, to: true },
  repRange: { from: '10-12', to: '12-15' },
  restSec: { from: 60, to: 90 },
  nextLoadStep: { from: null, to: 'lighter' },
  setsDelta: { from: null, to: 1 },
}
const NEEDS_TARGET: CoachPatchDomain[] = ['session_exercise', 'lift_preference']
const proposal = (kind: 'change_preview' | 'number_dial', domain: CoachPatchDomain, field: string) => ({
  kind,
  title: 'A made-up change',
  patch: { domain, targetId: NEEDS_TARGET.includes(domain) ? UUID_A : null, changes: [{ id: 'c1', field, ...SAMPLE[field] }] },
})

async function toolsFor(scope: CoachScope) {
  const { buildWidgetTools } = await import('@/lib/coach/tools')
  return buildWidgetTools({} as never, 'u1', scope, TZ) as unknown as Record<string, { inputSchema: z.ZodType }>
}
/** The schema these two tools had on `main`: the whole base list, plus the lift variants when offered. */
function oldSchema(kind: 'change_preview' | 'number_dial', scope: CoachScope) {
  const patch = CoachPatchSchema.extend({
    domain: z.enum(scope.patchDomains as [string, ...string[]]),
    changes: z.array(patchChangeSchemaFor(scope.patchDomains.includes('lift_preference'))).min(1).max(8),
  })
  return z.object({ kind: z.literal(kind), title: z.string().min(1).max(80), patch })
}

const SCOPES: Array<[string, CoachScope]> = [
  ['general', withClientDomains(coachScope('general'), undefined)],
  ['general + lift_preference', withClientDomains(coachScope('general'), [...GATED_PATCH_DOMAINS])],
  ['nutrition', withClientDomains(coachScope('nutrition'), undefined)],
  ['nutrition, naming every gated domain', withClientDomains(coachScope('nutrition'), [...GATED_PATCH_DOMAINS])],
]

describe('what a nutrition chat is sent', () => {
  it('holds none of the exercise, style, position or deload variants, in either change tool', async () => {
    const tools = await toolsFor(COACH_SCOPES.nutrition)
    for (const name of ['proposeChange', 'askForNumber']) {
      const json = JSON.stringify(z.toJSONSchema(tools[name].inputSchema, { io: 'input' }))
      for (const gone of ['exerciseName', 'deloadNow', 'styleId', 'position', 'phaseSetId', 'muscleName', 'repRange']) {
        expect(json, `${name} still carries ${gone}`).not.toContain(`"${gone}"`)
      }
      expect(json).toContain('"calories"')
    }
  })
})

describe('the size of the dial', () => {
  const size = async (scope: CoachScope) => JSON.stringify(z.toJSONSchema((await toolsFor(scope)).askForNumber.inputSchema, { io: 'input' })).length
  // The input schemas as `main` built them (the same measure, taken on `main` at ce2731916).
  it('is under half what main sent, for the general scope with and without lift_preference', async () => {
    expect(await size(SCOPES[0][1])).toBeLessThan(7434 / 2)
    expect(await size(SCOPES[1][1])).toBeLessThan(8848 / 2)
  })
})

describe.each(SCOPES)('every proposal valid today for the %s scope is still expressible', (_name, scope) => {
  const cases = scope.patchDomains.flatMap(domain => DOMAIN_FIELDS[domain].map(field => ({ domain, field })))

  it('proposeChange: each variant of each offered domain parses as it did, with the same result', async () => {
    const schema = (await toolsFor(scope)).proposeChange.inputSchema
    expect(cases.length).toBeGreaterThan(0)
    for (const { domain, field } of cases) {
      const p = proposal('change_preview', domain, field)
      const before = oldSchema('change_preview', scope).safeParse(p)
      const after = await schema.safeParseAsync(p)
      expect(before.success, `main refused ${domain}/${field}: a bad sample`).toBe(true)
      expect(after.success, `${domain}/${field} was lost`).toBe(true)
      expect(after.data).toEqual(before.data)
    }
  })

  it('askForNumber: it keeps exactly the numeric amounts and drops nothing else', async () => {
    const schema = (await toolsFor(scope)).askForNumber.inputSchema
    const offeredNumeric = cases.filter(c => NUMERIC_PATCH_FIELDS.has(c.field))
    for (const { domain, field } of cases) {
      const p = proposal('number_dial', domain, field)
      const after = (await schema.safeParseAsync(p)).success
      if (offeredNumeric.length === 0) expect(after, `${domain}/${field}`).toBe(oldSchema('number_dial', scope).safeParse(p).success)
      else expect(after, `${domain}/${field}`).toBe(NUMERIC_PATCH_FIELDS.has(field))
    }
  })

  it('a field outside the scope\'s domains, or a domain it does not offer, is refused by both tools', async () => {
    const tools = await toolsFor(scope)
    const offered = new Set(scope.patchDomains.flatMap(d => DOMAIN_FIELDS[d]))
    for (const [field] of Object.entries(SAMPLE).filter(([f]) => !offered.has(f))) {
      for (const kind of ['change_preview', 'number_dial'] as const) {
        const tool = kind === 'change_preview' ? tools.proposeChange : tools.askForNumber
        expect((await tool.inputSchema.safeParseAsync(proposal(kind, scope.patchDomains[0], field))).success, `${kind} ${field}`).toBe(false)
      }
    }
    const missing = (['session_exercise', 'early_deload', 'injury', 'program_phase'] as CoachPatchDomain[]).filter(d => !scope.patchDomains.includes(d))
    for (const domain of missing) expect((await tools.proposeChange.inputSchema.safeParseAsync(proposal('change_preview', domain, DOMAIN_FIELDS[domain][0]))).success).toBe(false)
  })

  it('what the narrowed schemas accept, the full schema and the domain check accept too', async () => {
    const tools = await toolsFor(scope)
    const wrongDomain = scope.patchDomains.flatMap(domain => Object.keys(SAMPLE).filter(f => !DOMAIN_FIELDS[domain].includes(f)).map(field => ({ domain, field })))
    for (const { domain, field } of [...cases, ...wrongDomain]) {
      for (const [kind, name] of [['change_preview', 'proposeChange'], ['number_dial', 'askForNumber']] as const) {
        const parsed = await tools[name].inputSchema.safeParseAsync(proposal(kind, domain, field))
        if (!parsed.success) continue
        const patch = (parsed.data as { patch: unknown }).patch
        const strict = CoachPatchSchema.safeParse(patch)
        expect(strict.success, `${name} ${domain}/${field}: the full schema refused it`).toBe(true)
        // A field outside its domain is still the apply path's to refuse: unchanged by the narrowing.
        expect(fieldsMatchDomain(strict.data!), `${name} ${domain}/${field}`).toBe(DOMAIN_FIELDS[domain].includes(field))
      }
    }
  })
})

describe('the numeric list and the union builder', () => {
  it('the list is the variants whose sample `to` is a number, less the two that are not amounts', () => {
    const numeric = Object.entries(SAMPLE).filter(([, v]) => typeof v.to === 'number').map(([f]) => f).filter(f => f !== 'position' && f !== 'setsDelta').sort()
    expect([...NUMERIC_PATCH_FIELDS].sort()).toEqual(numeric)
  })
  it('every field in a domain has a variant, so no domain loses one to the filter', () => {
    for (const domain of Object.keys(DOMAIN_FIELDS) as CoachPatchDomain[]) {
      const schema = patchChangeSchemaForDomains([domain])
      for (const field of DOMAIN_FIELDS[domain]) {
        expect(schema.safeParse({ id: 'c', field, ...SAMPLE[field] }).success, `${domain}/${field}`).toBe(true)
      }
    }
  })
  it('all the non-gated domains build the union main had, field for field', () => {
    const all = Object.keys(DOMAIN_FIELDS) as CoachPatchDomain[]
    const names = (s: z.ZodType) => (z.toJSONSchema(s, { io: 'input' }) as { oneOf?: unknown[]; anyOf?: unknown[] })
    const nonGated = all.filter(d => !GATED_PATCH_DOMAINS.includes(d))
    expect(names(patchChangeSchemaForDomains(nonGated))).toEqual(names(patchChangeSchemaFor(false)))
    expect(names(patchChangeSchemaForDomains(all))).toEqual(names(patchChangeSchemaFor(true)))
  })
})
