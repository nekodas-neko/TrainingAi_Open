import { z } from 'zod'

// #4694 — bodies for `/api/friends/challenges`. Every object is `.strict()`: a key that belongs to
// no field is refused, and nothing from a body is ever spread into a row. The body names a metric
// and the friends to invite; it carries no score, no date and no timezone — the server cuts the
// seven days in the creator's own timezone and works out every figure from finished workouts.

/** What a challenge measures. One metric per challenge; a member sees only this figure. */
export const CHALLENGE_METRICS = ['sessions', 'volume'] as const
export type ChallengeMetric = (typeof CHALLENGE_METRICS)[number]

/** Five people at most, the creator included (the table's `slot` CHECK holds the same limit). */
export const CHALLENGE_MAX_MEMBERS = 5
export const CHALLENGE_DAYS = 7

export const CreateChallengeBodySchema = z.object({
  metric: z.enum(CHALLENGE_METRICS),
  inviteeIds: z.array(z.uuid()).min(1).max(CHALLENGE_MAX_MEMBERS - 1),
}).strict().refine(b => new Set(b.inviteeIds.map(i => i.toLowerCase())).size === b.inviteeIds.length, {
  message: 'Each friend can be invited once',
  path: ['inviteeIds'],
})
export type CreateChallengeBody = z.infer<typeof CreateChallengeBodySchema>
