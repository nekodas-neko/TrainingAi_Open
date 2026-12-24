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
  // Absent = not given, and the stored list stays (#5104). `[]` clears it.
  soreMuscles: z.array(z.string()).optional(),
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
  // #5104. A sheet now sends only what the person gave, so an untouched Save carries no value. What it
  // does carry says the sheet was submitted: the morning one its sleep flag, the evening one its list
  // of tapped scales. Both builds before this send numbers, so neither line changes what they get.
  if (body.phase === 'morning' && body.sleepQualityFeelTouched === false && body.sleepQualityFeel == null) return true
  if (body.phase === 'evening' && Array.isArray(body.eveningAnswered)) return true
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

// ── #5104: what a save gives, and what it leaves alone ──────────────────────
// Three states per answer: the key absent (not given, the stored value stays), `null` (cleared), a
// value. Older clients send whole rows with `null` meaning clear, which reads the same way here.

const OWN_COLUMNS = [...ANSWER_SCALES.filter(k => k !== 'perceivedRecovery' && k !== 'sleepQualityFeel'),
  'illnessContext', 'soreMuscles', 'journal'] as const
/** A column, and the flag that only travels with it. */
const FLAGGED = [['perceivedRecovery', 'perceivedRecoveryTouched'], ['sleepQualityFeel', 'sleepQualityFeelTouched']] as const
const VS_COLUMNS = ['vsNormal', 'vsQuestion', 'vsNormalTouched'] as const

export type DayCheckinColumn =
  | (typeof OWN_COLUMNS)[number] | (typeof FLAGGED)[number][number] | (typeof VS_COLUMNS)[number]

/** Every column a check-in answers, for a write that is about something else on the row. */
export const DAY_CHECKIN_COLUMNS: readonly DayCheckinColumn[] = [...OWN_COLUMNS, ...FLAGGED.flat(), ...VS_COLUMNS]

type Body = Record<string, unknown>
const gave = (body: Body, key: string) => body[key] !== undefined
const gaveVs = (body: Body) => gave(body, 'vsNormal') || gave(body, 'vsYesterday')

/** The stored columns this body says nothing about. Both server write paths leave those as they are. */
export function dayCheckinColumnsNotGiven(body: Body): DayCheckinColumn[] {
  return [
    ...OWN_COLUMNS.filter(key => !gave(body, key)),
    ...FLAGGED.filter(([key]) => !gave(body, key)).flat(),
    ...(gaveVs(body) ? [] : VS_COLUMNS),
  ]
}

/**
 * A day's row with one queued save laid over it, as the server will store it: what the phone shows
 * before the upload is read back.
 */
export function applyDayCheckin(base: unknown, payload: Body): Body {
  const { eveningAnswered, ...given } = payload
  const row: Body = { ...(base && typeof base === 'object' ? (base as Body) : {}) }
  for (const [key, flag] of FLAGGED) if (!gave(given, key)) delete given[flag]
  for (const [key, value] of Object.entries(given)) if (value !== undefined) row[key] = value
  if (payload.phase === 'evening' && Array.isArray(eveningAnswered)) {
    for (const { key } of EVENING_SCALES) {
      if (gave(payload, key) && !eveningAnswered.includes(key)) row[key] = null
    }
  }
  return row
}

/**
 * What is left of an older unsent save once a newer one for the same day and phase has gone: only the
 * answers the newer one did not give. Null when nothing is left to send. What is left is always a
 * body the check-in schema takes.
 */
export function remainingDayCheckin(older: Body, newer: Body): Body | null {
  const out: Body = { ...older }
  for (const key of OWN_COLUMNS) if (gave(newer, key)) delete out[key]
  for (const [key, flag] of FLAGGED) {
    if (gave(newer, key)) {
      delete out[key]
      delete out[flag]
    }
  }
  if (gaveVs(newer)) for (const key of [...VS_COLUMNS, 'vsYesterday']) delete out[key]
  if (Array.isArray(out.eveningAnswered)) out.eveningAnswered = out.eveningAnswered.filter(key => gave(out, String(key)))
  const answers = [...OWN_COLUMNS, ...FLAGGED.map(([key]) => key), 'vsNormal', 'vsYesterday']
  if (!answers.some(key => gave(out, key))) return null
  if (dayCheckinHasAnswers(out)) return out
  // Only clears are left (nulls, an empty list). They are the person's, so they go, carrying the
  // marker of a submitted sheet, which writes no column of its own.
  return out.phase === 'evening' ? { ...out, eveningAnswered: [] } : { ...out, sleepQualityFeelTouched: false }
}
