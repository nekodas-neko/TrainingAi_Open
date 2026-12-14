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

/** `compete` is today's challenge (stored as 'versus'); `team` is a team week (#4718): one shared
 *  target, answered only as a group total. A body with no `mode` is a compete challenge, so a phone
 *  that has not updated keeps working. */
export const CHALLENGE_MODES = ['compete', 'team'] as const
export type ChallengeMode = (typeof CHALLENGE_MODES)[number]

/** A team week is the creator plus up to three friends. */
export const TEAM_WEEK_MAX_INVITEES = 3
/** A team week's target, whole numbers: sessions between everyone, or kg of volume between everyone. */
export const TEAM_TARGET_MAX = { sessions: 200, volume: 2_000_000 } as const

export const CreateChallengeBodySchema = z.object({
  metric: z.enum(CHALLENGE_METRICS),
  mode: z.enum(CHALLENGE_MODES).default('compete'),
  target: z.number().int().min(1).max(Math.max(...Object.values(TEAM_TARGET_MAX))).optional(),
  inviteeIds: z.array(z.uuid()).min(1).max(CHALLENGE_MAX_MEMBERS - 1),
}).strict().refine(b => new Set(b.inviteeIds.map(i => i.toLowerCase())).size === b.inviteeIds.length, {
  message: 'Each friend can be invited once',
  path: ['inviteeIds'],
}).superRefine((b, ctx) => {
  if (b.mode === 'compete') {
    if (b.target !== undefined) ctx.addIssue({ code: 'custom', message: 'A challenge has no target', path: ['target'] })
    return
  }
  if (b.target === undefined) ctx.addIssue({ code: 'custom', message: 'A team week needs a target', path: ['target'] })
  else if (b.target > TEAM_TARGET_MAX[b.metric]) ctx.addIssue({ code: 'custom', message: 'That target is too high', path: ['target'] })
  if (b.inviteeIds.length > TEAM_WEEK_MAX_INVITEES) ctx.addIssue({ code: 'custom', message: 'A team week takes up to three friends', path: ['inviteeIds'] })
})
export type CreateChallengeBody = z.infer<typeof CreateChallengeBodySchema>
