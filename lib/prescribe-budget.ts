import { rateLimit, refundRateLimit } from '@/lib/rate-limit'
import { generatePrescriptionForSession } from '@trainingai/shared/ai-periodization/generate-prescription'

/**
 * The model's hourly allowance. Ten was the original figure, when generation was automatic-only —
 * one per session open or completion. At ~3.4k tokens a call, twenty stays well inside the free
 * tier, and the dedup cache collapses the open-burst the first limit was sized against.
 */
const PRESCRIBE_MODEL_PER_HOUR = 20
/**
 * The ceiling over every prescribe request, model or not. Higher than the model's, because a
 * duration re-fit costs no tokens — but not unlimited: the re-fit still runs a full
 * `aggregateSignals`, which is ~30 repository reads, so it needs a real bound of its own.
 */
const PRESCRIBE_ANY_PER_HOUR = 60
const MODEL_WINDOW_MS = 60 * 60 * 1000

/** The outer bucket over every prescribe request (LA-147). Checked first; false means "too many". */
export function takePrescribeAnyBudget(userId: string): boolean {
  return rateLimit(`prescribe-any:${userId}`, PRESCRIBE_ANY_PER_HOUR, MODEL_WINDOW_MS)
}

/**
 * The model's own bucket plus the generation it pays for. The prescribe route and the baseline
 * completion both call this, so the in-process path spends exactly what the HTTP route did and a
 * second copy of the limits cannot drift. `{ limited: true }` is the route's 429.
 */
export async function generateWithModelBudget(
  ...args: Parameters<typeof generatePrescriptionForSession> extends infer P extends unknown[] ? P : never
): Promise<{ limited: true } | { limited: false; result: Awaited<ReturnType<typeof generatePrescriptionForSession>> }> {
  const userId = args[0]
  if (!rateLimit(`prescribe:${userId}`, PRESCRIBE_MODEL_PER_HOUR, MODEL_WINDOW_MS)) return { limited: true }
  const result = await generatePrescriptionForSession(...args)
  // #4548: an answer made without asking the model did not spend the model's allowance.
  if (result.noModelCall) refundRateLimit(`prescribe:${userId}`, MODEL_WINDOW_MS)
  return { limited: false, result }
}
