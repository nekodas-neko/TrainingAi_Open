import { z } from 'zod'

export const PrescriptionSchema = z.object({
  phase: z.enum(['accumulation', 'intensification', 'realisation', 'deload']),
  // #3718: the model no longer answers rest. "Rest today" comes only from the daily check
  // (`decideDailyRest`). `rest_day_recommended` stays a legacy value on STORED plans (see
  // `StoredPhaseAction` in types/ai-periodization.ts); it is not an allowed model output.
  phase_action: z.enum(['stay', 'transition_recommended', 'deload_recommended', 'session_swap_recommended']),
  exercises: z.array(z.object({
    session_exercise_id: z.string(),
    name: z.string(),
    sets: z.number().int().min(1).max(10),
    reps: z.number().int().min(1).max(30),
    // 0-100 here (not 30-100): the model occasionally returns pct as a 0-1 fraction (e.g. 0.74
    // for 74%) instead of a percentage — normalized back to 30-100 right after parsing, in
    // reconcile-prescription.ts. A hard 30-100 bound here would reject that response outright
    // and 502 the whole prescription.
    pct: z.number().min(0).max(100),
    rest_sec: z.number().int().min(30).max(600),
    // An empty response is schema-valid without this — and can auto-apply (see
    // docs/superpowers/plans/2026-07-05-ai-prescription-response-reconciliation.md).
  })).min(1),
  deload: z.boolean(),
  reasoning: z.string(),
  // No `confidence`: the model is no longer asked for one. The plan's confidence is the engine's
  // own score (`computeConfidence`). An older answer that still carries the key parses fine,
  // because z.object drops keys it does not know.
})
