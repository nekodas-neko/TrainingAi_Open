/**
 * The one rule for an injury's body area (#4426, from #4420), importable by the server and the phone.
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
