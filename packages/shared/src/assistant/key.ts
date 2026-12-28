// #5019. A key for the person's own AI assistant: read-only, one account, chosen areas. These are
// the shapes the server, the database CHECKs and the screen that makes a key all agree on.

/** Every key starts with this, so a leaked one can be recognised for what it is. */
export const ASSISTANT_KEY_PREFIX = 'tai_ro_'

/** The prefix, then 32 random bytes in unpadded base64url (43 characters). */
export const ASSISTANT_KEY_RE = /^tai_ro_[A-Za-z0-9_-]{43}$/

/**
 * What a key may be allowed to read. The `assistant_keys_areas_check` constraint lists the same, and
 * also allows `food_totals` on its own (#5287), which joins here once something can read with it.
 */
export const ASSISTANT_AREAS = ['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries'] as const
export type AssistantArea = (typeof ASSISTANT_AREAS)[number]

/** Keys that work at once for one account. Revoked and expired keys do not count. */
export const MAX_LIVE_ASSISTANT_KEYS = 5

export const MAX_ASSISTANT_KEY_NAME_LENGTH = 80
