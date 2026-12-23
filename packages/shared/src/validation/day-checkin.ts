import { z } from 'zod'
import { VS_QUESTION, CURRENT_VS_QUESTION, EVENING_SCALES, type EveningScaleKey, type VsQuestion } from '@trainingai/shared/types/day-checkin'

const scale = () => z.number().int().min(1).max(5).nullable().optional()

// The 10 evening/morning wellness scales — shared by the web route
// (app/api/day-checkin/route.ts) and pushMutations so an out-of-range
// outbox payload can never write through unvalidated.
export const DayCheckinScalesSchema = z.object({
  physicalTiredness: scale(),
  mentalDrain:        scale(),
  barelyMoved:         scale(),
  hydration:           scale(),
  lateHeavyMeal:       scale(),
  wakeMood:            scale(),
  perceivedRecovery:   scale(),
  motivation:          scale(),
  sleepQualityFeel:    scale(),
  restingSoreness:     scale(),
})

// journal/soreMuscles bounds — shared by the web route and pushMutations
// (SYNC-P4) so an outbox payload can't write an unbounded journal string or
// non-string soreMuscles entries straight through unvalidated.
export const DayCheckinExtrasSchema = z.object({
  soreMuscles: z.array(z.string()).default([]),
  journal: z.string().max(2000).nullable().optional(),
  // Q-113: replaces `motivation`; touched flags distinguish a genuine self-report from an
  // accepted score-derived prefill on perceivedRecovery/sleepQualityFeel.
  illnessContext: z.enum(['sick', 'alcohol', 'poor_sleep']).nullable().optional(),
  perceivedRecoveryTouched: z.boolean().optional(),
  sleepQualityFeelTouched: z.boolean().optional(),
  // #5044. Which evening scales the person tapped; the others are stored as null. Absent = an older
  // build, whose values are stored as sent. No column of its own.
  eveningAnswered: z
    .array(z.enum(EVENING_SCALES.map(s => s.key) as [EveningScaleKey, ...EveningScaleKey[]]))
    .max(EVENING_SCALES.length)
    .refine(keys => new Set(keys).size === keys.length, 'duplicate scale')
    .optional(),
  // TN-58 (LB-124). Here rather than in the scales schema above: it is not a 1-5 scale, and
  // ANSWER_SCALES is derived from that schema's keys, so adding it there would type it as one.
  // `dayCheckinHasAnswers` counts it explicitly instead — see the note there, which is the half
  // that would fail silently if missed.
  vsNormal: z.enum(['better', 'same', 'worse']).nullable().optional(),
  // LB-190. Which question the sheet asked. Absent means the current one.
  vsQuestion: z.union([z.literal(1), z.literal(2)]).optional(),
  // LB-198. Set from a real tap on the picker by the sheet. Absent or null = unknown.
  vsNormalTouched: z.boolean().nullable().optional(),
  // LB-190. The pre-rename key. An outbox mutation queued before the rename deployed still carries
  // it and must not be rejected as unknown or lose its answer. It always answered the ORIGINAL
  // question. Retire it once no device can hold such a mutation.
  vsYesterday: z.enum(['better', 'same', 'worse']).nullable().optional(),
})

/**
 * LB-190. The stored pair for a check-in body: the answer, and the question it answered. A body
 * carrying only the legacy key answered "compared to yesterday", whatever the current question is.
 */
export function resolveVsAnswer(body: {
  vsNormal?: 'better' | 'same' | 'worse' | null
  vsQuestion?: 1 | 2
  vsNormalTouched?: boolean | null
  vsYesterday?: 'better' | 'same' | 'worse' | null
}): {
  vsNormal: 'better' | 'same' | 'worse' | null
  vsQuestion: VsQuestion | null
  vsNormalTouched: boolean | null
} {
  // LB-198. `touched` is carried as sent and never defaulted: a client that does not say gets
  // UNKNOWN, not false. A legacy-key mutation predates the flag, so it is unknown too.
  if (body.vsNormal != null) {
    return { vsNormal: body.vsNormal, vsQuestion: body.vsQuestion ?? CURRENT_VS_QUESTION, vsNormalTouched: body.vsNormalTouched ?? null }
  }
  if (body.vsYesterday != null) return { vsNormal: body.vsYesterday, vsQuestion: VS_QUESTION.YESTERDAY, vsNormalTouched: null }
  return { vsNormal: null, vsQuestion: null, vsNormalTouched: null }
}

/**
 * The answer columns — the fields that carry what the user actually told us.
 *
 * Deliberately excludes `phase` and `date` (addressing, not answers) and the two `*Touched` flags
 * (metadata about whether a score-derived prefill was accepted — meaningless without the scale they
 * describe).
 */
const ANSWER_SCALES = Object.keys(DayCheckinScalesSchema.shape) as (keyof typeof DayCheckinScalesSchema.shape)[]

/**
 * Does this check-in body say anything at all? (Q-465)
 *
 * `POST /api/day-checkin` with a body of exactly `{}` returned 201 and wrote a row with every metric
 * null. That row is indistinguishable from a real check-in in which the user answered nothing — and
 * readiness is precisely the pillar where *"the user told us nothing"* and *"the user told us they
 * feel neutral"* must not collapse to the same value. It also changes `reevaluationKey(...)` in
 * `/api/workout-data`, so a hollow row can trigger a re-evaluation carrying no new information.
 *
 * **Nothing in real use has done this** — all 50 of the owner's check-in rows carry answers, across
 * every column including the six morning ones. Both live writers always send at least two numeric
 * scales, because their state initialises from `NEUTRAL_SCALES` rather than from null. So this is a
 * guard on a reachable-but-unused path, not a fix for an observed symptom, and it is written to
 * accept everything those writers send.
 *
 * Shared, because the outbox reaches the same table through `pushMutations` — a rule enforced on the
 * two schemas above for exactly the same reason.
 */
export function dayCheckinHasAnswers(body: {
  soreMuscles?: string[] | null
  journal?: string | null
  illnessContext?: string | null
  vsNormal?: string | null
  vsYesterday?: string | null
  [key: string]: unknown
}): boolean {
  if (ANSWER_SCALES.some(k => typeof body[k] === 'number')) return true
  // TN-58 (LB-124). It counts, and this line is load-bearing: the comparative control REPLACES the
  // absolute scale rather than joining it, so a morning check-in whose only answer is this one is
  // the expected shape, not an edge case. Without it that body carries "no answers" — a 400 on the
  // web route, and a no-retry rejection in pushMutations that drops the check-in for good.
  if (body.vsNormal != null || body.vsYesterday != null) return true
  if (body.illnessContext != null) return true
  if (typeof body.journal === 'string' && body.journal.trim().length > 0) return true
  if (Array.isArray(body.soreMuscles) && body.soreMuscles.length > 0) return true
  return false
}
