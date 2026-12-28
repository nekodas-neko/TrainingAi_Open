// #5019. A key for the person's own AI assistant: read-only, one account, chosen areas. These are
// the shapes the server, the database CHECKs and the screen that makes a key all agree on.

/** Every key starts with this, so a leaked one can be recognised for what it is. */
export const ASSISTANT_KEY_PREFIX = 'tai_ro_'

/** The prefix, then 32 random bytes in unpadded base64url (43 characters). */
export const ASSISTANT_KEY_RE = /^tai_ro_[A-Za-z0-9_-]{43}$/

/**
 * The areas a person ticks for their assistant; the phone's key screen lists every one of them. The
 * `assistant_keys_areas_check` constraint lists the same, and `ASSISTANT_TOTALS_AREA` on its own.
 */
export const ASSISTANT_AREAS = ['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries'] as const
export type AssistantArea = (typeof ASSISTANT_AREAS)[number]

/**
 * #5287. A key that reads one day's nutrition totals and nothing else (`/api/assistant/nutrition/day`).
 * It is not one of the areas above and is never combined with them.
 */
export const ASSISTANT_TOTALS_AREA = 'food_totals'

/** Where a totals-only key reads. The server answers on it and the phone shows it with the key. */
export const NUTRITION_DAY_PATH = '/api/assistant/nutrition/day'

/** What a stored key holds: some of the areas, or the totals area alone. */
export type AssistantKeyAreas = AssistantArea[] | [typeof ASSISTANT_TOTALS_AREA]

/** True for a key of the ticked areas. False for a totals-only key, and for anything unknown. */
export function isAssistantAreaList(areas: AssistantKeyAreas): areas is AssistantArea[] {
  return areas.every(a => (ASSISTANT_AREAS as readonly string[]).includes(a))
}

/** True for a key whose one permission is the totals area. */
export function isTotalsOnlyKey(areas: AssistantKeyAreas): boolean {
  return areas.length === 1 && areas[0] === ASSISTANT_TOTALS_AREA
}

/** Keys that work at once for one account. Revoked and expired keys do not count. */
export const MAX_LIVE_ASSISTANT_KEYS = 5

export const MAX_ASSISTANT_KEY_NAME_LENGTH = 80
