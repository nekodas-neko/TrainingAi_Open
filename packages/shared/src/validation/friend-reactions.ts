import { z } from 'zod'

// #4680 — bodies and answers for `/api/friends/reactions`. Every object is `.strict()`: a key that
// belongs to no field is refused, and nothing from a body is ever spread into a row.
//
// The body names an event and a kind of reaction, and nothing else. **It carries no user id**: the
// person being reacted to is the owner of the event, found by the server in the friends feed the
// caller can see. An id the client supplied is exactly the field that could point at a stranger.

/** The fixed set of reactions. Icons, not emoji; the phone offers `cheer` for now. */
export const REACTION_KINDS = ['cheer', 'strong', 'fire'] as const
export type ReactionKind = (typeof REACTION_KINDS)[number]

/** What a reaction can sit on: a personal record row, or a finished workout session. */
export const REACTION_EVENT_KINDS = ['pr', 'session'] as const
export type ReactionEventKind = (typeof REACTION_EVENT_KINDS)[number]

export const AddReactionBodySchema = z.object({
  eventKind: z.enum(REACTION_EVENT_KINDS),
  eventId: z.uuid(),
  kind: z.enum(REACTION_KINDS),
}).strict()
export type AddReactionBody = z.infer<typeof AddReactionBodySchema>

/** `?since=` on the list and the unseen count: an ISO instant, the `asOf` of an earlier answer. */
export const ReactionSinceSchema = z.iso.datetime({ offset: true })
