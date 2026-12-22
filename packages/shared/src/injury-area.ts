/**
 * The one rule for an injury's body area (#4426, from #4420), importable by the server and the phone, and
 * the one list of areas a new one is picked from ({@link INJURY_AREAS}).
 *
 * Surrounding whitespace is trimmed, every run of inner whitespace becomes one space, and case is ignored
 * when two areas are compared. "Left  shoulder", " left shoulder" and "LEFT SHOULDER" are one area.
 * Case is kept when an area is stored (the person's own wording) and ignored when it is matched. Rows
 * already stored are not rewritten; every reader normalises as it reads.
 *
 * The SQL form of the key lives on the server (`injuryAreaKeySql` in `lib/coach/domains/injury.ts`) and is
 * built from `INJURY_AREA_WHITESPACE` below, so the two cannot disagree about what a space is.
 */

/**
 * #4452. The areas an injury can be logged against from the editors, the Coach and the weekly check-in.
 * An injury filters exercises only when its area is exactly a muscle name the exercise library uses.
 */
export const INJURY_AREAS = [
  'chest', 'shoulders', 'biceps', 'triceps', 'forearms',
  'abs', 'obliques', 'hip flexors',
  'quads', 'hamstrings', 'glutes', 'calves', 'adductors',
  'traps', 'upper back', 'lats', 'lower back',
] as const

/**
 * What counts as whitespace in an injury's area: JavaScript's `\s`, written out once. Postgres' own `\s`
 * follows the database's locale and leaves out the no-break spaces, so the SQL key uses this set instead.
 */
export const INJURY_AREA_WHITESPACE =
  '[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+'

const WHITESPACE_RUN = new RegExp(INJURY_AREA_WHITESPACE, 'g')

/** Surrounding whitespace trimmed, every run of inner whitespace one space. Case is kept. */
export function normalizeInjuryArea(area: string): string {
  return area.replace(WHITESPACE_RUN, ' ').replace(/^ | $/g, '')
}

/** The key two spellings of one area share: the normal form, lower case. */
export function injuryAreaKey(area: string): string {
  return normalizeInjuryArea(area).toLowerCase()
}

/**
 * Characters that draw nothing: zero-width and joiner marks, the soft hyphen, direction marks, variation
 * selectors and control characters. (The zero-width no-break space is already in `INJURY_AREA_WHITESPACE`.)
 * An area made only of these and spaces is blank, like an empty one (#4453, left over from #4433).
 */
const INVISIBLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g

/** True when the area has nothing a person can see: empty, spaces, zero-width or other invisible characters. */
export function isBlankInjuryArea(area: string): boolean {
  return normalizeInjuryArea(area.replace(INVISIBLE, '')) === ''
}

/** What a person is told when a write would give them a second active injury for one area (#4453). Said once, for the server and the phone. */
export function injuryAreaTakenMessage(area?: string): string {
  const named = area && !isBlankInjuryArea(area) ? ` for ${normalizeInjuryArea(area)}` : ' for this area'
  return `You already have an active injury${named}. Edit that one, or mark it recovered first.`
}

/** The active injury (not recovered, not deleted) of this area other than `selfId`, by the one area key. */
export function conflictingActiveInjury<T extends { id: string; muscleName: string; resolvedDate?: string | null; deletedAt?: string | null }>(
  injuries: readonly T[],
  area: string,
  selfId?: string,
): T | undefined {
  const key = injuryAreaKey(area)
  return injuries.find(i => i.id !== selfId && !i.resolvedDate && !i.deletedAt && injuryAreaKey(i.muscleName) === key)
}
