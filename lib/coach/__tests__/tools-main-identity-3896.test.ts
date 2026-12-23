// #3896 step 5 / F4 — a client that does not declare lift_preference sends the model exactly the tool
// JSON `main` sent before the domain existed: same descriptions, same input schemas, byte for byte.
// The expected value is `fixtures-main-tools-3896.json`, dumped from `origin/main` (7b28b7204) by
// running its own `buildWidgetTools` — it is not generated from this branch's code, except that the
// `renderChart` description gained one sentence in #4406 (the server now checks a chart's numbers)
// and two in #4412 (a chart is one field of one result; a day with no value is skipped in every series).
// #4451: the same description now asks for the sentence before the chart, which ends the reply.
// #4452: an injury's area is the 17 the exercise filters know, in the schema and in one sentence of the description.
// #5013: `abductors` joined that list of areas.
// #5029: an injury note change can be marked a correction, in one more sentence and one schema field.
// #5063: the same description now says muscles or lifts can share a chart, and to say what a smaller chart leaves out.
// #4449: the change tools' input schemas are the one thing that moved since: `askForNumber` (every scope) and
// the nutrition `proposeChange` carry only their scope's variants now (`change-tool-variants-4449.test.ts`).
// Their descriptions, and every other tool, are still compared byte for byte.
// Mocks only.
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import fixture from './fixtures-main-tools-3896.json'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

type Tool = { description?: string; inputSchema: z.ZodType }
async function dump(scopeName: 'general' | 'nutrition', declared?: string[]) {
  const { buildWidgetTools } = await import('@/lib/coach/tools')
  const { coachScope, withClientDomains } = await import('@/lib/coach/scopes')
  const scope = withClientDomains(coachScope(scopeName), declared)
  const tools = buildWidgetTools({} as never, '00000000-0000-4000-8000-000000000001', scope, 'Australia/Brisbane') as Record<string, Tool>
  return Object.fromEntries(Object.entries(tools).map(([k, t]) => [k, { description: t.description ?? null, inputSchema: z.toJSONSchema(t.inputSchema) }]))
}

const NARROWED = { general: ['askForNumber'], nutrition: ['askForNumber', 'proposeChange'] } as const
type Dump = Record<string, { description: string | null; inputSchema: unknown }>
/** The saved main JSON and today's, with the narrowed schemas set aside after checking their descriptions. */
function unchanged(scope: 'general' | 'nutrition', now: Dump) {
  const was = fixture[scope] as unknown as Dump
  const skip = NARROWED[scope] as readonly string[]
  for (const name of skip) expect(now[name].description, `${scope} ${name} description`).toBe(was[name].description)
  const keep = (d: Dump) => Object.fromEntries(Object.entries(d).filter(([k]) => !skip.includes(k)))
  return { now: JSON.stringify(keep(now)), was: JSON.stringify(keep(was)) }
}

describe('tool JSON for a client that does not declare lift_preference', () => {
  it('is byte-identical to main for the general scope, declared nothing or only names the server does not offer', async () => {
    for (const declared of [undefined, [], ['user_goals', 'made_up']]) {
      const { now, was } = unchanged('general', await dump('general', declared))
      expect(now).toBe(was)
    }
    // proposeChange is whole for the general scope: it offers every domain, so every variant stays.
    expect(JSON.stringify((await dump('general')).proposeChange)).toBe(JSON.stringify(fixture.general.proposeChange))
  })

  it('is byte-identical to main for the nutrition scope, even when the domain is declared', async () => {
    for (const declared of [undefined, ['lift_preference']]) {
      const { now, was } = unchanged('nutrition', await dump('nutrition', declared))
      expect(now).toBe(was)
    }
  })

  it('does grow when the client declares it (so the test above is not vacuous)', async () => {
    const declared = JSON.stringify(await dump('general', ['lift_preference']))
    expect(declared.length).toBeGreaterThan(JSON.stringify(await dump('general')).length)
    expect(declared).toContain('more_reps')
  })
})
