// The installed phone's own parse of a route's answer, for tests (#4547). A route that marks a lost
// read must still give an answer the phone's schema accepts, or the screen throws on every phone.
// Every schema is the phone's own: the specs exported from `mobile/src` are bundled with esbuild (as
// `native-contract.test.ts` does), so a change to one cannot leave a server test reading a stale copy.
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { z } from 'zod'

const cache = new Map<string, Promise<Record<string, unknown>>>()
function bundle(file: string): Promise<Record<string, unknown>> {
  let p = cache.get(file)
  if (!p) {
    p = (async () => {
      const result = await build({
        entryPoints: [resolve(file)], bundle: true, format: 'esm', platform: 'node',
        tsconfigRaw: {}, write: false, external: ['react-native', 'react', 'expo*'],
      })
      const url = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString('base64')}`
      return import(/* @vite-ignore */ url)
    })()
    cache.set(file, p)
  }
  return p
}

/**
 * A copy, not the phone's own: `VialSheet.tsx` keeps `inputsSchema` unexported inside a component file,
 * and bundling that file pulls in the whole screen (esbuild fails with 133 errors). Keep in step with
 * `mobile/src/features/nutrition/components/VialSheet.tsx` `inputsSchema` (line ~360).
 */
const heartResponse = z.object({
  doses: z.array(z.object({
    supplementId: z.string(), supplementName: z.string(), date: z.string(), amount: z.number().nullable(),
    unit: z.string().nullable(), doseText: z.string().nullable(), takenAt: z.string().nullable(),
  })),
  nights: z.array(z.object({ date: z.string(), restingHr: z.number().nullable(), hrvMs: z.number().nullable() })),
})

/**
 * A copy too: `HealthInsight.tsx` parses the insight answer with an inline schema inside the component. Keep in step
 * with `mobile/src/features/health/components/HealthInsight.tsx` (the `.parse(` after `resources.write('POST', '/api/ai/health-insight'`);
 * `phone-schemas-copy.test.ts` fails when the component's text no longer holds this schema.
 */
export const HEALTH_INSIGHT_SCHEMA_TEXT = '.object({ insight: z.string(), degraded: z.boolean().optional() })'
const healthInsight = z.object({ insight: z.string(), degraded: z.boolean().optional() })

export type PhoneRoute =
  | 'health-insight' | 'readiness' | 'dose-vitals' | 'heart-response' | 'cardio-week' | 'cardio-trends' | 'segment-stats' | 'health-trends' | 'weekly-digest' | 'month-window'
  | 'daily-digest' | 'body-battery' | 'day-log' | 'workout-session' | 'next-prescription' | 'running-bests' | 'run-type-stats' | 'week-window'

/** Parse `body` with the phone's schema for `route`; throws (a ZodError) as the phone would. */
export async function phoneParse(route: PhoneRoute, body: unknown): Promise<unknown> {
  const act = () => bundle('mobile/src/features/activities/data/models.ts')
  const health = () => bundle('mobile/src/features/health/data/models.ts')
  const workouts = () => bundle('mobile/src/features/workouts/data/models.ts')
  const nutrition = () => bundle('mobile/src/features/nutrition/data/models.ts')
  const schema = async (): Promise<z.ZodType> => {
    switch (route) {
      case 'health-insight': return healthInsight
      case 'readiness': return ((await health()).readinessSpec as (d: string) => { schema: z.ZodType })('2026-12-10').schema
      case 'dose-vitals': return ((await health()).doseVitalsSpec as { schema: z.ZodType }).schema
      case 'heart-response': return heartResponse
      case 'cardio-week': return ((await act()).cardioWeekSpec as (d: string) => { schema: z.ZodType })('2026-12-10').schema
      case 'cardio-trends': return ((await act()).cardioTrendsSpec as { schema: z.ZodType }).schema
      case 'segment-stats': return ((await act()).walkSegmentStatsSpec as { schema: z.ZodType }).schema
      case 'health-trends': return ((await health()).trendsSpec as (d: string) => { schema: z.ZodType })('2026-12-10').schema
      case 'weekly-digest': return ((await health()).digestSpec as (w: string) => { schema: z.ZodType })('2026-12-07').schema
      case 'month-window': return ((await health()).monthWindowSpec as (w: string) => { schema: z.ZodType })('2026-12-07').schema
      case 'body-battery': return ((await health()).batterySpec as (d: string) => { schema: z.ZodType })('2026-12-10').schema
      case 'day-log': return ((await workouts()).daySpec as (d: string) => { schema: z.ZodType })('2026-12-09').schema
      case 'workout-session': return (await workouts()).sessionPreparationSchema as z.ZodType
      case 'next-prescription': return ((await workouts()).nextPrescriptionSpec as { schema: z.ZodType }).schema
      case 'daily-digest': return ((await nutrition()).dailyDigestSpec as { schema: z.ZodType }).schema
      case 'running-bests': return ((await act()).runningBestsSpec as { schema: z.ZodType }).schema
      case 'run-type-stats': return ((await act()).runTypeStatsSpec as { schema: z.ZodType }).schema
      case 'week-window': return ((await nutrition()).weekWindowSpec as (d: string) => { schema: z.ZodType })('2026-12-10').schema
    }
  }
  return (await schema()).parse(body)
}

/**
 * A marked answer must be read by the phone exactly as the same answer unmarked: both parse, or
 * both fail the same way (a sparse stub may not satisfy the whole schema). A `degraded` key that
 * turns an answer the phone reads into one it throws on (a record of objects) fails here.
 * Returns the healthy parse's success flag so a test can also demand the healthy stub is valid.
 */
export async function expectPhoneReadsMarked(route: PhoneRoute, healthy: unknown, marked: unknown): Promise<boolean> {
  const attempt = async (body: unknown) => {
    try { await phoneParse(route, body); return { ok: true as const } } catch (e) {
      if (!(e instanceof z.ZodError)) throw e // a bundling or import fault is not "the phone rejected it"
      return { ok: false as const, issues: JSON.stringify(e.issues) }
    }
  }
  const a = await attempt(healthy)
  const b = await attempt(marked)
  if (a.ok !== b.ok || (!a.ok && !b.ok && a.issues !== b.issues)) {
    throw new Error(`the phone's ${route} schema reads the unmarked answer ${a.ok ? 'fine' : 'as ' + (a as { issues: string }).issues} but the marked one ${b.ok ? 'fine' : 'as ' + (b as { issues: string }).issues}`)
  }
  return a.ok
}

/**
 * The phone's own spec for a route (path, `degraded` test, `writeEndsHold`, schema), for tests that check how the phone treats a
 * marked answer: whether a saved view keeps its good copy (`spec.degraded(body)`) and whether a write ends that hold.
 */
export async function phoneSpec(route: 'day-log'): Promise<{ degraded?: (data: unknown) => boolean; writeEndsHold?: boolean; schema: z.ZodType }> {
  const workouts = await bundle('mobile/src/features/workouts/data/models.ts')
  switch (route) {
    case 'day-log': return (workouts.daySpec as (d: string) => { degraded?: (data: unknown) => boolean; writeEndsHold?: boolean; schema: z.ZodType })('2026-12-09')
  }
}

/** The phone's nutrition data module, for tests of how it treats a marked or refused answer (`digestAfterAnswer`, `readDayDigest`). */
export async function phoneNutritionModule(): Promise<{
  digestAfterAnswer: (kept: unknown, answer: unknown, now: number, holdEpoch?: number) => { shown: unknown; keep: unknown }
  readDayDigest: (resources: unknown, date: string, now: () => number, onKept: (kept: unknown) => void) => Promise<unknown>
}> {
  return (await bundle('mobile/src/features/nutrition/data/models.ts')) as never
}
